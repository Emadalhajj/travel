import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import "dotenv/config";

import PrivateDocument from "../../models/private-document-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import { connectDB } from "../../DB/mongoose.js";
import { assertExecuteApproved, getDatabaseConfig } from "./database-safety.js";
import {
  buildOrphanSweepPlan,
  collectAuthoritativeDocumentIds,
} from "../migrations/documents/document-lifecycle-lib.js";
import { connectDmrStagingReadOnly } from "./dmr-staging-safety-gate.js";

const run = async () => {
  const execute = process.argv.includes("--execute");
  getDatabaseConfig();
  assertExecuteApproved({ execute, operation: "private document orphan cleanup" });
  const safetyHours = Number(process.env.DOCUMENT_ORPHAN_SAFETY_HOURS || 24);
  if (!Number.isFinite(safetyHours) || safetyHours <= 0) throw new Error("DOCUMENT_ORPHAN_SAFETY_HOURS must be positive");
  if (execute) await connectDB();
  else await connectDmrStagingReadOnly();
  const root = path.resolve("private-uploads", "draft-bookings");
  const entries = await fs.readdir(root, { withFileTypes: true }).catch((error) => error.code === "ENOENT" ? [] : Promise.reject(error));
  const files = await Promise.all(entries.filter((entry) => entry.isFile()).map(async (entry) => {
    const stats = await fs.stat(path.join(root, entry.name));
    return { storageName: entry.name, mtimeMs: stats.mtimeMs };
  }));
  const [documents, drafts, bookings] = await Promise.all([
    PrivateDocument.find({}).select("_id ownerType ownerId storageName createdAt").lean(),
    DraftBooking.find({ isDeleted: { $ne: true } }).select("travelers hosts").lean(),
    Booking.find({ isDeleted: { $ne: true } }).select("pilgrims hosts").lean(),
  ]);
  const referencedDocumentIds = collectAuthoritativeDocumentIds([...drafts, ...bookings]);
  const plan = buildOrphanSweepPlan({ files, documents, storageRoot: root,
    referencedDocumentIds,
    safetyAgeMs: safetyHours * 60 * 60 * 1000 });
  let deleted = 0;
  let deletedRecords = 0;
  const failures = [];
  if (execute) {
    const failedStorageNames = new Set();
    for (const document of plan.unattachedDocuments) {
      try {
        const result = await PrivateDocument.deleteOne({ _id: document._id });
        deletedRecords += result.deletedCount || 0;
      } catch (error) {
        failedStorageNames.add(document.storageName);
        failures.push({ documentId: document._id, code: error.code || "RECORD_DELETE_FAILED" });
      }
    }
    for (const candidate of plan.candidates) {
      if (failedStorageNames.has(candidate.storageName)) continue;
      try { await fs.unlink(path.join(root, candidate.storageName)); deleted += 1; }
      catch (error) { failures.push({ storageName: candidate.storageName, code: error.code || "DELETE_FAILED" }); }
    }
  }
  console.log(JSON.stringify({ mode: execute ? "execute" : "dry-run", safetyHours,
    candidates: plan.candidates.map(({ storageName }) => storageName), recent: plan.recent.length,
    unattachedDocuments: plan.unattachedDocuments.map(({ _id, ownerType, ownerId }) => ({ _id, ownerType, ownerId })),
    recentUnattachedDocuments: plan.recentUnattachedDocuments.length,
    brokenReferences: plan.brokenReferences.map(({ _id, ownerType, ownerId }) => ({ _id, ownerType, ownerId })),
    outsideStorageBoundary: plan.outside.length, deleted, deletedRecords, failures,
  }, null, 2));
};

try { await run(); } finally { await mongoose.disconnect(); }

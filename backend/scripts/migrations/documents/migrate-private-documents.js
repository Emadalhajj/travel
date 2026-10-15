import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";
import "dotenv/config";

import DraftBooking from "../../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../../models/booking/booking-model.js";
import PrivateDocument from "../../../models/private-document-model.js";
import { connectDB } from "../../../DB/mongoose.js";
import { assertExecuteApproved, getDatabaseConfig } from "../../operations/database-safety.js";
import { buildLegacyDocumentPlan } from "./document-lifecycle-lib.js";
import { connectDmrStagingReadOnly } from "../../operations/dmr-staging-safety-gate.js";

const run = async () => {
  const execute = process.argv.includes("--execute");
  getDatabaseConfig();
  assertExecuteApproved({ execute, operation: "private document legacy migration" });
  if (execute) await connectDB();
  else await connectDmrStagingReadOnly();
  const projection = "user createdBy travelers pilgrims hosts";
  const [drafts, bookings, existingDocuments] = await Promise.all([
    DraftBooking.find({ isDeleted: { $ne: true } }).select(projection).lean(),
    Booking.find({ isDeleted: { $ne: true } }).select(projection).lean(),
    PrivateDocument.find({}).select("ownerType ownerId storageName").lean(),
  ]);
  const root = path.resolve("private-uploads", "draft-bookings");
  const plan = await buildLegacyDocumentPlan({
    drafts, bookings, existingDocuments,
    fileExists: async (storageName) => fs.access(path.join(root, storageName)).then(() => true).catch(() => false),
  });
  let migrated = 0;
  if (execute) {
    for (const action of plan.actions) {
      const document = action.existingDocumentId
        ? await PrivateDocument.findById(action.existingDocumentId)
        : await PrivateDocument.findOneAndUpdate(
        { ownerType: action.ownerType, ownerId: action.ownerId, storageName: action.storageName },
        { $setOnInsert: {
          ...action, uploadedBy: action.actorId,
          migration: { source: "legacy-private-document", legacyReference: action.legacyReference, migratedAt: new Date() },
        } },
        { upsert: true, new: true },
        );
      const Model = action.ownerType === "BOOKING" ? Booking : DraftBooking;
      const updates = Object.fromEntries(action.paths.map((field) =>
        [field, `/api/private-files/draft-documents/${document._id}`]));
      await Model.updateOne({ _id: action.ownerId }, { $set: updates });
      migrated += 1;
    }
  }
  console.log(JSON.stringify({
    mode: execute ? "execute" : "dry-run", pending: plan.actions.length, migrated,
    skipped: plan.skipped.length, missing: plan.missing, ambiguous: plan.ambiguous,
    malformed: plan.malformed,
  }, null, 2));
  if (plan.missing.length || plan.ambiguous.length || plan.malformed.length) process.exitCode = 2;
};

try { await run(); } finally { await mongoose.disconnect(); }

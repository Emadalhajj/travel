import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import Booking from "../../models/booking/booking-model.js";

import {
  repairMissingBookingConfirmationFile,
} from "../../services/booking/booking-confirmation-document-service.js";
import {
  resolveServiceDocumentStorageFile,
} from "../../services/operations/service-document-storage-service.js";

const clone = (value) => structuredClone(value);

const createBooking = (overrides = {}) => ({
  _id: "booking-1",
  bookingNumber: "BK-REPAIR-1",
  bookingStatus: "confirmed",
  confirmedAt: new Date("2026-01-01T00:00:00.000Z"),
  termsAcceptance: { locale: "ar" },
  serviceDocuments: [{
    _id: "document-1",
    documentType: "confirmation",
    originalName: "booking-confirmation-BK-REPAIR-1.pdf",
    storageName: "missing.pdf",
    mimeType: "application/pdf",
    size: 10,
    uploadedAt: new Date("2026-01-01T00:00:00.000Z"),
    url: "/api/private-files/service-documents/booking-1/document-1",
    delivery: { email: { status: "sent", attempts: 1 } },
    repair: {},
  }],
  ...overrides,
});

const createBookingModel = (state, { loseFinalClaim = false } = {}) => ({
  findOne: async () => clone(state),
  findOneAndUpdate: async (_filter, update) => {
    const fields = update.$set || {};
    const document = state.serviceDocuments[0];
    if (loseFinalClaim && "serviceDocuments.$.storageName" in fields) return null;
    Object.entries(fields).forEach(([key, value]) => {
      const property = key.replace(/^serviceDocuments\.\$\./, "").split(".");
      let target = document;
      while (property.length > 1) {
        const part = property.shift();
        target[part] ||= {};
        target = target[part];
      }
      target[property[0]] = value;
    });
    return clone(state);
  },
  updateOne: async () => ({ acknowledged: true }),
});

const repairDependencies = (state, overrides = {}) => {
  let existsCalls = 0;
  return {
    BookingModel: createBookingModel(state, overrides),
    assertStorageReady: () => "development-local",
    fileExists: async () => {
      existsCalls += 1;
      return existsCalls >= 3;
    },
    getDocumentIssuerIdentity: async () => ({ companyNameAr: "شركة تجريبية" }),
    generatePdf: async ({ voucherNumber }) => ({
      storageName: `${voucherNumber}.pdf`,
      originalName: state.serviceDocuments[0].originalName,
      mimeType: "application/pdf",
      size: 42,
    }),
    withTransaction: async (work) => work({ id: "transaction" }),
    createAudit: async () => ({ _id: "audit-1" }),
    createBookingLog: async () => ({ _id: "log-1" }),
    removeGeneratedFile: async ({ storageName }) => { overrides.removed?.push(storageName); },
    ...overrides,
  };
};

const repair = (state, dependencies, overrides = {}) => repairMissingBookingConfirmationFile({
  bookingId: state._id,
  documentId: state.serviceDocuments[0]._id,
  reason: "PDF storage was unavailable",
  acknowledgeCurrentBranding: true,
  userId: "admin-1",
  req: { user: { _id: "admin-1", role: "admin" } },
  dependencies,
  ...overrides,
});

test("repairs a missing confirmation file without changing its id, delivery, or booking state", async () => {
  const state = createBooking();
  let audit;
  let log;
  const result = await repair(state, repairDependencies(state, {
    createAudit: async (payload) => { audit = payload; },
    createBookingLog: async (payload) => { log = payload; },
  }));

  assert.equal(result.repaired, true);
  assert.equal(result.deliveryTriggered, false);
  assert.equal(state.bookingStatus, "confirmed");
  assert.equal(state.serviceDocuments[0]._id, "document-1");
  assert.match(state.serviceDocuments[0].storageName, /^booking-confirmation-booking-1-/);
  assert.equal(state.serviceDocuments[0].delivery.email.status, "sent");
  assert.equal(state.serviceDocuments[0].repair.status, "repaired");
  assert.equal(state.serviceDocuments[0].repair.previousStorageName, "missing.pdf");
  assert.equal(audit.metadata.usedCurrentBranding, true);
  assert.equal(log.action, "confirmation_file_reissued");
});

test("rejects a present confirmation file and never renders a replacement", async () => {
  const state = createBooking();
  let rendered = 0;
  await assert.rejects(
    () => repair(state, repairDependencies(state, {
      fileExists: async () => true,
      generatePdf: async () => { rendered += 1; },
    })),
    (error) => error.code === "CONFIRMATION_FILE_ALREADY_EXISTS" && error.statusCode === 409,
  );
  assert.equal(rendered, 0);
});

test("rejects a non-confirmed booking and a caller without administrative authority", async () => {
  const pending = createBooking({ bookingStatus: "pending" });
  await assert.rejects(
    () => repair(pending, repairDependencies(pending)),
    (error) => error.code === "BOOKING_CONFIRMATION_NOT_AVAILABLE",
  );
  const state = createBooking();
  await assert.rejects(
    () => repair(state, repairDependencies(state), {
      req: { user: { _id: "client-1", role: "client" } },
    }),
    (error) => error.code === "FORBIDDEN" && error.statusCode === 403,
  );
});

test("an active claim rejects a concurrent repair and a lost final claim cleans only its generated file", async () => {
  const active = createBooking();
  active.serviceDocuments[0].repair = { status: "repairing", claimId: "other", claimedAt: new Date() };
  await assert.rejects(
    () => repair(active, repairDependencies(active)),
    (error) => error.code === "CONFIRMATION_REPAIR_IN_PROGRESS",
  );

  const state = createBooking();
  const removed = [];
  await assert.rejects(
    () => repair(state, repairDependencies(state, { loseFinalClaim: true, removed })),
    (error) => error.code === "CONFIRMATION_REPAIR_CLAIM_LOST",
  );
  assert.equal(removed.length, 1);
  assert.match(removed[0], /^booking-confirmation-booking-1-/);
});

test("a lost commit acknowledgement re-reads the persisted repair instead of inviting a duplicate retry", async () => {
  const state = createBooking();
  let removed = 0;
  const result = await repair(state, repairDependencies(state, {
    withTransaction: async (work) => {
      await work({ id: "transaction" });
      throw new Error("commit acknowledgement lost");
    },
    removeGeneratedFile: async () => { removed += 1; },
  }));
  assert.equal(result.repaired, true);
  assert.equal(result.recoveredOutcome, true);
  assert.equal(removed, 0);
  assert.equal(state.serviceDocuments[0].repair.status, "repaired");
});

test("a stale claim needs an explicit fenced takeover and a generation failure keeps the booking unchanged", async () => {
  const stale = createBooking();
  stale.serviceDocuments[0].repair = {
    status: "repairing",
    claimId: "old-claim",
    claimedAt: new Date(Date.now() - (31 * 60 * 1000)),
  };
  await assert.rejects(
    () => repair(stale, repairDependencies(stale)),
    (error) => error.code === "CONFIRMATION_REPAIR_IN_PROGRESS",
  );
  const takenOver = await repair(stale, repairDependencies(stale), {
    takeOverStaleClaim: true,
  });
  assert.equal(takenOver.repaired, true);
  assert.equal(stale.serviceDocuments[0].repair.status, "repaired");

  const state = createBooking();
  const before = clone(state.serviceDocuments[0]);
  await assert.rejects(
    () => repair(state, repairDependencies(state, {
      generatePdf: async () => { throw new Error("renderer unavailable"); },
    })),
    /renderer unavailable/,
  );
  assert.equal(state.serviceDocuments[0].storageName, before.storageName);
  assert.equal(state.serviceDocuments[0]._id, before._id);
  assert.equal(state.serviceDocuments[0].delivery.email.status, "sent");
});

test("service-document storage rejects traversal and symlinks while accepting regular private files", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "travel-service-documents-"));
  const file = path.join(directory, "regular.pdf");
  const link = path.join(directory, "link.pdf");
  await fs.writeFile(file, "pdf");
  try {
    const resolved = await resolveServiceDocumentStorageFile({
      storageName: "regular.pdf",
      dependencies: { directory },
    });
    assert.equal(resolved.exists, true);
    await assert.rejects(
      () => resolveServiceDocumentStorageFile({ storageName: "../outside.pdf", dependencies: { directory } }),
      (error) => error.code === "INVALID_SERVICE_DOCUMENT_STORAGE_NAME",
    );
    try {
      await fs.symlink(file, link);
    } catch (error) {
      if (error?.code === "EPERM") {
        t.skip("symlink creation is not permitted in this environment");
        return;
      }
      throw error;
    }
    await assert.rejects(
      () => resolveServiceDocumentStorageFile({ storageName: "link.pdf", dependencies: { directory } }),
      (error) => error.code === "UNSAFE_SERVICE_DOCUMENT_STORAGE",
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("MongoDB replica-set fencing permits one concurrent missing-file repair", { timeout: 90_000 }, async (t) => {
  let mongo;
  try {
    mongo = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: "wiredTiger" },
    });
  } catch (error) {
    t.skip(`MongoDB Replica Set is unavailable: ${error?.message || "startup failed"}`);
    return;
  }
  try {
    await mongoose.connect(mongo.getUri(), { dbName: "booking_confirmation_file_repair" });
    const documentId = new mongoose.Types.ObjectId();
    const stored = await Booking.create({
      ...createBooking({
        _id: undefined,
        bookingNumber: "BK-REPAIR-MONGO",
        serviceDocuments: [{
          _id: documentId,
          documentType: "confirmation",
          originalName: "booking-confirmation-BK-REPAIR-MONGO.pdf",
          storageName: "missing.pdf",
          url: "/api/private-files/service-documents/booking/document",
          mimeType: "application/pdf",
          size: 10,
          uploadedAt: new Date(),
        }],
      }),
      user: new mongoose.Types.ObjectId(),
      pilgrims: [],
      cancellationPolicySnapshot: null,
      componentCancellationPolicies: [],
      termsAcceptance: { accepted: false, locale: "ar" },
    });
    let releaseRender;
    const renderStarted = new Promise((resolve) => { releaseRender = resolve; });
    let allowRender;
    const waitForRender = new Promise((resolve) => { allowRender = resolve; });
    const dependencies = {
      assertStorageReady: () => "development-local",
      fileExists: async ({ storageName }) => storageName !== "missing.pdf",
      getDocumentIssuerIdentity: async () => ({}),
      generatePdf: async ({ voucherNumber }) => {
        releaseRender();
        await waitForRender;
        return {
          storageName: `${voucherNumber}.pdf`,
          originalName: "booking-confirmation-BK-REPAIR-MONGO.pdf",
          mimeType: "application/pdf",
          size: 20,
        };
      },
      removeGeneratedFile: async () => {},
    };
    const payload = {
      bookingId: stored._id,
      documentId: stored.serviceDocuments[0]._id,
      reason: "The durable storage file is missing",
      acknowledgeCurrentBranding: true,
      userId: new mongoose.Types.ObjectId(),
      req: {
        user: { _id: new mongoose.Types.ObjectId(), role: "admin" },
        headers: {},
        method: "POST",
        originalUrl: "/api/operations/bookings/repair-confirmation-file",
      },
      dependencies,
    };
    const first = repairMissingBookingConfirmationFile(payload);
    await renderStarted;
    const duplicate = repairMissingBookingConfirmationFile(payload);
    await assert.rejects(
      () => duplicate,
      (error) => error.code === "CONFIRMATION_REPAIR_IN_PROGRESS",
    );
    allowRender();
    const result = await first;
    assert.equal(result.repaired, true);
    const updated = await Booking.findById(stored._id).lean();
    assert.equal(updated.serviceDocuments[0]._id.toString(), stored.serviceDocuments[0]._id.toString());
    assert.match(updated.serviceDocuments[0].storageName, /^booking-confirmation-/);
    assert.equal(updated.serviceDocuments[0].repair.status, "repaired");
  } finally {
    await mongoose.disconnect().catch(() => undefined);
    await mongo.stop();
  }
});

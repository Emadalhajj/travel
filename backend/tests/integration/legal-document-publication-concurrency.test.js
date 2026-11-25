import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import LegalDocument from "../../models/legal-document-model.js";
import { Counter } from "../../models/counterModel.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import { publishLegalDocument } from "../../services/legal-document-service.js";

const scope = { sectionCode: "PROGRAM_BOOKING", documentType: "TERMS" };
const documentData = (overrides = {}) => ({
  ...scope,
  titleAr: "الشروط", titleEn: "Terms",
  contentAr: "النص القانوني", contentEn: "Legal text",
  version: "v1", isActive: true, isDeleted: false,
  effectiveFrom: new Date("2031-01-01T00:00:00.000Z"),
  effectiveUntil: null,
  ...overrides,
});

test("MongoDB transaction serializes concurrent publications in one legal-document scope", { timeout: 120000 }, async (t) => {
  let replicaSet;
  const externalReplicaUri = process.env.LEGAL_DOCUMENT_TEST_MONGO_URI;
  try {
    if (externalReplicaUri) {
      await mongoose.connect(externalReplicaUri, { dbName: "legal_document_publication_concurrency" });
      await mongoose.connection.dropDatabase();
    } else {
      replicaSet = await MongoMemoryReplSet.create({
        instanceOpts: [{ launchTimeout: 30000 }],
        replSet: { count: 1, storageEngine: "wiredTiger" },
      });
      await mongoose.connect(replicaSet.getUri("legal_document_publication_concurrency"));
    }
    await Promise.all([LegalDocument.syncIndexes(), Counter.syncIndexes(), AuditLog.syncIndexes()]);
  } catch (error) {
    await mongoose.disconnect().catch(() => {});
    await replicaSet?.stop().catch(() => {});
    t.skip(`MongoDB replica-set test unavailable: ${error.message}`);
    return;
  }
  try {
    const previous = await LegalDocument.create(documentData({
      version: "v1",
      publicationStatus: "PUBLISHED",
      publishedAt: new Date("2031-01-01T00:00:00.000Z"),
    }));
    const firstDraft = await LegalDocument.create(documentData({
      version: "v2", publicationStatus: "DRAFT",
      effectiveFrom: new Date("2031-02-01T00:00:00.000Z"),
    }));
    const secondDraft = await LegalDocument.create(documentData({
      version: "v3", publicationStatus: "DRAFT",
      effectiveFrom: new Date("2031-02-01T00:00:00.000Z"),
    }));
    const publish = (id) => publishLegalDocument({
      id: String(id), userId: new mongoose.Types.ObjectId(),
    });

    const outcomes = await Promise.allSettled([publish(firstDraft._id), publish(secondDraft._id)]);
    assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
    assert.equal(outcomes.filter((outcome) => outcome.status === "rejected").length, 1);
    assert.equal(outcomes.find((outcome) => outcome.status === "rejected").reason.code, "LEGAL_DOCUMENT_EFFECTIVE_OVERLAP");

    const published = await LegalDocument.find({ ...scope, publicationStatus: "PUBLISHED" }).sort({ effectiveFrom: 1 }).lean();
    assert.equal(published.length, 2);
    assert.equal(published.filter((item) => item.effectiveUntil === null).length, 1);
    assert.equal(new Date(published[0].effectiveUntil).toISOString(), "2031-02-01T00:00:00.000Z");
    assert.equal(await AuditLog.countDocuments({ entity: "legal_document" }), 2);

    const winner = published.find((item) => item.effectiveUntil === null);
    const duplicate = await publish(winner._id);
    assert.equal(duplicate.reused, true);
    assert.equal(await AuditLog.countDocuments({ entity: "legal_document" }), 2);
    const unchangedPrevious = await LegalDocument.findById(previous._id).lean();
    assert.equal(new Date(unchangedPrevious.effectiveUntil).toISOString(), "2031-02-01T00:00:00.000Z");

    const rollbackDraft = await LegalDocument.create(documentData({
      version: "v4", publicationStatus: "DRAFT",
      effectiveFrom: new Date("2031-03-01T00:00:00.000Z"),
    }));
    await assert.rejects(
      () => publishLegalDocument({
        id: String(rollbackDraft._id), userId: new mongoose.Types.ObjectId(),
        audit: async () => { throw new Error("AUDIT_PERSISTENCE_FAILURE"); },
      }),
      /AUDIT_PERSISTENCE_FAILURE/,
    );
    const previousAfterRollback = await LegalDocument.findById(previous._id).lean();
    const rollbackAfter = await LegalDocument.findById(rollbackDraft._id).lean();
    assert.equal(new Date(previousAfterRollback.effectiveUntil).toISOString(), "2031-02-01T00:00:00.000Z");
    assert.equal(rollbackAfter.publicationStatus, "DRAFT");
    assert.equal(await AuditLog.countDocuments({ entity: "legal_document" }), 2);
  } finally {
    await mongoose.disconnect().catch(() => {});
    await replicaSet?.stop().catch(() => {});
  }
});

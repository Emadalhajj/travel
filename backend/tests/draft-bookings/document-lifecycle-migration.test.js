import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  buildLegacyDocumentPlan,
  buildOrphanSweepPlan,
  collectAuthoritativeDocumentIds,
  parseLegacyDocumentReference,
} from "../../scripts/migrations/documents/document-lifecycle-lib.js";

const id = (digit) => digit.repeat(24);
const legacy = (draftId, name) => `/api/private-files/drafts/${draftId}/${name}`;

test("legacy draft and booking references produce owner-preserving idempotent actions", async () => {
  const drafts = [{ _id: id("1"), user: id("9"), travelers: [{ passportImage: legacy(id("1"), "passport.pdf") }] }];
  const bookings = [{ _id: id("2"), user: id("8"), pilgrims: [{ passportImage: legacy(id("1"), "passport.pdf") }] }];
  const first = await buildLegacyDocumentPlan({ drafts, bookings, fileExists: async () => true });
  assert.equal(first.actions.length, 2);
  assert.deepEqual(first.actions.map(({ ownerType, actorId }) => ({ ownerType, actorId })), [
    { ownerType: "DRAFT_BOOKING", actorId: id("9") },
    { ownerType: "BOOKING", actorId: id("8") },
  ]);
  const existingDocuments = first.actions.map((item) => item);
  const repeated = await buildLegacyDocumentPlan({ drafts, bookings, existingDocuments, fileExists: async () => true });
  assert.equal(repeated.actions.length, 0);
  assert.equal(repeated.skipped.length, 2);
});

test("migration reports missing, malformed and ambiguous data without guessing", async () => {
  const report = await buildLegacyDocumentPlan({
    drafts: [
      { _id: id("1"), user: id("9"), travelers: [{ passportImage: legacy(id("1"), "missing.pdf") }] },
      { _id: id("2"), travelers: [{ passportImage: legacy(id("2"), "unknown.pdf") }] },
      { _id: id("3"), user: id("9"), travelers: [{ passportImage: "/private/not-valid" }] },
      { _id: id("4"), user: id("9"), travelers: [{ passportImage: legacy(id("4"), "same.pdf"), personalPhoto: legacy(id("4"), "same.pdf") }] },
    ],
    fileExists: async (name) => name !== "missing.pdf",
  });
  assert.equal(report.missing.length, 1);
  assert.equal(report.malformed.length, 1);
  assert.equal(report.ambiguous.length, 2);
  assert.equal(report.actions.some((item) => item.ownerId === id("4")), false);
});

test("migration resumes when the ownership record exists but the entity reference was not updated", async () => {
  const draft = { _id: id("1"), user: id("9"), travelers: [{ passportImage: legacy(id("1"), "passport.pdf") }] };
  const report = await buildLegacyDocumentPlan({
    drafts: [draft],
    existingDocuments: [{ _id: id("7"), ownerType: "DRAFT_BOOKING", ownerId: id("1"), storageName: "passport.pdf" }],
    fileExists: async () => true,
  });
  assert.equal(report.actions.length, 1);
  assert.equal(report.actions[0].existingDocumentId, id("7"));
});

test("authoritative references are skipped and traversal is malformed", () => {
  assert.equal(parseLegacyDocumentReference(`/api/private-files/draft-documents/${id("a")}`).status, "AUTHORITATIVE");
  assert.equal(parseLegacyDocumentReference("/uploads/draft-bookings/../secret.pdf").status, "MALFORMED");
});

test("orphan sweep preserves referenced/shared/recent files and reports broken references", () => {
  const storageRoot = path.resolve("private-uploads", "draft-bookings");
  const now = Date.now();
  const documents = [
    { _id: "d1", storageName: "shared.pdf", createdAt: now - 120_000 },
    { _id: "d2", storageName: "shared.pdf", createdAt: now - 120_000 },
    { _id: "broken", storageName: "missing.pdf", createdAt: now - 120_000 },
  ];
  const plan = buildOrphanSweepPlan({
    storageRoot, now, safetyAgeMs: 60_000, documents,
    referencedDocumentIds: ["d1", "d2", "broken"],
    files: [
      { storageName: "shared.pdf", mtimeMs: now - 120_000 },
      { storageName: "recent.pdf", mtimeMs: now - 1_000 },
      { storageName: "orphan.pdf", mtimeMs: now - 120_000 },
      { storageName: "../outside.pdf", mtimeMs: 0 },
    ],
  });
  assert.deepEqual(plan.candidates.map((item) => item.storageName), ["orphan.pdf"]);
  assert.deepEqual(plan.recent.map((item) => item.storageName), ["recent.pdf"]);
  assert.equal(plan.outside.length, 1);
  assert.deepEqual(plan.brokenReferences.map((item) => item._id), ["broken"]);
});

test("orphan sweep detects old PrivateDocument records without entity references", () => {
  const now = Date.now();
  const plan = buildOrphanSweepPlan({
    storageRoot: path.resolve("private-uploads", "draft-bookings"),
    now,
    safetyAgeMs: 60_000,
    referencedDocumentIds: ["attached"],
    documents: [
      { _id: "attached", storageName: "shared.pdf", createdAt: now - 120_000 },
      { _id: "old-unattached", storageName: "shared.pdf", createdAt: now - 120_000 },
      { _id: "recent-unattached", storageName: "recent.pdf", createdAt: now - 1_000 },
    ],
    files: [
      { storageName: "shared.pdf", mtimeMs: now - 120_000 },
      { storageName: "recent.pdf", mtimeMs: now - 120_000 },
    ],
  });
  assert.deepEqual(plan.unattachedDocuments.map((item) => item._id), ["old-unattached"]);
  assert.deepEqual(plan.recentUnattachedDocuments.map((item) => item._id), ["recent-unattached"]);
  assert.deepEqual(plan.candidates, []);
});

test("authoritative document ids are collected from draft and booking fields", () => {
  const documentId = id("a");
  const ids = collectAuthoritativeDocumentIds([{
    travelers: [{ passportImage: `/api/private-files/draft-documents/${documentId}` }],
  }]);
  assert.deepEqual([...ids], [documentId]);
});

test("orphan dry-run planning is repeatable and requires a positive safety window", () => {
  const input = { storageRoot: path.resolve("private-uploads", "draft-bookings"), now: 100_000,
    safetyAgeMs: 1_000, documents: [], files: [{ storageName: "old.pdf", mtimeMs: 0 }] };
  assert.deepEqual(buildOrphanSweepPlan(input), buildOrphanSweepPlan(input));
  assert.throws(() => buildOrphanSweepPlan({ ...input, safetyAgeMs: 0 }), /positive safetyAgeMs/);
});

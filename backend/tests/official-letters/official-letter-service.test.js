import assert from "node:assert/strict";
import test from "node:test";

import {
  archiveOfficialLetter,
  buildOfficialLetterAuditSnapshot,
  claimOfficialLetterIssuance,
  createOfficialLetterDraft,
  deleteOfficialLetterDraft,
  formatOfficialLetterNumber,
  getOfficialLetterSequenceYear,
  serializeOfficialLetter,
  unarchiveOfficialLetter,
  updateOfficialLetterDraft,
  voidOfficialLetter,
} from "../../services/official-letters/official-letter-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const ID = "507f1f77bcf86cd799439011";
const USER_ID = "507f1f77bcf86cd799439012";
const letter = (overrides = {}) => ({
  _id: ID,
  language: "ar",
  letterDate: new Date("2026-10-09T00:00:00.000Z"),
  recipient: { organization: "Ministry", name: "Contact", title: "", attentionTo: "" },
  subject: "Subject",
  contentBlocks: [{ type: "paragraph", text: "Sensitive full body" }],
  notes: "",
  includeStamp: true,
  includeSignature: true,
  status: "DRAFT",
  createdBy: USER_ID,
  updatedBy: USER_ID,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const auditCapture = () => {
  const calls = [];
  return { calls, createAudit: async (value) => { calls.push(value); return value; } };
};

test("create persists only mutable fields and server-owned DRAFT ownership", async () => {
  let persisted;
  const audit = auditCapture();
  const result = await createOfficialLetterDraft({
    data: { ...letter(), status: "ISSUED", letterNumber: "FORGED", issuedAt: new Date() },
    userId: USER_ID,
    dependencies: {
      createLetter: async (value) => { persisted = value; return letter(value); },
      createAudit: audit.createAudit,
    },
  });
  assert.equal(persisted.status, "DRAFT");
  assert.equal(persisted.letterNumber, undefined);
  assert.equal(persisted.issuedAt, undefined);
  assert.equal(persisted.createdBy, USER_ID);
  assert.equal(result.status, "DRAFT");
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_CREATED);
});

test("create audit happens after successful persistence only", async () => {
  const audit = auditCapture();
  await assert.rejects(() => createOfficialLetterDraft({
    data: letter(), userId: USER_ID,
    dependencies: { createLetter: async () => { throw new Error("db failed"); }, createAudit: audit.createAudit },
  }), /db failed/);
  assert.equal(audit.calls.length, 0);
});

test("only superAdmin may disable stamp or signature per letter", async () => {
  await assert.rejects(() => createOfficialLetterDraft({
    data: { ...letter(), includeStamp: false },
    userId: USER_ID,
    role: "admin",
  }), (error) => error.statusCode === 403);

  await assert.rejects(() => updateOfficialLetterDraft({
    id: ID,
    data: { includeSignature: false },
    userId: USER_ID,
    role: "admin",
  }), (error) => error.statusCode === 403);

  let persisted;
  const result = await createOfficialLetterDraft({
    data: { ...letter(), includeStamp: false, includeSignature: false },
    userId: USER_ID,
    role: "superAdmin",
    dependencies: {
      createLetter: async (value) => { persisted = value; return letter(value); },
      createAudit: async () => undefined,
    },
  });
  assert.equal(persisted.includeStamp, false);
  assert.equal(persisted.includeSignature, false);
  assert.equal(result.includeStamp, false);
  assert.equal(result.includeSignature, false);
});

test("DRAFT updates mutable fields while stripping lifecycle fields", async () => {
  let update;
  const audit = auditCapture();
  const result = await updateOfficialLetterDraft({
    id: ID,
    data: { subject: "Updated", status: "VOID", letterNumber: "FORGED" },
    userId: USER_ID,
    dependencies: {
      findLetter: async () => letter(),
      updateLetter: async (_filter, value) => { update = value.$set; return letter({ subject: value.$set.subject }); },
      createAudit: audit.createAudit,
    },
  });
  assert.equal(result.subject, "Updated");
  assert.equal(update.status, undefined);
  assert.equal(update.letterNumber, undefined);
  assert.equal(update.updatedBy, USER_ID);
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_UPDATED);
});

for (const status of ["ISSUED", "VOID"]) {
  test(`${status} business content is immutable`, async () => {
    await assert.rejects(() => updateOfficialLetterDraft({
      id: ID, data: { subject: "No" }, userId: USER_ID,
      dependencies: { findLetter: async () => letter({ status }) },
    }), (error) => error.code === "OFFICIAL_LETTER_IMMUTABLE");
  });
}

test("claimed DRAFT cannot be edited or deleted", async () => {
  const claimed = letter({ issuanceClaim: { token: "claim" } });
  await assert.rejects(() => updateOfficialLetterDraft({
    id: ID, data: { subject: "No" }, userId: USER_ID,
    dependencies: { findLetter: async () => claimed },
  }), (error) => error.code === "OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS");
  await assert.rejects(() => deleteOfficialLetterDraft({
    id: ID, dependencies: { findLetter: async () => claimed },
  }), (error) => error.code === "OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS");
});

test("only an unclaimed DRAFT can be hard deleted and deletion is audited", async () => {
  const audit = auditCapture();
  const result = await deleteOfficialLetterDraft({
    id: ID,
    dependencies: {
      findLetter: async () => letter(),
      deleteLetter: async () => letter(),
      createAudit: audit.createAudit,
    },
  });
  assert.deepEqual(result, { id: ID, deleted: true });
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_DELETED);
  assert.equal(audit.calls[0].before.contentBlocks, undefined);
});

for (const status of ["ISSUED", "VOID"]) {
  test(`${status} cannot be deleted`, async () => {
    await assert.rejects(() => deleteOfficialLetterDraft({
      id: ID, dependencies: { findLetter: async () => letter({ status }) },
    }), (error) => error.code === "OFFICIAL_LETTER_IMMUTABLE");
  });
}

test("safe audit snapshot excludes body, rows, request data, and Branding media", () => {
  const snapshot = buildOfficialLetterAuditSnapshot(letter({
    logoDataUrl: "data:image/png;base64,secret",
    stampDataUrl: "secret",
    req: { body: { token: "secret" } },
  }));
  assert.equal("contentBlocks" in snapshot, false);
  assert.equal("logoDataUrl" in snapshot, false);
  assert.equal(JSON.stringify(snapshot).includes("Sensitive full body"), false);
  assert.equal(snapshot.contentBlockCount, 1);
  assert.equal(snapshot.contentFingerprint.length, 64);
});

test("archive and unarchive preserve legal status and identity", async () => {
  const audit = auditCapture();
  let archived;
  const dependencies = {
    findLetter: async () => letter({ status: "ISSUED", letterNumber: "MR-2026-000001", issuedAt: new Date("2026-01-01") }),
    updateLetter: async (_filter, update) => {
      archived = update.$set.archivedAt;
      return letter({ status: "ISSUED", letterNumber: "MR-2026-000001", issuedAt: new Date("2026-01-01"), ...update.$set });
    },
    createAudit: audit.createAudit,
  };
  const archivedLetter = await archiveOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
  assert.equal(archivedLetter.status, "ISSUED");
  assert.equal(archivedLetter.letterNumber, "MR-2026-000001");
  assert.ok(archived);
  const unarchivedLetter = await unarchiveOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
  assert.equal(unarchivedLetter.archivedAt, null);
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.OFFICIAL_LETTER_ARCHIVED);
  assert.equal(audit.calls[1].action, AUDIT_ACTIONS.OFFICIAL_LETTER_UNARCHIVED);
});

test("DRAFT cannot be archived", async () => {
  await assert.rejects(() => archiveOfficialLetter({
    id: ID, userId: USER_ID, role: "superAdmin", dependencies: { findLetter: async () => letter() },
  }), (error) => error.code === "OFFICIAL_LETTER_ARCHIVE_NOT_ALLOWED");
});

test("admin cannot archive or unarchive issued letters", async () => {
  await assert.rejects(() => archiveOfficialLetter({
    id: ID, userId: USER_ID, role: "admin",
  }), (error) => error.statusCode === 403);
  await assert.rejects(() => unarchiveOfficialLetter({
    id: ID, userId: USER_ID, role: "admin",
  }), (error) => error.statusCode === 403);
});

test("superAdmin can void only ISSUED while preserving identity", async () => {
  const issuedAt = new Date("2026-01-01T00:00:00.000Z");
  const before = letter({ status: "ISSUED", letterNumber: "MR-2026-000001", issuedAt });
  const audit = auditCapture();
  const result = await voidOfficialLetter({
    id: ID, voidReason: "Issued in error", userId: USER_ID, role: "superAdmin",
    dependencies: {
      findLetter: async () => before,
      updateLetter: async (_filter, update) => letter({ ...before, ...update.$set }),
      createAudit: audit.createAudit,
    },
  });
  assert.equal(result.status, "VOID");
  assert.equal(result.letterNumber, "MR-2026-000001");
  assert.equal(result.issuedAt, issuedAt);
  assert.equal(result.voidReason, "Issued in error");
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.OFFICIAL_LETTER_VOIDED);
});

test("admin cannot void and DRAFT cannot be voided", async () => {
  await assert.rejects(() => voidOfficialLetter({
    id: ID, voidReason: "No", userId: USER_ID, role: "admin",
  }), (error) => error.statusCode === 403);
  await assert.rejects(() => voidOfficialLetter({
    id: ID, voidReason: "No", userId: USER_ID, role: "superAdmin",
    dependencies: { findLetter: async () => letter() },
  }), (error) => error.code === "OFFICIAL_LETTER_VOID_NOT_ALLOWED");
});

test("number formatter uses Riyadh Gregorian year and expands safely", () => {
  assert.equal(formatOfficialLetterNumber({ year: 2026, sequence: 1 }), "MR-2026-000001");
  assert.equal(formatOfficialLetterNumber({ year: 2026, sequence: 1_000_000 }), "MR-2026-1000000");
  assert.equal(getOfficialLetterSequenceYear(new Date("2025-12-31T21:30:00.000Z")), 2026);
});

const makeClaimRepository = () => {
  const state = { letter: letter(), counters: new Map(), allocations: 0 };
  let queue = Promise.resolve();
  const clone = () => structuredClone(state.letter);
  return {
    state,
    dependencies: {
      withTransaction: (work) => {
        const execution = queue.then(() => work({ fake: true }));
        queue = execution.catch(() => undefined);
        return execution;
      },
      findLetter: async () => clone(),
      claimDraft: async ({ token, claimedAt, actorId }) => {
        if (state.letter.issuanceClaim) return null;
        state.letter.issuanceClaim = { token, claimedAt, claimedBy: actorId };
        return clone();
      },
      allocateSequence: async ({ namespace }) => {
        const next = (state.counters.get(namespace) || 0) + 1;
        state.counters.set(namespace, next);
        state.allocations += 1;
        return { seq: next };
      },
      reserveNumber: async ({ token, letterNumber, year }) => {
        if (state.letter.issuanceClaim.token !== token || state.letter.issuanceClaim.reservedLetterNumber) return null;
        Object.assign(state.letter.issuanceClaim, { reservedLetterNumber: letterNumber, sequenceYear: year });
        return clone();
      },
    },
  };
};

test("simultaneous same-letter claims reserve exactly one identity", async () => {
  const repository = makeClaimRepository();
  const attempts = await Promise.all(Array.from({ length: 8 }, () => claimOfficialLetterIssuance({
    id: ID, userId: USER_ID, role: "superAdmin", now: new Date("2026-01-01T00:00:00Z"),
    dependencies: repository.dependencies,
  })));
  assert.equal(repository.state.allocations, 1);
  assert.deepEqual(new Set(attempts.map((item) => item.issuance.reservedLetterNumber)), new Set(["MR-2026-000001"]));
});

test("retry returns the existing reservation without consuming another number", async () => {
  const repository = makeClaimRepository();
  const first = await claimOfficialLetterIssuance({ id: ID, userId: USER_ID, role: "superAdmin", dependencies: repository.dependencies });
  const retry = await claimOfficialLetterIssuance({ id: ID, userId: USER_ID, role: "superAdmin", dependencies: repository.dependencies });
  assert.equal(first.issuance.reservedLetterNumber, retry.issuance.reservedLetterNumber);
  assert.equal(repository.state.allocations, 1);
});

test("independent Gregorian years use independent namespaces", async () => {
  const first = makeClaimRepository();
  const second = makeClaimRepository();
  const a = await claimOfficialLetterIssuance({ id: ID, userId: USER_ID, role: "superAdmin", now: new Date("2026-06-01"), dependencies: first.dependencies });
  const b = await claimOfficialLetterIssuance({ id: ID, userId: USER_ID, role: "superAdmin", now: new Date("2027-06-01"), dependencies: second.dependencies });
  assert.equal(a.issuance.reservedLetterNumber, "MR-2026-000001");
  assert.equal(b.issuance.reservedLetterNumber, "MR-2027-000001");
});

test("only superAdmin may enter the internal issuance claim boundary", async () => {
  await assert.rejects(() => claimOfficialLetterIssuance({ id: ID, userId: USER_ID, role: "admin" }), (error) => error.statusCode === 403);
});

test("normal API serialization never exposes internal claim metadata", () => {
  const result = serializeOfficialLetter(letter({ issuanceClaim: { token: "secret", reservedLetterNumber: "MR-2026-000001" } }));
  assert.equal("issuanceClaim" in result, false);
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("OfficialLetter is a canonical bounded Audit entity", () => {
  assert.equal(AUDIT_ENTITIES.OFFICIAL_LETTER, "official_letter");
});

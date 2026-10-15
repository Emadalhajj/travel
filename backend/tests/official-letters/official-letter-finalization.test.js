import assert from "node:assert/strict";
import test from "node:test";

import {
  buildOfficialLetterIssuerSnapshot,
  getOfficialLetterDownload,
  issueOfficialLetter,
  previewOfficialLetter,
} from "../../services/official-letters/official-letter-finalization-service.js";

const ID = "507f1f77bcf86cd799439011";
const USER_ID = "507f1f77bcf86cd799439012";
const NUMBER = "MR-2026-000001";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const draft = (overrides = {}) => ({
  _id: ID,
  language: "en",
  letterDate: new Date("2026-10-09T00:00:00.000Z"),
  recipient: { organization: "Ministry" },
  subject: "Subject",
  contentBlocks: [{ type: "paragraph", text: "Body" }],
  includeStamp: true,
  includeSignature: true,
  status: "DRAFT",
  createdBy: USER_ID,
  updatedBy: USER_ID,
  ...overrides,
});
const issuer = (overrides = {}) => ({
  companyNameAr: "شركة السفر",
  companyNameEn: "Travel Company",
  showLogo: false,
  stampDataUrl: PNG,
  signatureDataUrl: PNG,
  showStamp: true,
  showSignature: true,
  showQr: false,
  ...overrides,
});
const stored = {
  storageName: `${ID}-${NUMBER}.pdf`,
  originalName: `${NUMBER}.pdf`,
  mimeType: "application/pdf",
  size: 12,
  checksum: "a".repeat(64),
  generatedAt: new Date("2026-10-09T00:00:00.000Z"),
};

const issueDependencies = (overrides = {}) => {
  const calls = { render: 0, store: 0, finalize: 0, audit: 0, remove: 0, release: 0 };
  const claimed = draft({ issuanceClaim: { token: "claim", reservedLetterNumber: NUMBER } });
  const dependencies = {
    claim: async () => ({ alreadyIssued: false, issuance: { token: "claim" } }),
    acquireLease: async () => claimed,
    resolveIssuer: async () => issuer(),
    render: async ({ letter, mode }) => { calls.render += 1; calls.renderArgs = { letter, mode }; return Buffer.from("pdf"); },
    store: async (args) => { calls.store += 1; calls.storeArgs = args; return stored; },
    withTransaction: async (work) => work({ id: "session" }),
    finalize: async (args) => {
      calls.finalize += 1;
      calls.finalizeArgs = args;
      return draft({ status: "ISSUED", letterNumber: args.letterNumber, issuedAt: args.issuedAt, issuedBy: args.actorId, issuerSnapshot: args.issuerSnapshot, finalDocument: args.finalDocument });
    },
    createAudit: async (args) => { calls.audit += 1; calls.auditArgs = args; },
    findState: async () => draft(),
    removeStored: async () => { calls.remove += 1; },
    releaseLease: async () => { calls.release += 1; },
    ...overrides,
  };
  return { calls, dependencies };
};

test("DRAFT preview renders in memory without issuance or persistence", async () => {
  let rendered;
  const result = await previewOfficialLetter({
    id: ID,
    role: "admin",
    dependencies: {
      findLetter: async () => draft(),
      resolveIssuer: async () => issuer(),
      render: async (args) => { rendered = args; return Buffer.from("preview"); },
    },
  });
  assert.equal(result.toString(), "preview");
  assert.equal(rendered.mode, "PREVIEW");
  await assert.rejects(() => previewOfficialLetter({
    id: ID, role: "admin", dependencies: { findLetter: async () => draft({ status: "ISSUED" }) },
  }), (error) => error.code === "OFFICIAL_LETTER_PREVIEW_NOT_ALLOWED");
});

test("issue uses the reserved number, persists snapshot/document, and audits in one transaction", async () => {
  const { calls, dependencies } = issueDependencies();
  const result = await issueOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
  assert.equal(result.status, "ISSUED");
  assert.equal(result.letterNumber, NUMBER);
  assert.equal(calls.renderArgs.letter.letterNumber, NUMBER);
  assert.equal(calls.renderArgs.mode, "FINAL");
  assert.equal(calls.storeArgs.letterNumber, NUMBER);
  assert.equal(calls.finalizeArgs.letterNumber, NUMBER);
  assert.equal(calls.finalizeArgs.session.id, "session");
  assert.equal(calls.auditArgs.session.id, "session");
  assert.equal(calls.auditArgs.metadata.checksum, stored.checksum);
  assert.equal(calls.render, 1);
  assert.equal(calls.store, 1);
  assert.equal(calls.finalize, 1);
  assert.equal(calls.audit, 1);
});

test("issuer snapshot is bounded and contains no media payload", () => {
  const snapshot = buildOfficialLetterIssuerSnapshot({
    branding: issuer({ companyNameEn: "x".repeat(200), logoDataUrl: "data:image/png;base64,SECRET", showLogo: true }),
    letter: draft(),
  });
  assert.equal(snapshot.companyNameEn.length, 120);
  assert.equal(snapshot.hadLogo, true);
  assert.equal(JSON.stringify(snapshot).includes("base64"), false);
  assert.equal("logoDataUrl" in snapshot, false);
});

test("missing issuer identity aborts before render/storage and releases a known lease", async () => {
  const { calls, dependencies } = issueDependencies({ resolveIssuer: async () => issuer({ companyNameAr: "", companyNameEn: "" }) });
  await assert.rejects(() => issueOfficialLetter({
    id: ID, userId: USER_ID, role: "superAdmin", dependencies,
  }), (error) => error.code === "OFFICIAL_LETTER_ISSUER_REQUIRED");
  assert.equal(calls.render, 0);
  assert.equal(calls.store, 0);
  assert.equal(calls.audit, 0);
  assert.equal(calls.release, 1);
});

test("issuance allows optional stamp and signature to be disabled or unavailable", async () => {
  for (const branding of [
    issuer({ showStamp: false, showSignature: false }),
    issuer({ stampDataUrl: "", signatureDataUrl: "" }),
  ]) {
    const { calls, dependencies } = issueDependencies({ resolveIssuer: async () => branding });
    const result = await issueOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
    assert.equal(result.status, "ISSUED");
    assert.equal(calls.render, 1);
    assert.equal(calls.store, 1);
  }
});

test("a finalization failure removes the uncommitted artifact and releases the lease", async () => {
  const { calls, dependencies } = issueDependencies({ finalize: async () => null });
  await assert.rejects(() => issueOfficialLetter({
    id: ID, userId: USER_ID, role: "superAdmin", dependencies,
  }), (error) => error.code === "OFFICIAL_LETTER_FINALIZATION_FAILED");
  assert.equal(calls.remove, 1);
  assert.equal(calls.release, 1);
  assert.equal(calls.audit, 0);
});

test("render or storage failure never creates an audit and keeps the reserved identity retryable", async () => {
  for (const failure of ["render", "store"]) {
    const { calls, dependencies } = issueDependencies({
      [failure]: async () => { throw new Error(`${failure} failed`); },
    });
    await assert.rejects(() => issueOfficialLetter({
      id: ID, userId: USER_ID, role: "superAdmin", dependencies,
    }), new RegExp(`${failure} failed`));
    assert.equal(calls.finalize, 0);
    assert.equal(calls.audit, 0);
    assert.equal(calls.release, 1);
  }
});

test("unknown database state preserves the artifact instead of risking deletion of an issued PDF", async () => {
  const { calls, dependencies } = issueDependencies({
    finalize: async () => { throw new Error("commit acknowledgement lost"); },
    findState: async () => { throw new Error("database unavailable"); },
  });
  await assert.rejects(() => issueOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies }), /acknowledgement/);
  assert.equal(calls.remove, 0);
  assert.equal(calls.release, 0);
});

test("an already-issued retry returns the stored representation without rendering", async () => {
  const { calls, dependencies } = issueDependencies({
    claim: async () => ({ alreadyIssued: true, letter: { id: ID, status: "ISSUED", letterNumber: NUMBER } }),
  });
  const result = await issueOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
  assert.equal(result.letterNumber, NUMBER);
  assert.equal(calls.render, 0);
  assert.equal(calls.store, 0);
});

test("a concurrent loser returns the committed identity without rendering another artifact", async () => {
  const { calls, dependencies } = issueDependencies({
    acquireLease: async () => null,
    findState: async () => draft({ status: "ISSUED", letterNumber: NUMBER, finalDocument: stored }),
  });
  const result = await issueOfficialLetter({ id: ID, userId: USER_ID, role: "superAdmin", dependencies });
  assert.equal(result.letterNumber, NUMBER);
  assert.equal(calls.render, 0);
  assert.equal(calls.store, 0);
});

test("download resolves the immutable stored artifact for ISSUED and VOID, including archived records", async () => {
  for (const status of ["ISSUED", "VOID"]) {
    const result = await getOfficialLetterDownload({
      id: ID,
      role: "admin",
      dependencies: {
        findLetter: async () => draft({ status, archivedAt: new Date(), finalDocument: stored }),
        resolveStored: async () => "C:/private/letter.pdf",
      },
    });
    assert.equal(result.filePath, "C:/private/letter.pdf");
    assert.equal(result.downloadName, `${NUMBER}.pdf`);
  }
  await assert.rejects(() => getOfficialLetterDownload({
    id: ID, role: "admin", dependencies: { findLetter: async () => draft() },
  }), (error) => error.code === "OFFICIAL_LETTER_DOWNLOAD_NOT_ALLOWED");
});

test("issue is superAdmin-only and private download is admin-only", async () => {
  await assert.rejects(() => issueOfficialLetter({ id: ID, userId: USER_ID, role: "admin" }), (error) => error.statusCode === 403);
  await assert.rejects(() => getOfficialLetterDownload({ id: ID, role: "user" }), (error) => error.statusCode === 403);
});

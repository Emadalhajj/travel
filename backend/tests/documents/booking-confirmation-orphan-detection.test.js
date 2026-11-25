import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import {
  scanOrphanConfirmationFileCandidates,
} from "../../services/operations/service-document-storage-service.js";

const NOW = new Date("2026-11-02T10:00:00.000Z");
const OLD_MTIME = NOW.getTime() - (15 * 24 * 60 * 60 * 1000);
const RECENT_MTIME = NOW.getTime() - (13 * 24 * 60 * 60 * 1000);
const FUTURE_MTIME = NOW.getTime() + 1_000;

const confirmationName = (suffix) =>
  `booking-confirmation-${String(suffix).padStart(24, "0")}-00000000-0000-4000-8000-000000000001.pdf`;

const asyncDirectory = (entries) => ({
  async *[Symbol.asyncIterator]() {
    for (const entry of entries) yield entry;
  },
});

const fileStats = ({ size = 123, mtimeMs = OLD_MTIME, symlink = false } = {}) => ({
  size,
  mtimeMs,
  isFile: () => !symlink,
  isSymbolicLink: () => symlink,
});

const scanDependencies = ({ entries, files = {}, references = [], onReferenceLookup, opendirError } = {}) => {
  const root = path.resolve("service-document-test-root");
  return {
    directory: root,
    opendir: async () => {
      if (opendirError) throw opendirError;
      return asyncDirectory(entries || []);
    },
    lstat: async (filePath) => {
      const file = files[path.basename(filePath)];
      if (!file) {
        const error = new Error("not found");
        error.code = "ENOENT";
        throw error;
      }
      return fileStats(file);
    },
    realpath: async (value) => value,
    open: async (filePath) => ({
      stat: async () => fileStats(files[path.basename(filePath)]),
      close: async () => undefined,
    }),
    findReferencedStorageNames: async ({ storageNames }) => {
      onReferenceLookup?.(storageNames);
      if (references instanceof Error) throw references;
      return new Set(references);
    },
  };
};

test("reports only old unreferenced confirmation PDFs and checks references in one batch", async () => {
  const linked = confirmationName(1);
  const orphan = confirmationName(2);
  let requestedNames;
  const report = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    dependencies: scanDependencies({
      entries: [{ name: linked }, { name: orphan }, { name: "manual-ticket.pdf" }],
      files: { [linked]: {}, [orphan]: {} },
      references: [linked],
      onReferenceLookup: (storageNames) => { requestedNames = storageNames; },
    }),
  });

  assert.deepEqual(requestedNames.sort(), [linked, orphan].sort());
  assert.deepEqual(report.items, [{
    status: "ORPHAN_CANDIDATE",
    storageName: orphan,
    size: 123,
    ageDays: 15,
    reason: "NO_BOOKING_SERVICE_DOCUMENT_REFERENCE",
  }]);
  assert.equal(report.counts.ORPHAN_CANDIDATE, 1);
  assert.equal(report.counts.UNKNOWN, 0);
});

test("excludes recent and future confirmation files before querying their references", async () => {
  const old = confirmationName(3);
  const recent = confirmationName(4);
  const future = confirmationName(5);
  let requestedNames;
  const report = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    dependencies: scanDependencies({
      entries: [{ name: old }, { name: recent }, { name: future }],
      files: {
        [old]: { mtimeMs: OLD_MTIME },
        [recent]: { mtimeMs: RECENT_MTIME },
        [future]: { mtimeMs: FUTURE_MTIME },
      },
      onReferenceLookup: (storageNames) => { requestedNames = storageNames; },
    }),
  });

  assert.deepEqual(requestedNames, [old]);
  assert.deepEqual(report.items.map((item) => item.storageName), [old]);
  assert.equal(report.excludedRecent, 1);
  assert.equal(report.excludedFuture, 1);
});

test("reports a symlink or other unsafe confirmation entry as UNKNOWN, never as a deletion candidate", async () => {
  const unsafe = confirmationName(6);
  const report = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    dependencies: scanDependencies({
      entries: [{ name: unsafe }],
      files: { [unsafe]: { symlink: true } },
    }),
  });

  assert.deepEqual(report.items, [{
    status: "UNKNOWN",
    storageName: unsafe,
    reason: "UNVERIFIABLE_STORAGE_ENTRY",
  }]);
});

test("keeps a bounded page and performs one batched reference lookup for a large directory", async () => {
  const names = Array.from({ length: 150 }, (_, index) => confirmationName(index + 10));
  let calls = 0;
  let requestedNames = [];
  const dependencies = scanDependencies({
    entries: names.map((name) => ({ name })),
    files: Object.fromEntries(names.map((name) => [name, {}])),
    onReferenceLookup: (storageNames) => {
      calls += 1;
      requestedNames = storageNames;
    },
  });
  const report = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    limit: 3,
    dependencies,
  });

  assert.equal(calls, 1);
  assert.equal(requestedNames.length, 3);
  assert.equal(report.items.length, 3);
  assert.ok(report.nextCursor);
  assert.equal(report.scannedEntries, 150);

  const secondPage = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    limit: 3,
    cursor: report.nextCursor,
    dependencies,
  });
  assert.equal(secondPage.items.length, 3);
  assert.notDeepEqual(
    secondPage.items.map((item) => item.storageName),
    report.items.map((item) => item.storageName),
  );
});

test("returns UNKNOWN rather than an orphan candidate when storage or database verification fails", async () => {
  const unreadable = await scanOrphanConfirmationFileCandidates({
    dependencies: scanDependencies({ opendirError: new Error("access denied") }),
  });
  assert.deepEqual(unreadable.items, [{
    status: "UNKNOWN",
    reason: "STORAGE_DIRECTORY_READ_FAILED",
  }]);

  const name = confirmationName(7);
  const databaseUnavailable = await scanOrphanConfirmationFileCandidates({
    now: NOW,
    dependencies: scanDependencies({
      entries: [{ name }],
      files: { [name]: {} },
      references: new Error("database unavailable"),
    }),
  });
  assert.deepEqual(databaseUnavailable.items, [{
    status: "UNKNOWN",
    storageName: name,
    size: 123,
    ageDays: 15,
    reason: "REFERENCE_LOOKUP_FAILED",
  }]);
});

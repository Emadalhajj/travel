import fs from "node:fs/promises";
import fsConstants from "node:fs";
import path from "node:path";

import Booking from "../../models/booking/booking-model.js";
import AppError from "../../utils/AppError.js";
import {
  getServiceDocumentStorageConfiguration,
  validateServiceDocumentStorageEnvironment,
} from "../../config/environment.js";

export const getServiceDocumentStorageDirectory = () =>
  getServiceDocumentStorageConfiguration().directory;

// Retained for compatible imports. Runtime file operations deliberately call
// getServiceDocumentStorageDirectory so API and Worker resolve the same
// explicit production mount even if their working directories differ.
export const SERVICE_DOCUMENT_DIRECTORY = getServiceDocumentStorageDirectory();

// Confirmation PDFs are the only files this read-only report considers. The
// shared service-documents folder also contains tickets, visas, vouchers, and
// manually uploaded files, which must never be inferred to be confirmation
// artifacts merely because they are not referenced by a booking.
const CONFIRMATION_STORAGE_NAME =
  /^booking-confirmation-[a-f\d]{24}-[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}\.pdf$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const ORPHAN_SCAN_MINIMUM_AGE_MS = 14 * DAY_MS;
const DEFAULT_ORPHAN_SCAN_LIMIT = 50;
const MAX_ORPHAN_SCAN_LIMIT = 100;

const safeStorageName = (storageName) => {
  const value = String(storageName || "");
  const filename = path.basename(value);
  if (!filename || filename !== value || path.isAbsolute(value)) {
    throw new AppError("INVALID_SERVICE_DOCUMENT_STORAGE_NAME", 400, "storageName");
  }
  return filename;
};

const isWithinDirectory = (candidate, directory) =>
  candidate === directory || candidate.startsWith(`${directory}${path.sep}`);

/**
 * Resolves a service document only after proving it is a regular file inside
 * the private storage root. This deliberately rejects symlinks rather than
 * following them, including for downloads and recovery checks.
 */
export const resolveServiceDocumentStorageFile = async ({
  storageName,
  allowMissing = false,
  dependencies = {},
}) => {
  const root = dependencies.directory || getServiceDocumentStorageDirectory();
  const lstat = dependencies.lstat || fs.lstat;
  const realpath = dependencies.realpath || fs.realpath;
  const open = dependencies.open || fs.open;
  const filename = safeStorageName(storageName);
  const resolvedRoot = path.resolve(root);
  const filePath = path.resolve(resolvedRoot, filename);
  if (!isWithinDirectory(filePath, resolvedRoot) || path.dirname(filePath) !== resolvedRoot) {
    throw new AppError("INVALID_SERVICE_DOCUMENT_STORAGE_NAME", 400, "storageName");
  }

  let details;
  try {
    details = await lstat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT" && allowMissing) {
      return { exists: false, filePath, storageName: filename };
    }
    if (error?.code === "ENOENT") throw new AppError("DOCUMENT_NOT_FOUND", 404);
    throw error;
  }
  if (!details.isFile() || details.isSymbolicLink()) {
    throw new AppError("UNSAFE_SERVICE_DOCUMENT_STORAGE", 409, "storageName");
  }

  // realpath closes the normal path-traversal/symlink route; O_NOFOLLOW and
  // fstat protect the open operation on platforms that expose the flag.
  const realRoot = await realpath(resolvedRoot);
  const realFile = await realpath(filePath);
  if (!isWithinDirectory(realFile, realRoot) || path.dirname(realFile) !== realRoot) {
    throw new AppError("UNSAFE_SERVICE_DOCUMENT_STORAGE", 409, "storageName");
  }
  const handle = await open(filePath, fsConstants.constants.O_RDONLY | (fsConstants.constants.O_NOFOLLOW || 0));
  try {
    const openedDetails = await handle.stat();
    if (!openedDetails.isFile()) {
      throw new AppError("UNSAFE_SERVICE_DOCUMENT_STORAGE", 409, "storageName");
    }
  } finally {
    await handle.close();
  }
  return {
    exists: true,
    filePath,
    storageName: filename,
    size: details.size,
    mtimeMs: details.mtimeMs,
  };
};

export const serviceDocumentFileExists = async ({ storageName, dependencies = {} }) => {
  const result = await resolveServiceDocumentStorageFile({
    storageName,
    allowMissing: true,
    dependencies,
  });
  return result.exists;
};

/**
 * Repair writes must be explicitly enabled in production because the existing
 * storage is local filesystem based. A deployment must declare whether that
 * filesystem is a verified single-node volume or shared durable storage.
 */
export const assertServiceDocumentRepairStorageReady = () => {
  try {
    return validateServiceDocumentStorageEnvironment().mode;
  } catch (_error) {
    throw new AppError("SERVICE_DOCUMENT_STORAGE_NOT_CONFIGURED", 503, "storage");
  }
};

/**
 * Validates this process can use the declared private mount. `shared` is a
 * deployment topology declaration: a process cannot prove another instance
 * mounted the same volume, so production still needs the cross-process smoke
 * test performed by deployment automation.
 */
export const assertServiceDocumentStorageStartupReady = async ({
  dependencies = {},
} = {}) => {
  const configuration = validateServiceDocumentStorageEnvironment();
  if (process.env.NODE_ENV !== "production") return configuration;
  const stat = dependencies.stat || fs.stat;
  const access = dependencies.access || fs.access;
  const realpath = dependencies.realpath || fs.realpath;
  try {
    const details = await stat(configuration.directory);
    if (!details.isDirectory()) throw new Error("storage path is not a directory");
    await access(
      configuration.directory,
      fsConstants.constants.R_OK |
        fsConstants.constants.W_OK |
        fsConstants.constants.X_OK,
    );
    return { ...configuration, directory: await realpath(configuration.directory) };
  } catch (_error) {
    throw new AppError("SERVICE_DOCUMENT_STORAGE_UNAVAILABLE", 503, "storage");
  }
};

export const removeUnregisteredServiceDocumentFile = async ({ storageName, dependencies = {} }) => {
  const unlink = dependencies.unlink || fs.unlink;
  const file = await resolveServiceDocumentStorageFile({ storageName, dependencies });
  await unlink(file.filePath);
  return true;
};

const normalizeOrphanScanLimit = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_ORPHAN_SCAN_LIMIT;
  return Math.min(parsed, MAX_ORPHAN_SCAN_LIMIT);
};

const normalizeOrphanScanCursor = (value) => {
  const cursor = String(value || "").trim();
  if (!cursor) return null;
  const filename = safeStorageName(cursor);
  if (!CONFIRMATION_STORAGE_NAME.test(filename)) {
    throw new AppError("INVALID_RECOVERY_CURSOR", 400, "cursor");
  }
  return filename;
};

const defaultFindReferencedServiceDocumentStorageNames = async ({ storageNames }) => {
  if (!storageNames.length) return new Set();
  const bookings = await Booking.find({
    "serviceDocuments.storageName": { $in: storageNames },
  })
    .select("serviceDocuments.storageName")
    .lean();
  const references = new Set();
  for (const booking of bookings) {
    for (const document of booking?.serviceDocuments || []) {
      if (storageNames.includes(document?.storageName)) {
        references.add(document.storageName);
      }
    }
  }
  return references;
};

const unknownOrphanScanItem = ({ storageName = "", size = null, ageDays = null, reason }) => ({
  status: "UNKNOWN",
  ...(storageName ? { storageName } : {}),
  ...(Number.isFinite(size) ? { size } : {}),
  ...(Number.isFinite(ageDays) ? { ageDays } : {}),
  reason,
});

/**
 * Reads a bounded result page from the service-document directory without
 * retaining the directory contents in memory. Results are lexicographically
 * cursorable by storageName; each page performs one batched booking-reference
 * lookup, never one lookup per file.
 *
 * This deliberately reports only system-generated confirmation artifacts.
 * A candidate means "unreferenced at scan time", never authorization to
 * delete it. Unsafe or unverifiable entries are reported as UNKNOWN.
 */
export const scanOrphanConfirmationFileCandidates = async ({
  cursor = null,
  limit = DEFAULT_ORPHAN_SCAN_LIMIT,
  now = new Date(),
  dependencies = {},
} = {}) => {
  const normalizedCursor = normalizeOrphanScanCursor(cursor);
  const normalizedLimit = normalizeOrphanScanLimit(limit);
  const scanNow = new Date(now);
  if (Number.isNaN(scanNow.getTime())) {
    throw new AppError("INVALID_DATE", 400, "now");
  }

  const root = dependencies.directory || getServiceDocumentStorageDirectory();
  const opendir = dependencies.opendir || fs.opendir;
  const findReferencedStorageNames =
    dependencies.findReferencedStorageNames ||
    defaultFindReferencedServiceDocumentStorageNames;
  const selected = [];
  let scannedEntries = 0;
  let relevantEntries = 0;
  let excludedRecent = 0;
  let excludedFuture = 0;

  const keepBounded = (item) => {
    selected.push(item);
    selected.sort((left, right) => left.storageName.localeCompare(right.storageName));
    if (selected.length > normalizedLimit) selected.pop();
  };

  let directory;
  try {
    directory = await opendir(root);
  } catch (error) {
    return {
      cursor: normalizedCursor,
      nextCursor: null,
      limit: normalizedLimit,
      minimumAgeDays: ORPHAN_SCAN_MINIMUM_AGE_MS / DAY_MS,
      scannedEntries,
      relevantEntries,
      excludedRecent,
      excludedFuture,
      counts: { ORPHAN_CANDIDATE: 0, UNKNOWN: 1 },
      items: [unknownOrphanScanItem({ reason: "STORAGE_DIRECTORY_READ_FAILED" })],
    };
  }

  try {
    for await (const entry of directory) {
      scannedEntries += 1;
      const storageName = String(entry?.name || "");
      if (
        !CONFIRMATION_STORAGE_NAME.test(storageName) ||
        (normalizedCursor && storageName.localeCompare(normalizedCursor) <= 0)
      ) {
        continue;
      }
      relevantEntries += 1;

      let stored;
      try {
        stored = await resolveServiceDocumentStorageFile({
          storageName,
          dependencies: { ...dependencies, directory: root },
        });
      } catch (error) {
        keepBounded(unknownOrphanScanItem({
          storageName,
          reason: "UNVERIFIABLE_STORAGE_ENTRY",
        }));
        continue;
      }

      const mtimeMs = Number(stored.mtimeMs);
      const ageMs = scanNow.getTime() - mtimeMs;
      if (!Number.isFinite(mtimeMs) || ageMs < 0) {
        excludedFuture += 1;
        continue;
      }
      if (ageMs < ORPHAN_SCAN_MINIMUM_AGE_MS) {
        excludedRecent += 1;
        continue;
      }
      keepBounded({
        status: "PENDING_REFERENCE_CHECK",
        storageName,
        size: stored.size,
        ageDays: Math.floor(ageMs / DAY_MS),
      });
    }
  } catch (error) {
    return {
      cursor: normalizedCursor,
      nextCursor: null,
      limit: normalizedLimit,
      minimumAgeDays: ORPHAN_SCAN_MINIMUM_AGE_MS / DAY_MS,
      scannedEntries,
      relevantEntries,
      excludedRecent,
      excludedFuture,
      counts: { ORPHAN_CANDIDATE: 0, UNKNOWN: 1 },
      items: [unknownOrphanScanItem({ reason: "STORAGE_DIRECTORY_READ_FAILED" })],
    };
  }

  const referenceCheckItems = selected.filter(
    (item) => item.status === "PENDING_REFERENCE_CHECK",
  );
  let references;
  try {
    references = await findReferencedStorageNames({
      storageNames: referenceCheckItems.map((item) => item.storageName),
    });
    references = new Set(references || []);
  } catch (error) {
    references = null;
  }

  const items = selected
    .map((item) => {
      if (item.status === "UNKNOWN") return item;
      if (!references) {
        return unknownOrphanScanItem({
          storageName: item.storageName,
          size: item.size,
          ageDays: item.ageDays,
          reason: "REFERENCE_LOOKUP_FAILED",
        });
      }
      if (references.has(item.storageName)) return null;
      return {
        status: "ORPHAN_CANDIDATE",
        storageName: item.storageName,
        size: item.size,
        ageDays: item.ageDays,
        reason: "NO_BOOKING_SERVICE_DOCUMENT_REFERENCE",
      };
    })
    .filter(Boolean);
  const lastScanned = selected.at(-1)?.storageName || null;

  return {
    cursor: normalizedCursor,
    nextCursor: selected.length === normalizedLimit ? lastScanned : null,
    limit: normalizedLimit,
    minimumAgeDays: ORPHAN_SCAN_MINIMUM_AGE_MS / DAY_MS,
    scannedEntries,
    relevantEntries,
    excludedRecent,
    excludedFuture,
    counts: {
      ORPHAN_CANDIDATE: items.filter((item) => item.status === "ORPHAN_CANDIDATE").length,
      UNKNOWN: items.filter((item) => item.status === "UNKNOWN").length,
    },
    items,
  };
};

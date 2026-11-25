import mongoose from "mongoose";

import {
  buildLegalDocumentPublicationDryRunReport,
  legalDocumentLegacyFilter,
} from "./legal-document-publication-dry-run-lib.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const ISOLATED_DATABASE_NAME = /^travel_legacy_audit_[a-z0-9_]+$/i;

const assertDryRunOnly = () => {
  const args = process.argv.slice(2);
  if (args.some((arg) => /^(?:--)?(?:execute|apply|write|migrate|force)$/i.test(String(arg)))) {
    throw new Error("This legal-document tool supports dry-run only; write flags are forbidden");
  }
  if (args.some((arg) => String(arg) !== "--dry-run")) {
    throw new Error("Only the optional --dry-run argument is supported");
  }
};

const readIsolatedConnection = () => {
  const uri = String(process.env.LEGAL_DOCUMENT_DRY_RUN_URI || "").trim();
  const dbName = String(process.env.LEGAL_DOCUMENT_DRY_RUN_DB || "").trim();
  if (!uri || !dbName) throw new Error("LEGAL_DOCUMENT_DRY_RUN_URI and LEGAL_DOCUMENT_DRY_RUN_DB are required");
  const parsed = new URL(uri);
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error("LEGAL_DOCUMENT_DRY_RUN_URI must use a loopback MongoDB host");
  }
  if (!ISOLATED_DATABASE_NAME.test(dbName)) {
    throw new Error("LEGAL_DOCUMENT_DRY_RUN_DB must match travel_legacy_audit_<name>");
  }
  return { uri, dbName };
};

const run = async () => {
  assertDryRunOnly();
  const { uri, dbName } = readIsolatedConnection();
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  const db = mongoose.connection.db;
  const documents = await db.collection("legaldocuments").find({}, {
    projection: {
      sectionCode: 1, documentType: 1, version: 1, publicationStatus: 1,
      publishedAt: 1, isActive: 1, isDeleted: 1, effectiveFrom: 1, effectiveUntil: 1,
    },
  }).toArray();
  const legacyIds = documents
    .filter((document) => legalDocumentLegacyFilter.$or.some((condition) => {
      if (condition.publicationStatus?.$exists === false) return !("publicationStatus" in document);
      return document.publicationStatus === condition.publicationStatus;
    }))
    .map(({ _id }) => _id);
  const audits = legacyIds.length === 0 ? [] : await db.collection("auditlogs").find({
    entity: "legal_document",
    entityId: { $in: legacyIds },
  }, {
    projection: { entityId: 1, action: 1, before: 1, after: 1, createdAt: 1 },
  }).toArray();
  const report = buildLegalDocumentPublicationDryRunReport({ documents, audits });
  console.log(JSON.stringify({
    environment: "isolated-loopback",
    database: dbName,
    auditRecordsRead: audits.length,
    ...report,
  }, null, 2));
};

try {
  await run();
} finally {
  await mongoose.disconnect();
}

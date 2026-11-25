import assert from "node:assert/strict";
import test from "node:test";

import {
  buildLegalDocumentPublicationDryRunReport,
  legalDocumentLegacyFilter,
} from "../../scripts/migrations/legal-documents/legal-document-publication-dry-run-lib.js";

const date = (value) => new Date(value);
const legacy = (id, overrides = {}) => ({
  _id: id,
  sectionCode: "EXTRA_SERVICE_BOOKING",
  documentType: "TERMS",
  version: `v-${id}`,
  isActive: true,
  isDeleted: false,
  effectiveFrom: date("2026-01-01T00:00:00.000Z"),
  effectiveUntil: null,
  ...overrides,
});

test("legal-document publication dry run only promotes records with direct lifecycle evidence", () => {
  const documents = [
    legacy("published-proof", { publishedAt: date("2026-01-02T00:00:00.000Z") }),
    legacy("draft-proof", { documentType: "PRIVACY" }),
    legacy("unproven", { documentType: "CANCELLATION_NOTICE" }),
    legacy("overlaps-published", { documentType: "REFUND_NOTICE", publishedAt: date("2026-01-02T00:00:00.000Z") }),
    {
      _id: "published-baseline",
      sectionCode: "EXTRA_SERVICE_BOOKING",
      documentType: "REFUND_NOTICE",
      version: "v-baseline",
      publicationStatus: "PUBLISHED",
      isActive: true,
      isDeleted: false,
      effectiveFrom: date("2026-01-01T00:00:00.000Z"),
      effectiveUntil: null,
    },
  ];
  const audits = [{
    entityId: "draft-proof",
    action: "create",
    before: {},
    after: { publicationStatus: "DRAFT" },
  }];

  const report = buildLegalDocumentPublicationDryRunReport({
    documents,
    audits,
    at: date("2026-06-01T00:00:00.000Z"),
  });
  const byId = Object.fromEntries(report.proposedChanges.map((item) => [item.id, item]));

  assert.equal(report.mode, "dry-run");
  assert.equal(report.databaseWrites, 0);
  assert.equal(report.summary.legacyUnclassified, 4);
  assert.equal(byId["published-proof"].proposedPublicationStatus, "PUBLISHED");
  assert.equal(byId["draft-proof"].proposedPublicationStatus, "DRAFT");
  assert.equal(byId.unproven.proposedPublicationStatus, "LEGACY_REVIEW");
  assert.deepEqual(byId.unproven.reasonCodes, ["LIFECYCLE_EVIDENCE_MISSING"]);
  assert.equal(byId["overlaps-published"].proposedPublicationStatus, "LEGACY_REVIEW");
  assert.ok(byId["overlaps-published"].reasonCodes.includes("EFFECTIVE_PERIOD_OVERLAP"));
  assert.equal(report.summary.proposedStatuses.PUBLISHED, 1);
  assert.equal(report.summary.proposedStatuses.DRAFT, 1);
  assert.equal(report.summary.proposedStatuses.LEGACY_REVIEW, 2);
});

test("legacy filter selects only missing, null, or blank publication status values", () => {
  assert.equal(legalDocumentLegacyFilter.$or.length, 3);
  assert.deepEqual(legalDocumentLegacyFilter.$or[0], { publicationStatus: { $exists: false } });
});

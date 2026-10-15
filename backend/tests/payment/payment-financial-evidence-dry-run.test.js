import assert from "node:assert/strict";
import test from "node:test";

import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { FINANCIAL_EVENT_TYPES, FINANCIAL_EVIDENCE_SOURCES } from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  assertFinancialEvidenceDryRunMode,
  runFinancialEvidenceDryRun,
} from "../../scripts/migrations/payments/financial-evidence-dry-run-lib.js";

const transaction = (id, overrides = {}) => ({
  _id: id,
  booking: `booking-${id}`,
  amount: 1000,
  currency: "SAR",
  status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  providerReference: `provider-${id}`,
  events: [],
  financialEvents: [],
  ...overrides,
});

const captureAudit = (id, overrides = {}) => ({
  _id: `audit-${id}`,
  action: AUDIT_ACTIONS.CAPTURE,
  entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
  entityId: id,
  after: { amount: 1000, currency: "SAR" },
  metadata: {
    providerResult: {
      amount: 1000,
      currency: "SAR",
      timestamp: "2026-06-15T12:00:00.000Z",
      providerReference: `provider-${id}`,
      rawProviderPayload: { secret: "must-not-leak" },
    },
    authorization: "must-not-leak",
  },
  createdAt: "2026-06-15T12:01:00.000Z",
  ...overrides,
});

const createReaders = ({ transactions = [], auditLogs = [] } = {}) => {
  const calls = { transactionBatches: [], auditBatches: [] };
  return {
    calls,
    readTransactionBatch: async ({ afterId, limit }) => {
      calls.transactionBatches.push({ afterId, limit });
      const start = afterId
        ? transactions.findIndex(({ _id }) => String(_id) === String(afterId)) + 1
        : 0;
      return transactions.slice(start, start + limit);
    },
    readAuditLogsForTransactionIds: async (ids) => {
      const normalized = ids.map(String);
      calls.auditBatches.push(normalized);
      return auditLogs.filter(({ entityId }) => normalized.includes(String(entityId)));
    },
  };
};

test("dry-run is the only supported mode and execute is rejected", () => {
  assert.equal(assertFinancialEvidenceDryRunMode([]), "dry-run");
  assert.equal(assertFinancialEvidenceDryRunMode(["--batch-size=50"]), "dry-run");
  assert.throws(
    () => assertFinancialEvidenceDryRunMode(["--execute"]),
    /read-only/,
  );
});

test("empty database returns a deterministic zero-write report", async () => {
  const readers = createReaders();
  const first = await runFinancialEvidenceDryRun({ ...readers, batchSize: 2 });
  const second = await runFinancialEvidenceDryRun({ ...createReaders(), batchSize: 2 });
  assert.deepEqual(first, second);
  assert.equal(first.mode, "dry-run");
  assert.equal(first.summary.transactionsScanned, 0);
  assert.equal(first.summary.databaseWrites, 0);
  assert.equal(first.summary.wouldUpdateTransactions, 0);
});

test("single batch scopes AuditLog reads to only that transaction batch", async () => {
  const rows = [transaction("001"), transaction("002")];
  const readers = createReaders({
    transactions: rows,
    auditLogs: [captureAudit("001"), captureAudit("002"), captureAudit("outside")],
  });
  const report = await runFinancialEvidenceDryRun({ ...readers, batchSize: 10 });
  assert.deepEqual(readers.calls.auditBatches, [["001", "002"]]);
  assert.equal(report.summary.transactionsScanned, 2);
  assert.equal(report.summary.classifications.PROVABLE, 2);
  assert.equal(report.summary.wouldAppend, 2);
});

test("multiple batches include the final partial batch without unbounded reads", async () => {
  const rows = ["001", "002", "003", "004", "005"].map((id) => transaction(id));
  const readers = createReaders({ transactions: rows, auditLogs: rows.map(({ _id }) => captureAudit(_id)) });
  const report = await runFinancialEvidenceDryRun({ ...readers, batchSize: 2 });
  assert.deepEqual(readers.calls.transactionBatches.map(({ limit }) => limit), [2, 2, 2]);
  assert.deepEqual(readers.calls.auditBatches.map((ids) => ids.length), [2, 2, 1]);
  assert.equal(report.summary.transactionsScanned, 5);
  assert.equal(report.summary.wouldAppend, 5);
});

test("classification, reason, type, currency and unresolved-period breakdowns are reported", async () => {
  const complete = transaction("001", {
    financialEvents: [{
      operationKey: "capture-existing",
      type: FINANCIAL_EVENT_TYPES.CAPTURE,
      amount: 1000,
      currency: "SAR",
      occurredAt: "2026-05-10T10:00:00.000Z",
      evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER,
    }],
  });
  const provable = transaction("002", { currency: "USD" });
  const manual = transaction("003", {
    status: PAYMENT_TRANSACTION_STATUSES.REFUNDED,
    events: [{ eventCode: "PAYMENT_REFUNDED", createdAt: null }],
  });
  const invalid = transaction("004");
  const readers = createReaders({
    transactions: [complete, provable, manual, invalid],
    auditLogs: [
      captureAudit("002", {
        after: { amount: 1000, currency: "USD" },
        metadata: { providerResult: { amount: 1000, currency: "USD", timestamp: "2026-06-15T12:00:00.000Z" } },
      }),
      captureAudit("003"),
      captureAudit("004", {
        metadata: { providerResult: { amount: 1000, currency: "EUR", timestamp: "2026-07-01T12:00:00.000Z" } },
      }),
    ],
  });
  const report = await runFinancialEvidenceDryRun({ ...readers, batchSize: 4 });
  assert.deepEqual(report.summary.classifications, {
    ALREADY_COMPLETE: 1,
    PROVABLE: 1,
    MANUAL_REVIEW: 1,
    INVALID: 1,
  });
  assert.equal(report.byType.CAPTURE.ALREADY_COMPLETE, 1);
  assert.equal(report.byType.CAPTURE.PROVABLE, 1);
  assert.equal(report.byType.REFUND.MANUAL_REVIEW, 1);
  assert.equal(report.byCurrency.SAR.INVALID, 1);
  assert.equal(report.byCurrency.USD.PROVABLE, 1);
  assert.equal(report.reasonBreakdown.REFUND_AMOUNT_AND_OCCURRED_AT_NOT_PROVEN, 1);
  assert.equal(report.reasonBreakdown.EVENT_CURRENCY_MISMATCH, 1);
  assert.equal(report.unresolvedHistoricalEvidence.manualReview, 1);
  assert.equal(report.unresolvedHistoricalEvidence.invalid, 1);
  assert.equal(report.unresolvedHistoricalEvidence.affectedPeriods.UNKNOWN, 2);
});

test("multiple refunds are counted as independent would-append events", async () => {
  const row = transaction("001", { status: PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED });
  const refund = (id, amount, timestamp) => ({
    ...captureAudit("001"),
    _id: id,
    action: AUDIT_ACTIONS.REFUND,
    metadata: { providerResult: { amount, currency: "SAR", timestamp } },
  });
  const readers = createReaders({
    transactions: [row],
    auditLogs: [
      captureAudit("001"),
      refund("refund-a", 200, "2026-06-16T12:00:00.000Z"),
      refund("refund-b", 300, "2026-06-17T12:00:00.000Z"),
      { ...refund("refund-b-duplicate", 300, "2026-06-17T12:00:00.000Z"), metadata: { providerResult: { amount: 300, currency: "SAR", timestamp: "2026-06-17T12:00:00.000Z", providerReference: "refund-b" } } },
    ],
  });
  // Give the original B evidence the same provider operation identity as its duplicate.
  readers.readAuditLogsForTransactionIds = async () => [
    captureAudit("001"),
    refund("refund-a", 200, "2026-06-16T12:00:00.000Z"),
    { ...refund("refund-b", 300, "2026-06-17T12:00:00.000Z"), metadata: { providerResult: { amount: 300, currency: "SAR", timestamp: "2026-06-17T12:00:00.000Z", providerReference: "refund-b" } } },
    { ...refund("refund-b-duplicate", 300, "2026-06-17T12:00:00.000Z"), metadata: { providerResult: { amount: 300, currency: "SAR", timestamp: "2026-06-17T12:00:00.000Z", providerReference: "refund-b" } } },
  ];
  const report = await runFinancialEvidenceDryRun({ ...readers, batchSize: 1 });
  assert.equal(report.summary.classifications.PROVABLE, 1);
  assert.equal(report.summary.wouldAppend, 3);
});

test("report serialization never exposes Audit metadata or provider payload", async () => {
  const readers = createReaders({ transactions: [transaction("001")], auditLogs: [captureAudit("001")] });
  const report = await runFinancialEvidenceDryRun({ ...readers });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes("rawProviderPayload"), false);
  assert.equal(serialized.includes("must-not-leak"), false);
  assert.equal(serialized.includes("authorization"), false);
  assert.equal(serialized.includes("metadata"), false);
});

test("a resolver exception aborts the dry-run instead of returning a partial report", async () => {
  const readers = createReaders({ transactions: [transaction("001"), transaction("002")] });
  await assert.rejects(
    () => runFinancialEvidenceDryRun({
      ...readers,
      batchSize: 1,
      classify: ({ transaction: row }) => {
        if (row._id === "002") throw new Error("malformed fixture");
        return { classification: "ALREADY_COMPLETE", reasons: [], candidates: [] };
      },
    }),
    /malformed fixture/,
  );
});

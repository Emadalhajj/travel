import assert from "node:assert/strict";
import test from "node:test";

import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { FINANCIAL_EVENT_TYPES, FINANCIAL_EVIDENCE_SOURCES } from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { runFinancialEvidenceExecute } from "../../scripts/migrations/payments/financial-evidence-execute-lib.js";
import {
  runFinancialEvidenceVerification,
  verifyFinancialLedger,
} from "../../scripts/migrations/payments/financial-evidence-verification-lib.js";

const audit = ({ transactionId, action, amount, currency, timestamp, reference }) => ({
  _id: `${transactionId}-${action}-${reference || "unknown"}`,
  action,
  entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
  entityId: transactionId,
  after: { amount, currency },
  metadata: { providerResult: { amount, currency, timestamp, providerReference: reference } },
  createdAt: timestamp || "2026-06-30T00:00:00.000Z",
});

const buildScenario = () => {
  const rows = [
    {
      _id: "T1", amount: 1000, currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
      events: [], financialEvents: [],
    },
    {
      _id: "T2", amount: 500, currency: "USD",
      status: PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      events: [], financialEvents: [],
    },
    {
      _id: "T3", amount: 1000, currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      events: [], financialEvents: [],
    },
  ];
  const audits = new Map([
    ["T1", [
      audit({ transactionId: "T1", action: AUDIT_ACTIONS.CAPTURE, amount: 1000, currency: "SAR", timestamp: "2026-04-01T10:00:00.000Z", reference: "capture-t1" }),
      audit({ transactionId: "T1", action: AUDIT_ACTIONS.REFUND, amount: 200, currency: "SAR", timestamp: "2026-05-01T10:00:00.000Z", reference: "refund-t1-a" }),
      audit({ transactionId: "T1", action: AUDIT_ACTIONS.REFUND, amount: 300, currency: "SAR", timestamp: "2026-06-01T10:00:00.000Z", reference: "refund-t1-b" }),
    ]],
    ["T2", [
      audit({ transactionId: "T2", action: AUDIT_ACTIONS.CAPTURE, amount: 500, currency: "USD", timestamp: "2026-04-10T10:00:00.000Z", reference: "capture-t2" }),
      audit({ transactionId: "T2", action: AUDIT_ACTIONS.REFUND, amount: undefined, currency: "USD", timestamp: "2026-07-01T10:00:00.000Z", reference: "refund-t2" }),
    ]],
    ["T3", [
      audit({ transactionId: "T3", action: AUDIT_ACTIONS.CAPTURE, amount: 1000, currency: "SAR", timestamp: "2026-04-20T10:00:00.000Z", reference: "capture-t3" }),
      audit({ transactionId: "T3", action: AUDIT_ACTIONS.REFUND, amount: 1200, currency: "SAR", timestamp: "2026-05-20T10:00:00.000Z", reference: "refund-t3" }),
    ]],
  ]);

  const readTransactionBatch = async ({ afterId, limit }) => {
    const start = afterId ? rows.findIndex(({ _id }) => _id === String(afterId)) + 1 : 0;
    return rows.slice(start, start + limit);
  };
  const readAuditLogsForTransactionIds = async (ids) => ids.flatMap((id) => audits.get(String(id)) || []);
  const readCurrentEvidence = async (id) => ({
    transaction: rows.find(({ _id }) => _id === String(id)),
    auditLogs: audits.get(String(id)) || [],
  });
  const appendFinancialEvent = async ({ transactionId, ...event }) => {
    const row = rows.find(({ _id }) => _id === String(transactionId));
    const existing = row.financialEvents.find(({ operationKey }) => operationKey === event.operationKey);
    if (existing) return { event: existing, appended: false };
    const captured = row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.CAPTURE)
      .reduce((sum, item) => sum + item.amount, 0);
    const refunded = row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND)
      .reduce((sum, item) => sum + item.amount, 0);
    if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE && captured + event.amount > row.amount) throw new Error("capture ceiling");
    if (event.type === FINANCIAL_EVENT_TYPES.REFUND && refunded + event.amount > captured) throw new Error("refund ceiling");
    row.financialEvents.push({ ...event });
    return { event, appended: true };
  };
  return {
    rows, audits, readTransactionBatch, readAuditLogsForTransactionIds,
    readCurrentEvidence, appendFinancialEvent,
  };
};

test("ledger verifier detects corrupted event schema and cumulative invariants", () => {
  const base = {
    amount: 1000,
    currency: "SAR",
    financialEvents: [
      { operationKey: "same", type: "CAPTURE", amount: 1100, currency: "SAR", occurredAt: "invalid", evidenceSource: "UNKNOWN" },
      { operationKey: "same", type: "REFUND", amount: 1200, currency: "USD", occurredAt: null, evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER },
      { operationKey: "third", type: "OTHER", amount: 0, currency: "XYZ", occurredAt: new Date(), evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER },
    ],
  };
  const result = verifyFinancialLedger(base);
  const reasons = new Set(result.failures.map(({ reasonCode }) => reasonCode));
  [
    "DUPLICATE_OPERATION_KEY", "UNKNOWN_FINANCIAL_EVENT_TYPE",
    "INVALID_FINANCIAL_EVENT_AMOUNT", "INVALID_FINANCIAL_EVENT_CURRENCY",
    "FINANCIAL_EVENT_CURRENCY_MISMATCH", "MISSING_FINANCIAL_EVENT_OCCURRED_AT",
    "INVALID_EVIDENCE_SOURCE", "CAPTURE_EXCEEDS_TRANSACTION_AMOUNT",
    "REFUND_EXCEEDS_CAPTURED_AMOUNT", "NEGATIVE_NET_COLLECTED",
  ].forEach((reason) => assert.ok(reasons.has(reason), reason));
});

test("end-to-end execute converts provable evidence and verify preserves data-quality warnings", async () => {
  const scenario = buildScenario();
  const before = await runFinancialEvidenceVerification({ ...scenario, batchSize: 2 });
  assert.equal(before.summary.pendingProvableEvents, 3);
  assert.equal(before.integrity.status, "FAIL");
  assert.equal(before.dataQuality.manualReview, 1);
  assert.equal(before.dataQuality.invalidLegacyEvidence, 1);

  const executed = await runFinancialEvidenceExecute({
    ...scenario,
    batchSize: 2,
    recordMigrationAudit: async () => {},
  });
  assert.equal(executed.summary.appended, 3);

  const after = await runFinancialEvidenceVerification({ ...scenario, batchSize: 2 });
  assert.equal(after.summary.pendingProvableEvents, 0);
  assert.equal(after.summary.classifications.ALREADY_COMPLETE, 1);
  assert.equal(after.summary.classifications.MANUAL_REVIEW, 1);
  assert.equal(after.summary.classifications.INVALID, 1);
  assert.equal(after.integrity.status, "PASS");
  assert.equal(after.dataQuality.status, "INCOMPLETE");
  assert.equal(after.dataQuality.affectedPeriods["2026-04"], 1);
  assert.equal(after.dataQuality.affectedPeriods.UNKNOWN, 1);
  assert.deepEqual(after.financialTotalsByCurrency.SAR, {
    grossCaptured: 1000,
    confirmedRefunded: 500,
    netCollected: 500,
  });
  assert.equal(after.summary.databaseWrites, 0);

  const repeated = await runFinancialEvidenceVerification({ ...scenario, batchSize: 2 });
  assert.deepEqual(repeated, after);
  const serialized = JSON.stringify(after);
  assert.equal(serialized.includes("metadata"), false);
  assert.equal(serialized.includes("providerResult"), false);
});

test("historical evidence mismatch and orphan migrated events fail integrity", async () => {
  const scenario = buildScenario();
  await runFinancialEvidenceExecute({ ...scenario, recordMigrationAudit: async () => {} });
  const t1 = scenario.rows[0];
  const refund = t1.financialEvents.find(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND);
  refund.amount = 250;
  t1.financialEvents.push({
    operationKey: "migration:payment:T1:refund:orphan:1",
    type: FINANCIAL_EVENT_TYPES.REFUND,
    amount: 1,
    currency: "SAR",
    occurredAt: "2026-06-02T10:00:00.000Z",
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.MIGRATION,
    providerReference: "orphan",
  });
  const report = await runFinancialEvidenceVerification({ ...scenario });
  const reasons = report.integrity.failures.map(({ reasonCode }) => reasonCode);
  assert.equal(report.integrity.status, "FAIL");
  assert.ok(reasons.includes("HISTORICAL_EVIDENCE_MISMATCH"));
  assert.ok(reasons.includes("MIGRATED_EVENT_SOURCE_NOT_PROVEN"));
});

test("verification batches reads and never calls a write adapter", async () => {
  const scenario = buildScenario();
  let batches = 0;
  const report = await runFinancialEvidenceVerification({
    ...scenario,
    batchSize: 2,
    readTransactionBatch: async (args) => {
      batches += 1;
      return scenario.readTransactionBatch(args);
    },
  });
  assert.equal(batches, 2);
  assert.equal(report.summary.databaseWrites, 0);
});

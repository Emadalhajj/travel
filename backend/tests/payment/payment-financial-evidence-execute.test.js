import assert from "node:assert/strict";
import test from "node:test";

import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { FINANCIAL_EVENT_TYPES, FINANCIAL_EVIDENCE_SOURCES } from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { assertExecuteApproved } from "../../scripts/operations/database-safety.js";
import {
  runFinancialEvidenceExecute,
} from "../../scripts/migrations/payments/financial-evidence-execute-lib.js";
import {
  buildFinancialEvidenceTransactionFilter,
  parseFinancialEvidenceBatchSize,
  parseFinancialEvidenceScope,
} from "../../scripts/migrations/payments/financial-evidence-scope.js";

const captureAudit = (id) => ({
  _id: `audit-${id}`,
  action: AUDIT_ACTIONS.CAPTURE,
  entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
  entityId: id,
  after: { amount: 1000, currency: "SAR" },
  metadata: { providerResult: {
    amount: 1000,
    currency: "SAR",
    timestamp: "2026-06-01T10:00:00.000Z",
    providerReference: `provider-${id}`,
  } },
  createdAt: "2026-06-01T10:01:00.000Z",
});

const refundAudit = (id, operation, amount, timestamp) => ({
  ...captureAudit(id),
  _id: operation,
  action: AUDIT_ACTIONS.REFUND,
  metadata: { providerResult: {
    amount,
    currency: "SAR",
    timestamp,
    providerReference: operation,
  } },
});

const makeHarness = ({ count = 1, configure = null } = {}) => {
  const rows = Array.from({ length: count }, (_, index) => {
    const id = String(index + 1).padStart(3, "0");
    return {
      _id: id,
      amount: 1000,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      providerReference: `provider-${id}`,
      events: [],
      financialEvents: [],
    };
  });
  const audits = new Map(rows.map((row) => [row._id, [captureAudit(row._id)]]));
  const traces = [];
  if (configure) configure({ rows, audits });

  const appendFinancialEvent = async ({ transactionId, ...event }) => {
    const row = rows.find(({ _id }) => _id === String(transactionId));
    const existing = row.financialEvents.find(({ operationKey }) => operationKey === event.operationKey);
    if (existing) return { event: existing, appended: false };
    if (event.currency !== row.currency) throw Object.assign(new Error("currency mismatch"), { code: "PAYMENT_CURRENCY_MISMATCH" });
    const captured = row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.CAPTURE)
      .reduce((sum, item) => sum + item.amount, 0);
    const refunded = row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND)
      .reduce((sum, item) => sum + item.amount, 0);
    if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE && captured + event.amount > row.amount) {
      throw Object.assign(new Error("capture exceeded"), { code: "PAYMENT_CAPTURE_EXCEEDS_TRANSACTION" });
    }
    if (event.type === FINANCIAL_EVENT_TYPES.REFUND && refunded + event.amount > captured) {
      throw Object.assign(new Error("refund exceeded"), { code: "PAYMENT_REFUND_EXCEEDS_CAPTURED" });
    }
    row.financialEvents.push({ ...event });
    return { event, appended: true };
  };

  return {
    rows,
    audits,
    traces,
    appendFinancialEvent,
    readTransactionBatch: async ({ afterId, limit }) => {
      const start = afterId ? rows.findIndex(({ _id }) => _id === String(afterId)) + 1 : 0;
      return rows.slice(start, start + limit).map(({ _id }) => ({ _id }));
    },
    readCurrentEvidence: async (transactionId) => ({
      transaction: rows.find(({ _id }) => _id === String(transactionId)),
      auditLogs: audits.get(String(transactionId)) || [],
    }),
    recordMigrationAudit: async (trace) => { traces.push(trace); },
  };
};

test("execute authorization and dry-run/execute scope semantics are explicit", () => {
  const id = "507f1f77bcf86cd799439011";
  const scope = parseFinancialEvidenceScope([
    `--ids=${id}`,
    "--date-from=2026-01-01",
    "--date-to=2026-02-01",
  ]);
  assert.equal(parseFinancialEvidenceBatchSize(["--batch-size=50"]), 50);
  assert.deepEqual(buildFinancialEvidenceTransactionFilter({ afterId: id, scope }), {
    _id: { $gt: id, $in: [id] },
    createdAt: { $gte: scope.dateFrom, $lt: scope.dateTo },
  });
  assert.throws(() => assertExecuteApproved({
    execute: true,
    operation: "test migration",
    env: { DB_URL: "mongodb://example", DB_NAME: "staging", DATA_OPERATION_CONFIRM: "" },
  }), /DATA_OPERATION_CONFIRM=staging/);
  assert.doesNotThrow(() => assertExecuteApproved({
    execute: true,
    operation: "test migration",
    env: { DB_URL: "mongodb://example", DB_NAME: "staging", DATA_OPERATION_CONFIRM: "staging" },
  }));
});

test("only current PROVABLE evidence is appended and a second execute creates no duplicate", async () => {
  const harness = makeHarness();
  const first = await runFinancialEvidenceExecute({ ...harness, batchSize: 1 });
  const second = await runFinancialEvidenceExecute({ ...harness, batchSize: 1 });
  assert.equal(first.summary.appended, 1);
  assert.equal(first.summary.databaseWrites, 1);
  assert.equal(second.summary.classifications.ALREADY_COMPLETE, 1);
  assert.equal(second.summary.appendAttempted, 0);
  assert.equal(harness.rows[0].financialEvents.length, 1);
  assert.equal(harness.traces[0].result, "APPENDED");
  assert.equal("providerResult" in harness.traces[0], false);
});

test("partial interruption is recoverable without duplicate events", async () => {
  const harness = makeHarness({ count: 100 });
  let completed = 0;
  await assert.rejects(
    () => runFinancialEvidenceExecute({
      ...harness,
      batchSize: 20,
      onProgress: () => {
        completed += 1;
        if (completed === 47) throw new Error("forced crash");
      },
    }),
    /forced crash/,
  );
  assert.equal(harness.rows.reduce((sum, row) => sum + row.financialEvents.length, 0), 47);
  const resumed = await runFinancialEvidenceExecute({ ...harness, batchSize: 20 });
  assert.equal(resumed.summary.appended, 53);
  assert.equal(harness.rows.reduce((sum, row) => sum + row.financialEvents.length, 0), 100);
  assert.equal(new Set(harness.rows.flatMap((row) => row.financialEvents.map(({ operationKey }) => operationKey))).size, 100);
});

test("concurrent execute workers append the same operation at most once", async () => {
  const harness = makeHarness();
  const [left, right] = await Promise.all([
    runFinancialEvidenceExecute({ ...harness, batchSize: 1 }),
    runFinancialEvidenceExecute({ ...harness, batchSize: 1 }),
  ]);
  assert.equal(harness.rows[0].financialEvents.length, 1);
  assert.equal(left.summary.appended + right.summary.appended, 1);
  assert.ok(left.summary.idempotentExisting + right.summary.idempotentExisting <= 1);
});

test("an event appended after re-resolution is reported as idempotent existing", async () => {
  const harness = makeHarness();
  const originalAppend = harness.appendFinancialEvent;
  let raced = false;
  harness.appendFinancialEvent = async (input) => {
    if (!raced) {
      raced = true;
      await originalAppend(input);
    }
    return originalAppend(input);
  };
  const report = await runFinancialEvidenceExecute({ ...harness });
  assert.equal(report.summary.appended, 0);
  assert.equal(report.summary.idempotentExisting, 1);
  assert.equal(report.summary.databaseWrites, 0);
  assert.equal(harness.rows[0].financialEvents.length, 1);
});

test("independent refund operations are both preserved", async () => {
  const harness = makeHarness({ configure: ({ rows, audits }) => {
    rows[0].status = PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED;
    audits.set("001", [
      captureAudit("001"),
      refundAudit("001", "refund-a", 200, "2026-06-02T10:00:00.000Z"),
      refundAudit("001", "refund-b", 300, "2026-06-03T10:00:00.000Z"),
    ]);
  } });
  const report = await runFinancialEvidenceExecute({ ...harness });
  assert.equal(report.summary.appended, 3);
  assert.equal(harness.rows[0].financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND).length, 2);
});

test("a concurrent legitimate refund is revalidated by the append boundary", async () => {
  const harness = makeHarness({ configure: ({ rows, audits }) => {
    rows[0].status = PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED;
    audits.set("001", [
      captureAudit("001"),
      refundAudit("001", "migration-refund", 300, "2026-06-03T10:00:00.000Z"),
    ]);
  } });
  const originalAppend = harness.appendFinancialEvent;
  let injected = false;
  harness.appendFinancialEvent = async (input) => {
    if (input.type === FINANCIAL_EVENT_TYPES.REFUND && !injected) {
      injected = true;
      await originalAppend({
        transactionId: input.transactionId,
        operationKey: "domain-refund",
        type: FINANCIAL_EVENT_TYPES.REFUND,
        amount: 800,
        currency: "SAR",
        occurredAt: new Date("2026-06-02T10:00:00.000Z"),
        evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER,
      });
    }
    return originalAppend(input);
  };
  const report = await runFinancialEvidenceExecute({ ...harness });
  assert.equal(report.summary.appended, 1);
  assert.equal(report.summary.appendFailed, 1);
  assert.equal(report.executionFailures[0].errorCode, "PAYMENT_REFUND_EXCEEDS_CAPTURED");
  assert.equal(harness.traces.at(-1).result, "FAILED");
  assert.equal(harness.traces.at(-1).errorCode, "PAYMENT_REFUND_EXCEEDS_CAPTURED");
  assert.equal("providerResult" in harness.traces.at(-1), false);
});

test("audit failure remains observable and never rolls back or duplicates financial evidence", async () => {
  const harness = makeHarness();
  harness.recordMigrationAudit = async () => { throw Object.assign(new Error("audit unavailable"), { code: "AUDIT_DOWN" }); };
  const report = await runFinancialEvidenceExecute({ ...harness });
  assert.equal(report.summary.appended, 1);
  assert.equal(report.audit.failed, 1);
  assert.equal(report.audit.failures[0].errorCode, "AUDIT_DOWN");
  const rerun = await runFinancialEvidenceExecute({ ...harness });
  assert.equal(rerun.summary.appended, 0);
  assert.equal(harness.rows[0].financialEvents.length, 1);
});

test("manual review and invalid classifications are skipped without append attempts", async () => {
  const harness = makeHarness({ count: 2, configure: ({ rows, audits }) => {
    rows[0].status = PAYMENT_TRANSACTION_STATUSES.REFUNDED;
    audits.set("001", [captureAudit("001"), {
      ...refundAudit("001", "refund-missing", 100, "2026-06-02T10:00:00.000Z"),
      metadata: { providerResult: { currency: "SAR" } },
    }]);
    audits.set("002", [{
      ...captureAudit("002"),
      metadata: { providerResult: { amount: 1000, currency: "USD", timestamp: "2026-06-01T10:00:00.000Z" } },
    }]);
  } });
  const report = await runFinancialEvidenceExecute({ ...harness, batchSize: 2 });
  assert.equal(report.summary.classifications.MANUAL_REVIEW, 1);
  assert.equal(report.summary.classifications.INVALID, 1);
  assert.equal(report.summary.appendAttempted, 0);
  assert.equal(report.reviewDetails.length, 2);
});

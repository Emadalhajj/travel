import assert from "node:assert/strict";
import test from "node:test";

import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { PAYMENT_TRANSACTION_EVENT_CODES } from "../../constants/payments/payment-transaction-events.js";
import {
  classifyLegacyFinancialEvidence,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS as C,
} from "../../scripts/migrations/payments/financial-evidence-migration-lib.js";

const transaction = (overrides = {}) => ({
  _id: "507f1f77bcf86cd799439011",
  amount: 1000,
  currency: "SAR",
  status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  providerReference: "provider-payment-1",
  events: [],
  financialEvents: [],
  ...overrides,
});

const audit = (overrides = {}) => ({
  _id: "audit-1",
  action: AUDIT_ACTIONS.CAPTURE,
  entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
  entityId: "507f1f77bcf86cd799439011",
  after: { amount: 1000, currency: "SAR", status: "captured" },
  metadata: {
    providerResult: {
      amount: 1000,
      currency: "SAR",
      timestamp: "2026-09-30T20:58:00.000Z",
      providerReference: "provider-payment-1",
    },
  },
  createdAt: "2026-09-30T21:00:00.000Z",
  ...overrides,
});

test("complete permanent evidence requires no migration", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({
      financialEvents: [{
        operationKey: "capture-1",
        type: FINANCIAL_EVENT_TYPES.CAPTURE,
        amount: 1000,
        currency: "SAR",
        occurredAt: new Date("2026-09-30T20:58:00.000Z"),
        evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER,
      }],
    }),
    auditLogs: [audit()],
  });
  assert.equal(result.classification, C.ALREADY_COMPLETE);
  assert.deepEqual(result.candidates, []);
});

test("sanitized capture audit is provable and preserves provider occurrence time", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit()],
  });
  assert.equal(result.classification, C.PROVABLE);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].amount, 1000);
  assert.equal(result.candidates[0].currency, "SAR");
  assert.equal(result.candidates[0].occurredAt.toISOString(), "2026-09-30T20:58:00.000Z");
  assert.equal(result.candidates[0].providerReference, "provider-payment-1");
  assert.equal("rawProviderPayload" in result.candidates[0], false);
});

test("confirmed bank approval is provable from its audit timestamp and transaction amount", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({ providerReference: "", transferReference: "TR-1" }),
    auditLogs: [audit({
      action: AUDIT_ACTIONS.BANK_TRANSFER_APPROVE,
      metadata: { providerResult: null },
      after: {
        amount: 1000,
        currency: "SAR",
        verifiedAt: "2026-09-30T20:57:00.000Z",
        transferReference: "TR-1",
      },
    })],
  });
  assert.equal(result.classification, C.PROVABLE);
  assert.equal(result.candidates[0].occurredAt.toISOString(), "2026-09-30T20:57:00.000Z");
});

test("capture timeline is a fallback when no matching audit exists", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({
      events: [{
        _id: "event-1",
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CAPTURED,
        createdAt: "2026-09-30T20:58:00.000Z",
        providerReference: "provider-payment-1",
      }],
    }),
  });
  assert.equal(result.classification, C.PROVABLE);
  assert.equal(result.candidates[0].source.kind, "timeline");
});

test("refund without an exact historical amount requires manual review", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({
      status: PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      events: [{
        _id: "refund-event",
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_REFUNDED,
        createdAt: "2026-10-01T10:00:00.000Z",
      }],
    }),
    auditLogs: [audit(), audit({
      _id: "refund-audit",
      action: AUDIT_ACTIONS.REFUND,
      metadata: { providerResult: { currency: "SAR" } },
    })],
  });
  assert.equal(result.classification, C.MANUAL_REVIEW);
  assert.ok(result.reasons.includes("REFUND_AMOUNT_NOT_PROVEN"));
});

test("multiple exact refund audits remain distinct provable events", () => {
  const refundAudit = (id, amount, timestamp) => audit({
    _id: id,
    action: AUDIT_ACTIONS.REFUND,
    metadata: { providerResult: { amount, currency: "SAR", timestamp } },
  });
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({ status: PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED }),
    auditLogs: [
      audit(),
      refundAudit("refund-a", 200, "2026-10-01T10:00:00.000Z"),
      refundAudit("refund-b", 300, "2026-10-02T10:00:00.000Z"),
    ],
  });
  assert.equal(result.classification, C.PROVABLE);
  assert.equal(result.candidates.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND).length, 2);
});

test("duplicate audit records for one provider operation collapse without double counting", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit(), audit({ _id: "audit-duplicate" })],
  });
  assert.equal(result.classification, C.PROVABLE);
  assert.equal(result.candidates.length, 1);
});

test("conflicting evidence for one provider operation is invalid", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit(), audit({
      _id: "audit-conflict",
      metadata: { providerResult: {
        amount: 900,
        currency: "SAR",
        timestamp: "2026-09-30T20:58:00.000Z",
        providerReference: "provider-payment-1",
      } },
    })],
  });
  assert.equal(result.classification, C.INVALID);
  assert.ok(result.reasons.includes("PROVIDER_REFERENCE_EVIDENCE_CONFLICT"));
});

test("currency contradictions, over-refunds and cross-transaction audits are invalid", () => {
  const currencyMismatch = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit({ metadata: { providerResult: { amount: 1000, currency: "USD", timestamp: "2026-09-30T20:58:00.000Z" } } })],
  });
  assert.equal(currencyMismatch.classification, C.INVALID);
  assert.ok(currencyMismatch.reasons.includes("EVENT_CURRENCY_MISMATCH"));

  const overRefund = classifyLegacyFinancialEvidence({
    transaction: transaction({ status: PAYMENT_TRANSACTION_STATUSES.REFUNDED }),
    auditLogs: [audit(), audit({
      _id: "refund-too-large",
      action: AUDIT_ACTIONS.REFUND,
      metadata: { providerResult: { amount: 1001, currency: "SAR", timestamp: "2026-10-01T00:00:00.000Z" } },
    })],
  });
  assert.equal(overRefund.classification, C.INVALID);
  assert.ok(overRefund.reasons.includes("REFUND_EXCEEDS_CAPTURED"));

  const wrongTransaction = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit({ entityId: "507f191e810c19729de860ea" })],
  });
  assert.equal(wrongTransaction.classification, C.INVALID);
  assert.ok(wrongTransaction.reasons.includes("AUDIT_TRANSACTION_MISMATCH"));

  const wrongEntity = classifyLegacyFinancialEvidence({
    transaction: transaction(),
    auditLogs: [audit({ entity: AUDIT_ENTITIES.BOOKING })],
  });
  assert.equal(wrongEntity.classification, C.INVALID);
  assert.ok(wrongEntity.reasons.includes("AUDIT_ENTITY_MISMATCH"));
});

test("unpaid transactions without financial evidence are already complete", () => {
  const result = classifyLegacyFinancialEvidence({
    transaction: transaction({ status: PAYMENT_TRANSACTION_STATUSES.FAILED }),
  });
  assert.equal(result.classification, C.ALREADY_COMPLETE);
  assert.deepEqual(result.candidates, []);
});

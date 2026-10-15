import assert from "node:assert/strict";
import test from "node:test";

import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import {
  buildFinancialEventAppendFilter,
  createFinancialEventServiceLayer,
  normalizeFinancialEvent,
} from "../../services/payment/payment-financial-event-service.js";

const query = (resolve) => ({ select: async () => resolve() });

const createStore = ({ currency = "SAR", amount = 1000, now } = {}) => {
  const row = {
    _id: "507f1f77bcf86cd799439011",
    currency,
    amount,
    isDeleted: false,
    financialEvents: [],
  };
  const model = {
    findOneAndUpdate(filter, update) {
      return query(() => {
        const event = update.$push.financialEvents;
        if (row.financialEvents.some((item) => item.operationKey === event.operationKey)) return null;
        if (row.currency !== event.currency) return null;
        const captured = row.financialEvents
          .filter((item) => item.type === FINANCIAL_EVENT_TYPES.CAPTURE)
          .reduce((sum, item) => sum + item.amount, 0);
        const refunded = row.financialEvents
          .filter((item) => item.type === FINANCIAL_EVENT_TYPES.REFUND)
          .reduce((sum, item) => sum + item.amount, 0);
        if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE && captured + event.amount > row.amount) return null;
        if (event.type === FINANCIAL_EVENT_TYPES.REFUND && refunded + event.amount > captured) return null;
        row.financialEvents.push({ ...event });
        return row;
      });
    },
    findOne() {
      return query(() => row);
    },
  };
  return {
    row,
    service: createFinancialEventServiceLayer({
      PaymentTransactionModel: model,
      ...(now ? { now } : {}),
    }),
  };
};

const event = (overrides = {}) => ({
  transactionId: "507f1f77bcf86cd799439011",
  operationKey: "capture-1",
  type: FINANCIAL_EVENT_TYPES.CAPTURE,
  amount: 1000,
  currency: "SAR",
  occurredAt: "2026-09-30T20:58:00.000Z",
  evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER,
  providerReference: "provider-1",
  ...overrides,
});

test("financial event normalization rejects invalid amounts, dates and sources", () => {
  assert.throws(() => normalizeFinancialEvent(event({ amount: 0 })), ({ field }) => field === "amount");
  assert.throws(() => normalizeFinancialEvent(event({ amount: -1 })), ({ field }) => field === "amount");
  assert.throws(() => normalizeFinancialEvent(event({ occurredAt: "invalid" })), ({ field }) => field === "occurredAt");
  assert.throws(() => normalizeFinancialEvent(event({ evidenceSource: "RAW_PROVIDER" })), ({ field }) => field === "evidenceSource");
});

test("same confirmed capture operation is appended once and preserves occurredAt", async () => {
  const recordedAt = new Date("2026-10-02T09:00:00.000Z");
  const { row, service } = createStore({ now: () => recordedAt });
  const [first, second] = await Promise.all([
    service.appendConfirmedFinancialEvent(event()),
    service.appendConfirmedFinancialEvent(event()),
  ]);
  assert.equal(row.financialEvents.length, 1);
  assert.equal(first.operationKey, second.operationKey);
  assert.equal(row.financialEvents[0].occurredAt.toISOString(), "2026-09-30T20:58:00.000Z");
  assert.equal(row.financialEvents[0].createdAt.toISOString(), recordedAt.toISOString());
  assert.equal("rawProviderPayload" in row.financialEvents[0], false);
});

test("detailed append result distinguishes a new event from an idempotent existing event", async () => {
  const { service } = createStore();
  const first = await service.appendConfirmedFinancialEventWithResult(event());
  const second = await service.appendConfirmedFinancialEventWithResult(event());
  assert.equal(first.appended, true);
  assert.equal(second.appended, false);
  assert.equal(first.event.operationKey, second.event.operationKey);
});

test("concurrent capture evidence cannot exceed the transaction amount", async () => {
  const { row, service } = createStore();
  const results = await Promise.allSettled([
    service.appendConfirmedFinancialEvent(event({ operationKey: "capture-a", amount: 600 })),
    service.appendConfirmedFinancialEvent(event({ operationKey: "capture-b", amount: 600 })),
  ]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(results.filter(({ status }) => status === "rejected").length, 1);
  assert.equal(results.find(({ status }) => status === "rejected").reason.code, "PAYMENT_CAPTURE_EXCEEDS_TRANSACTION");
  assert.equal(row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.CAPTURE).length, 1);
});

test("multiple partial refunds are cumulative, independent and idempotent", async () => {
  const { row, service } = createStore();
  await service.appendConfirmedFinancialEvent(event());
  const refundA = event({ operationKey: "refund-a", type: FINANCIAL_EVENT_TYPES.REFUND, amount: 200 });
  const refundB = event({ operationKey: "refund-b", type: FINANCIAL_EVENT_TYPES.REFUND, amount: 300 });
  await Promise.all([
    service.appendConfirmedFinancialEvent(refundA),
    service.appendConfirmedFinancialEvent(refundA),
    service.appendConfirmedFinancialEvent(refundB),
  ]);
  assert.equal(row.financialEvents.length, 3);
  assert.equal(row.financialEvents.filter(({ type }) => type === FINANCIAL_EVENT_TYPES.REFUND).reduce((sum, item) => sum + item.amount, 0), 500);
});

test("currency mismatch and refunds above captured balance are blocked", async () => {
  const { service } = createStore();
  await service.appendConfirmedFinancialEvent(event());
  await assert.rejects(
    () => service.appendConfirmedFinancialEvent(event({ operationKey: "refund-usd", type: FINANCIAL_EVENT_TYPES.REFUND, amount: 100, currency: "USD" })),
    ({ code }) => code === "PAYMENT_CURRENCY_MISMATCH",
  );
  await assert.rejects(
    () => service.appendConfirmedFinancialEvent(event({ operationKey: "refund-too-large", type: FINANCIAL_EVENT_TYPES.REFUND, amount: 1001 })),
    ({ code }) => code === "PAYMENT_REFUND_EXCEEDS_CAPTURED",
  );
});

test("the same operation key cannot be replayed with different financial evidence", async () => {
  const { service } = createStore();
  await service.appendConfirmedFinancialEvent(event());
  await assert.rejects(
    () => service.appendConfirmedFinancialEvent(event({ amount: 999 })),
    ({ code }) => code === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT",
  );
});

test("Mongo append filter enforces currency, operation identity and refundable balance atomically", () => {
  const normalized = normalizeFinancialEvent(event({ operationKey: "refund-1", type: FINANCIAL_EVENT_TYPES.REFUND, amount: 250 }));
  const filter = buildFinancialEventAppendFilter({ transactionId: "id", event: normalized });
  assert.equal(filter._id, "id");
  assert.equal(filter.$expr.$and[0].$eq[1], "SAR");
  assert.ok(filter.$expr.$and.some((condition) => condition.$lte));
  assert.equal(JSON.stringify(filter).includes("financialEvents"), true);
});

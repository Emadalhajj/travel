import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFinancialEvent } from "../../services/payment/payment-financial-event-service.js";
import { calculateCancellationEntitlement } from "../../services/booking/cancellation-entitlement-service.js";

const base = { operationKey: "refund:1", type: "REFUND", amount: 10.01, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" };
const parts = [{ sourceType: "HOTEL", sourceId: "h", amount: 5, currency: "SAR" }, { sourceType: "TRIP", sourceId: "t", amount: 5.01, currency: "SAR" }];

test("refund event retains exact component allocations", () => {
  assert.deepEqual(normalizeFinancialEvent({ ...base, componentAllocations: parts }).componentAllocations, parts);
});

test("FX entitlement uses documented previous components and refuses missing or unsettled evidence", () => {
  const policy = { policyCode: "TEST", version: "1" };
  const booking = { bookingContext: "CUSTOM_PACKAGE", componentPricingSnapshots: [
    { sourceType: "HOTEL", sourceId: "h", serviceType: "HOTEL", finalAllocated: 4, currency: "SAR" },
    { sourceType: "TRIP", sourceId: "t", serviceType: "TRIP", finalAllocated: 2, currency: "USD" },
  ], componentCancellationPolicies: [
    { sourceType: "HOTEL", sourceId: "h", serviceType: "HOTEL", policy },
    { sourceType: "TRIP", sourceId: "t", serviceType: "TRIP", policy },
  ], paymentCurrencyQuote: { paymentCurrency: "SAR", totalMinorUnits: "1000", conversions: [
    { fromCurrency: "SAR", toCurrency: "SAR", sourceTotal: 4, convertedMinorUnits: "400" },
    { fromCurrency: "USD", toCurrency: "SAR", sourceTotal: 2, convertedMinorUnits: "600" },
  ] } };
  const event = { type: "REFUND", amount: 3, currency: "SAR", componentAllocations: [{ sourceType: "HOTEL", sourceId: "h", amount: 1, currency: "SAR" }, { sourceType: "TRIP", sourceId: "t", amount: 2, currency: "SAR" }] };
  const transaction = { currency: "SAR", financialEvents: [{ type: "CAPTURE", amount: 10, currency: "SAR" }, event] };
  const calc = (payment) => calculateCancellationEntitlement({ booking, paymentTransactions: [payment], origin: "COMPANY" });
  const decision = calc(transaction);
  assert.equal(decision.refundNow, 7);
  assert.deepEqual(decision.breakdown.map((item) => item.remainingRefundableAmount), [3, 4]);
  assert.throws(() => calc({ ...transaction, financialEvents: [transaction.financialEvents[0], { ...event, componentAllocations: undefined }] }), ({ code }) => code === "CANCELLATION_SNAPSHOT_INCOMPLETE");
  assert.throws(() => calc({ ...transaction, financialOperation: { type: "REFUND", status: "UNKNOWN" } }), ({ code }) => code === "PAYMENT_OPERATION_IN_PROGRESS");
});

test("refund allocation rejects mismatched totals, currencies and duplicate components", () => {
  for (const componentAllocations of [parts.slice(0, 1), [parts[0], { ...parts[1], currency: "USD" }], [parts[0], { ...parts[1], sourceType: "HOTEL", sourceId: "h" }]]) {
    assert.throws(() => normalizeFinancialEvent({ ...base, componentAllocations }), ({ code }) => code === "CANCELLATION_SNAPSHOT_INCOMPLETE");
  }
});

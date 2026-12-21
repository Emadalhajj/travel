import test from "node:test";
import assert from "node:assert/strict";
import { inspectBookingFinancialReconciliation } from "../../services/reports/report-service.js";
import { REPORT_READ_ROLES } from "../../routes/reports/report-route.js";

const booking = { _id: "b", sourceDraft: "d", paymentStatus: "paid", pricing: { currencyTotals: [{ currency: "USD", total: 100 }, { currency: "SAR", total: 100 }] }, componentPricingSnapshots: [{ sourceType: "HOTEL", sourceId: "h" }, { sourceType: "TRIP", sourceId: "t" }], paymentCurrencyQuote: { paymentCurrency: "SAR", totalMinorUnits: "47500", fingerprint: "frozen" } };
const draft = { paymentCurrencyQuote: { fingerprint: "frozen" }, pricing: booking.pricing };
const capture = { type: "CAPTURE", amount: 475, currency: "SAR", operationKey: "c", evidenceSource: "PROVIDER", providerReference: "p", occurredAt: new Date() };
const tx = { _id: "t1", booking: "b", draftBooking: "d", amount: 475, currency: "SAR", status: "captured", providerCode: "HYPERPAY", providerReference: "p", metadata: { paymentCurrencyQuote: { fingerprint: "frozen" } }, financialEvents: [capture] };

test("FX reconciliation distinguishes captured and pending refunds and unknown settlement", () => {
  const result = inspectBookingFinancialReconciliation({ booking, draft, transactions: [{ ...tx, financialOperation: { type: "REFUND", status: "UNKNOWN", amount: 20, currency: "SAR" } }] });
  assert.equal(result.captured, 475); assert.equal(result.pendingRefund, 20); assert.equal(result.refunded, 0);
  assert.deepEqual(result.serviceCurrencies, ["USD", "SAR"]); assert.equal(result.payments[0].providerSettlement, null);
  assert.ok(result.findings.some((item) => item.code === "REFUND_OUTCOME_UNKNOWN"));
  assert.ok(result.findings.some((item) => item.code === "PROVIDER_SETTLEMENT_EVIDENCE_MISSING"));
});

test("reconciliation detects duplicate captures, excess refunds and missing FX allocations", () => {
  const refund = { type: "REFUND", amount: 500, currency: "SAR", operationKey: "r", evidenceSource: "PROVIDER", providerReference: "r", occurredAt: new Date() };
  const result = inspectBookingFinancialReconciliation({ booking, draft, transactions: [{ ...tx, financialEvents: [capture, refund] }, { ...tx, _id: "t2" }] });
  for (const code of ["REFUND_EXCEEDS_CAPTURE", "REFUND_ALLOCATION_MISSING_OR_INVALID", "MULTIPLE_CONFIRMED_CAPTURES", "CAPTURE_EXCEEDS_QUOTE", "DUPLICATE_PROVIDER_REFERENCE"]) assert.ok(result.findings.some((item) => item.code === code), code);
  assert.equal(result.status, "REVIEW_REQUIRED");
});

test("report access stays limited to administrative roles", () => {
  assert.ok(REPORT_READ_ROLES.includes("admin")); assert.ok(!REPORT_READ_ROLES.includes("customer"));
});

test("a confirmed refund with an unresolved operation is not counted twice", () => {
  const refund = { type: "REFUND", amount: 20, currency: "SAR", operationKey: "r", evidenceSource: "PROVIDER", providerReference: "r", occurredAt: new Date(), componentAllocations: [{ sourceType: "HOTEL", sourceId: "h", amount: 20, currency: "SAR" }] };
  const result = inspectBookingFinancialReconciliation({ booking, draft, transactions: [{ ...tx, financialEvents: [capture, refund], financialOperation: { key: "r", type: "REFUND", status: "UNKNOWN", amount: 20, currency: "SAR" } }] });
  assert.equal(result.refunded, 20); assert.equal(result.pendingRefund, 0);
  assert.ok(result.findings.some((item) => item.code === "CONFIRMED_REFUND_OPERATION_UNFINALIZED"));
});

test("pending and uncertain provider handoffs cannot be reported as matched", () => {
  const base = { ...tx, financialEvents: [], status: "pending", checkoutId: "checkout" };
  const pending = inspectBookingFinancialReconciliation({ booking: { ...booking, paymentStatus: "pending" }, draft, transactions: [base] });
  assert.ok(pending.findings.some((item) => item.code === "PAYMENT_PENDING" && item.category === "PENDING"));
  const unknown = inspectBookingFinancialReconciliation({ booking: { ...booking, paymentStatus: "pending" }, draft, transactions: [{ ...base, checkoutId: null, providerHandoffStartedAt: new Date() }] });
  assert.equal(unknown.status, "REVIEW_REQUIRED");
  assert.ok(unknown.findings.some((item) => item.code === "PAYMENT_OUTCOME_UNKNOWN" && item.category === "UNKNOWN"));
  assert.equal(unknown.payments[0].providerSettlementStatus, "UNKNOWN");
});

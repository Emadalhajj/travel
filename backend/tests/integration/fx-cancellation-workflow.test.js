import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Booking from "../../models/booking/booking-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { requestBookingCancellationService, approveBookingCancellationService } from "../../services/booking/cancellation-approval-service.js";
import { refundPaymentTransactionAdminService } from "../../services/payment/payment-transaction-admin-service.js";
import { createPaymentOperationReconciliationServiceLayer } from "../../services/payment/payment-operation-reconciliation-service.js";
import { getPaymentReconciliationReportService } from "../../services/reports/report-service.js";

test("approved FX partial cancellation stores allocations and closes one booking", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  let calls = 0; let timeout = false;
  const server = createServer((req, res) => { let body = ""; req.on("data", (part) => { body += part; }); req.on("end", () => {
    calls++; const form = new URLSearchParams(body);
    if (timeout) return setTimeout(() => res.end(), Math.max(1000, Number(process.env.HYPERPAY_TIMEOUT_MS) || 15000) + 500);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `refund-${calls}`, paymentType: "RF", amount: form.get("amount"), currency: form.get("currency"), result: { code: "000.000.000" } }));
  }); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previousEnv = process.env.NODE_ENV; const previousFxFlag = process.env.FX_CHECKOUT_ENABLED;
  process.env.NODE_ENV = "test"; process.env.FX_CHECKOUT_ENABLED = "false";
  try {
    await mongoose.connect(repl.getUri(), { dbName: `fx_cancel_workflow_${Date.now()}_${process.pid}` });
    const id = new mongoose.Types.ObjectId(); const user = new mongoose.Types.ObjectId();
    const policy = { policyCode: "TEST", version: "1", serviceType: "HOTEL", anchor: "START", capturedAt: new Date(), anchorAt: new Date("2040-01-01"), windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 50 }] };
    await Booking.collection.insertOne({ _id: id, user, isDeleted: false, __v: 0, bookingContext: "CUSTOM_PACKAGE", bookingStatus: "confirmed", paymentStatus: "paid", paidAmount: 475,
      componentPricingSnapshots: ["SAR", "USD"].map((currency, i) => ({ sourceType: i ? "TRIP" : "HOTEL", sourceId: i ? "t" : "h", serviceType: i ? "TRIP" : "HOTEL", grossAllocated: 100, adminDiscountAllocated: 0, couponDiscountAllocated: 0, netAllocated: 100, taxAllocated: 0, finalAllocated: 100, currency })),
      componentCancellationPolicies: [{ sourceType: "HOTEL", sourceId: "h", serviceType: "HOTEL", policy }, { sourceType: "TRIP", sourceId: "t", serviceType: "TRIP", policy }],
      paymentCurrencyQuote: { paymentCurrency: "SAR", totalMinorUnits: "47500", conversions: [{ fromCurrency: "SAR", toCurrency: "SAR", sourceTotal: 100, convertedMinorUnits: "10000" }, { fromCurrency: "USD", toCurrency: "SAR", sourceTotal: 100, convertedMinorUnits: "37500" }] } });
    const initialBooking = await Booking.collection.findOne({ _id: id });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR"], isActive: true });
    const tx = await PaymentTransaction.create({ booking: id, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-workflow", amount: 475, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: 475, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await PaymentTransaction.create({ booking: id, methodCode: "CARD", amount: 475, currency: "SAR", status: "failed" });
    await requestBookingCancellationService({ bookingId: id, userId: user, reason: "test", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    const result = await approveBookingCancellationService({ bookingId: id, userId: user, approvedRefundAmount: 100, overrideReason: "approved reduction" });
    assert.equal(result.booking.bookingStatus, "cancelled");
    const saved = await PaymentTransaction.findById(tx._id).select("+financialEvents +financialOperation +refundOperationHistory");
    const refund = saved.financialEvents.find((event) => event.type === "REFUND");
    assert.deepEqual(refund.componentAllocations.map((item) => item.amount), [21.05, 78.95]);
    assert.equal(refund.amount, 100); assert.equal(refund.currency, "SAR"); assert.equal(calls, 1);
    assert.deepEqual(saved.refundOperationHistory.map((row) => row.status), ["CLAIMED", "SUCCEEDED"]);
    assert.equal(saved.refundOperationHistory[1].componentAllocations[1].amount, 78.95);
    assert.equal((await Booking.findById(id)).bookingStatus, "cancelled");
    const reports = await Promise.all([getPaymentReconciliationReportService({ bookingId: id }), getPaymentReconciliationReportService({ bookingId: id })]);
    assert.equal(reports[0].captured, 475); assert.equal(reports[0].refunded, 100);
    assert.equal(reports[0].status, "REVIEW_REQUIRED");
    assert.ok(reports[0].findings.some((row) => row.code === "PROVIDER_SETTLEMENT_EVIDENCE_MISSING"));
    assert.deepEqual(reports[0], reports[1]);
    const timeoutId = new mongoose.Types.ObjectId();
    await Booking.collection.insertOne({ ...initialBooking, _id: timeoutId, bookingNumber: `TIMEOUT-${timeoutId}` });
    const timeoutTx = await PaymentTransaction.create({ booking: timeoutId, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-timeout", amount: 475, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture-timeout", type: "CAPTURE", amount: 475, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await requestBookingCancellationService({ bookingId: timeoutId, userId: user, reason: "test timeout", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    await approveBookingCancellationService({ bookingId: timeoutId, userId: user, approvedRefundAmount: 100, overrideReason: "test", dependencies: { createAudit: async () => {}, settle: async () => ({}) } });
    timeout = true;
    const timeoutInput = { transactionId: timeoutTx._id, amount: 100, operationKey: `cancellation:${timeoutId}:refund:${timeoutTx._id}` };
    await assert.rejects(() => refundPaymentTransactionAdminService(timeoutInput), ({ code }) => code === "PROVIDER_TIMEOUT");
    const unresolved = await PaymentTransaction.findById(timeoutTx._id).select("+financialEvents +financialOperation +refundOperationHistory");
    assert.equal(unresolved.financialOperation.status, "UNKNOWN");
    assert.equal(unresolved.financialOperation.componentAllocations.reduce((sum, row) => sum + row.amount, 0), 100);
    assert.equal(unresolved.financialEvents.filter((row) => row.type === "REFUND").length, 0);
    const unknownReport = await getPaymentReconciliationReportService({ bookingId: timeoutId });
    assert.equal(unknownReport.pendingRefund, 100); assert.equal(unknownReport.refunded, 0);
    assert.ok(unknownReport.findings.some((row) => row.code === "REFUND_OUTCOME_UNKNOWN"));
    assert.deepEqual(unresolved.refundOperationHistory.map((row) => row.status), ["CLAIMED", "UNKNOWN"]);
    await assert.rejects(() => refundPaymentTransactionAdminService(timeoutInput), ({ code }) => code === "PAYMENT_OPERATION_IN_PROGRESS");
    assert.equal((await Booking.findById(timeoutId)).bookingStatus, "confirmed");
    assert.equal(calls, 2);
    let outcome = "PENDING";
    const reconciliation = createPaymentOperationReconciliationServiceLayer({
      findStale: async () => PaymentTransaction.find({ _id: timeoutTx._id }).select("+financialOperation +financialEvents"),
      verifyOperation: async () => ({ operationStatus: outcome, operationReference: "refund-timeout", amount: 100, currency: "SAR", timestamp: new Date() }),
    });
    assert.equal((await reconciliation.reconcileProviderOperationsService()).pending, 1);
    outcome = "FAILED";
    assert.equal((await reconciliation.reconcileProviderOperationsService()).failed, 1);
    timeout = false;
    assert.equal((await approveBookingCancellationService({ bookingId: timeoutId, userId: user })).booking.bookingStatus, "cancelled");
    const retried = await PaymentTransaction.findById(timeoutTx._id).select("+refundOperationHistory +financialEvents");
    for (const status of ["UNKNOWN", "PROVIDER_PENDING", "FAILED", "SUCCEEDED"]) {
      const entry = retried.refundOperationHistory.find((row) => row.status === status);
      assert.ok(entry); assert.equal(entry.amount, 100); assert.equal(entry.currency, "SAR");
      assert.equal(entry.componentAllocations.reduce((sum, item) => sum + item.amount, 0), 100);
    }
    assert.equal(retried.refundOperationHistory.find((row) => row.status === "FAILED").providerOperationReference, "refund-timeout");
    assert.equal(retried.financialEvents.filter((row) => row.type === "REFUND").length, 1);
    assert.equal(calls, 3);
    const fullId = new mongoose.Types.ObjectId();
    const fullPolicies = initialBooking.componentCancellationPolicies.map((item) => ({ ...item, policy: { ...item.policy, windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 100 }] } }));
    await Booking.collection.insertOne({ ...initialBooking, _id: fullId, bookingNumber: `FULL-${fullId}`, componentCancellationPolicies: fullPolicies });
    const fullTx = await PaymentTransaction.create({ booking: fullId, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-full", amount: 475, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture-full", type: "CAPTURE", amount: 475, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await requestBookingCancellationService({ bookingId: fullId, userId: user, reason: "full refund", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    assert.equal((await approveBookingCancellationService({ bookingId: fullId, userId: user })).booking.bookingStatus, "cancelled");
    const fullSaved = await PaymentTransaction.findById(fullTx._id).select("+financialEvents");
    const fullRefund = fullSaved.financialEvents.find((row) => row.type === "REFUND");
    assert.equal(fullSaved.status, "refunded"); assert.equal(fullRefund.amount, 475);
    assert.deepEqual(fullRefund.componentAllocations.map((row) => row.amount), [100, 375]);
    assert.equal(calls, 4);
    const sarId = new mongoose.Types.ObjectId();
    await Booking.collection.insertOne({ ...initialBooking, _id: sarId, bookingNumber: `SAR-${sarId}`, paymentCurrencyQuote: null,
      componentPricingSnapshots: [initialBooking.componentPricingSnapshots[0]], componentCancellationPolicies: [initialBooking.componentCancellationPolicies[0]], paidAmount: 100, pricing: { total: 100, currency: "SAR" } });
    const sarTx = await PaymentTransaction.create({ booking: sarId, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-sar", amount: 100, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture-sar", type: "CAPTURE", amount: 100, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await requestBookingCancellationService({ bookingId: sarId, userId: user, reason: "SAR regression", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    assert.equal((await approveBookingCancellationService({ bookingId: sarId, userId: user })).booking.bookingStatus, "cancelled");
    const sarSaved = await PaymentTransaction.findById(sarTx._id).select("+financialEvents");
    assert.equal(sarSaved.financialEvents.find((row) => row.type === "REFUND").amount, 50);
    const sarReport = await getPaymentReconciliationReportService({ bookingId: sarId });
    assert.equal(sarReport.paymentCurrency, "SAR"); assert.equal(sarReport.refunded, 50);
    assert.equal(calls, 5);
    const multiId = new mongoose.Types.ObjectId();
    await Booking.collection.insertOne({ ...initialBooking, _id: multiId, bookingNumber: `MULTI-${multiId}` });
    for (const index of [1, 2]) await PaymentTransaction.create({ booking: multiId, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: `paid-multi-${index}`, amount: 237.5, currency: "SAR", status: "captured", financialEvents: [{ operationKey: `capture-multi-${index}`, type: "CAPTURE", amount: 237.5, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await requestBookingCancellationService({ bookingId: multiId, userId: user, reason: "multiple captures", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    await assert.rejects(() => approveBookingCancellationService({ bookingId: multiId, userId: user }), ({ code }) => code === "CANCELLATION_MULTIPLE_CAPTURE_REVIEW_REQUIRED");
    assert.equal((await Booking.findById(multiId)).bookingStatus, "confirmed");
    const multiReport = await getPaymentReconciliationReportService({ bookingId: multiId });
    assert.ok(multiReport.findings.some((row) => row.code === "MULTIPLE_CONFIRMED_CAPTURES"));
    assert.equal(calls, 5);
  } finally { if (previousEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousEnv; if (previousFxFlag === undefined) delete process.env.FX_CHECKOUT_ENABLED; else process.env.FX_CHECKOUT_ENABLED = previousFxFlag; await mongoose.disconnect(); await repl.stop(); await new Promise((resolve) => server.close(resolve)); }
});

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
import { executeCancellationSettlementService } from "../../services/booking/cancellation-settlement-service.js";
import { getPaymentReconciliationReportService } from "../../services/reports/report-service.js";

test("frozen FX allocation and provider-confirmed refunds survive retries and concurrency", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  let calls = 0; let disconnect = false;
  const server = createServer((req, res) => { let body = ""; req.on("data", (chunk) => { body += chunk; }); req.on("end", () => {
    calls += 1;
    if (disconnect) return req.socket.destroy();
    const form = new URLSearchParams(body);
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `refund-${calls}`, paymentType: "RF", amount: form.get("amount"), currency: form.get("currency"), result: { code: "000.000.000" } }));
  }); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const oldNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  try {
    await mongoose.connect(repl.getUri(), { dbName: `test_fx_refund_${Date.now()}_${process.pid}` });
    const id = new mongoose.Types.ObjectId(); const user = new mongoose.Types.ObjectId();
    const policy = { policyCode: "TEST", version: "1", serviceType: "HOTEL", anchor: "START", capturedAt: new Date(), anchorAt: new Date("2040-01-01"), windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 50 }] };
    await Booking.collection.insertOne({ _id: id, user, isDeleted: false, __v: 0, bookingStatus: "confirmed", bookingContext: "CUSTOM_PACKAGE",
      componentPricingSnapshots: ["SAR", "USD"].map((currency, i) => ({ sourceType: i ? "TRIP" : "HOTEL", sourceId: i ? "t" : "h", serviceType: i ? "TRIP" : "HOTEL", grossAllocated: 100, adminDiscountAllocated: 0, couponDiscountAllocated: 0, netAllocated: 100, taxAllocated: 0, finalAllocated: 100, currency })),
      componentCancellationPolicies: [{ sourceType: "HOTEL", sourceId: "h", serviceType: "HOTEL", policy }, { sourceType: "TRIP", sourceId: "t", serviceType: "TRIP", policy }],
      paymentCurrencyQuote: { paymentCurrency: "SAR", totalMinorUnits: "47500", conversions: [{ fromCurrency: "SAR", toCurrency: "SAR", sourceTotal: 100, convertedMinorUnits: "10000" }, { fromCurrency: "USD", toCurrency: "SAR", sourceTotal: 100, convertedMinorUnits: "37500", rate: "3.75" }] } });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR"], isActive: true });
    const tx = await PaymentTransaction.create({ booking: id, methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-test", amount: 475, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: 475, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    await requestBookingCancellationService({ bookingId: id, userId: user, reason: "test", dependencies: { createAudit: async () => {}, notifyAdmins: async () => {} } });
    await approveBookingCancellationService({ bookingId: id, userId: user, approvedRefundAmount: 150, overrideReason: "test", dependencies: { createAudit: async () => {}, settle: async () => ({}) } });
    const persisted = await Booking.findById(id); const decision = persisted.cancellationDecision;
    assert.equal(decision.refundNow, 237.5); assert.equal(decision.currency, "SAR");
    assert.deepEqual(decision.breakdown.map((row) => row.refundableAmount), [50, 187.5]);
    assert.equal(persisted.cancellationDecision.breakdown[1].originalCurrency, "USD");
    const key = `cancellation:${id}:refund:${tx._id}`;
    const input = { transactionId: tx._id, amount: 100, operationKey: `${key}:one` };
    const results = await Promise.allSettled([refundPaymentTransactionAdminService(input), refundPaymentTransactionAdminService(input)]);
    assert.ok(results.some((row) => row.status === "fulfilled"), results.map((row) => row.reason?.stack).join("\n"));
    await refundPaymentTransactionAdminService(input);
    assert.equal(calls, 1);
    const [, concurrentReport] = await Promise.all([
      refundPaymentTransactionAdminService({ ...input, amount: 50, operationKey: `${key}:two` }),
      getPaymentReconciliationReportService({ bookingId: id }),
    ]);
    assert.ok([100, 150].includes(concurrentReport.refunded));
    assert.equal(concurrentReport.refunded, concurrentReport.payments.find((row) => row.transactionId === String(tx._id)).refunded);
    assert.equal(calls, 2);
    let stored = await PaymentTransaction.findById(tx._id).select("+financialEvents +financialOperation +refundOperationHistory");
    assert.equal(stored.financialEvents.filter((row) => row.type === "REFUND").reduce((sum, row) => sum + row.amount, 0), 150);
    assert.ok(stored.refundOperationHistory.some((row) => row.key === `${key}:one` && row.status === "SUCCEEDED"));
    assert.ok(stored.refundOperationHistory.some((row) => row.key === `${key}:two` && row.status === "SUCCEEDED"));
    const report = await getPaymentReconciliationReportService({ bookingId: id });
    assert.equal(report.refunded, 150);
    assert.equal(report.payments.find((row) => row.transactionId === String(tx._id)).refundAllocations.length, 2);
    assert.ok(!report.findings.some((row) => row.code === "REFUND_ALLOCATION_MISSING_OR_INVALID"));
    const afterPartial = await Booking.findById(id);
    assert.equal(afterPartial.paidAmount, 325);
    assert.equal(afterPartial.remainingAmount, 150);
    await assert.rejects(() => refundPaymentTransactionAdminService({ ...input, amount: 1, operationKey: `${key}:excess` }), ({ code }) => code === "CANCELLATION_OVERRIDE_INVALID");
    assert.ok(stored.financialEvents.filter((row) => row.type === "REFUND").every((row) => row.componentAllocations.length));
    assert.equal((await executeCancellationSettlementService({ bookingId: id, userId: user })).booking.bookingStatus, "cancelled");
    const unknownTx = await PaymentTransaction.create({ draftBooking: new mongoose.Types.ObjectId(), methodCode: "CARD", paymentProvider: provider._id, providerCode: "HYPERPAY", providerReference: "paid-unknown", amount: 25, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture-unknown", type: "CAPTURE", amount: 25, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    disconnect = true;
    await assert.rejects(() => refundPaymentTransactionAdminService({ ...input, transactionId: unknownTx._id, amount: 25, operationKey: "refund-unknown" }));
    stored = await PaymentTransaction.findById(unknownTx._id).select("+financialEvents +financialOperation");
    assert.equal(stored.financialOperation.status, "UNKNOWN");
    assert.equal(stored.financialEvents.filter((row) => row.type === "REFUND").length, 0);
    await assert.rejects(() => refundPaymentTransactionAdminService({ ...input, transactionId: unknownTx._id, amount: 25, operationKey: "refund-retry" }));
    assert.equal(calls, 3);
  } finally { process.env.NODE_ENV = oldNodeEnv; await mongoose.disconnect(); await repl.stop(); await new Promise((resolve) => server.close(resolve)); }
});

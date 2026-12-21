import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { completeProviderPaymentService } from "../../services/payment/complete-provider-payment-service.js";

test("verified provider callback records a partial grouped payment without creating a booking", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  let resultCode = "999.999.999";
  const server = createServer((request, response) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "provider-reference", result: { code: resultCode }, amount: "100.00", currency: "SAR", paymentType: "DB", merchantTransactionId: "grouped-reference" })));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const oldEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_group_callback_${Date.now()}_${process.pid}` });
    const user = new mongoose.Types.ObjectId();
    const draft = await DraftBooking.create({ user, status: "draft", pricing: { currency: null, total: null, currencyTotals: ["SAR", "USD", "EGP"].map((currency) => ({ currency, subtotal: 100, taxableAmount: 100, taxAmount: 0, total: 100 })) } });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"] });
    const transaction = await PaymentTransaction.create({ draftBooking: draft._id, user, paymentGroupKey: "group-test", paymentProvider: provider._id, providerCode: "HYPERPAY", methodCode: "CARD", amount: 100, currency: "SAR", status: "processing", checkoutId: "checkout-test", paymentReference: "grouped-reference" });
    const unknown = await completeProviderPaymentService({ transactionId: transaction._id });
    assert.equal(unknown.verificationStatus, "PENDING");
    assert.equal((await PaymentTransaction.findById(transaction._id).select("+financialEvents")).financialEvents.length, 0);
    resultCode = "000.000.000";
    const result = await completeProviderPaymentService({ transactionId: transaction._id });
    assert.equal(result.verificationStatus, "PROCESSING");
    assert.equal(result.group.fullyPaid, false);
    assert.equal(result.group.payments[0].status, "PAID");
    assert.equal(result.group.holdValid, false);
    assert.equal((await PaymentTransaction.findById(transaction._id).select("+financialEvents")).financialEvents.length, 1);
    await completeProviderPaymentService({ transactionId: transaction._id });
    assert.equal((await PaymentTransaction.findById(transaction._id).select("+financialEvents")).financialEvents.length, 1);
    assert.equal((await DraftBooking.findById(draft._id)).finalBooking, null);
  } finally {
    if (oldEnvironment === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnvironment;
    await mongoose.disconnect();
    await replica.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});

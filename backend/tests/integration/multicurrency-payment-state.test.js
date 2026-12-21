import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import { createPaymentTransactionService } from "../../services/payment/paymentTransaction-service.js";
import { appendConfirmedFinancialEvent, summarizeCurrencyPayments } from "../../services/payment/payment-financial-event-service.js";
import { convertDraftToBooking } from "../../services/draft-bookings/draft-booking-service.js";

test("replica set tracks separate currency attempts without reusing a mismatched transaction", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_currency_payment_${Date.now()}_${process.pid}` });
    await PaymentTransaction.init();
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const draftBooking = new mongoose.Types.ObjectId();
    const user = new mongoose.Types.ObjectId();
    await DraftBooking.create({ _id: draftBooking, user, status: "draft", pricing: {
      total: null, currency: null, currencyTotals: ["SAR", "USD", "EGP"].map((currency, index) => ({ currency, subtotal: (index + 1) * 100, taxableAmount: (index + 1) * 100, taxAmount: 0, total: (index + 1) * 100 })) } });
    const create = (currency, amount, key) => createPaymentTransactionService({ draftBooking, user, paymentMethodCode: "CASH", currency, amount, idempotencyKey: key });
    const sar = await create("SAR", 100, "currency-sar");
    assert.equal(String((await create("SAR", 100, "currency-sar"))._id), String(sar._id));
    await assert.rejects(() => create("USD", 100, "currency-sar"), ({ code }) => code === "PAYMENT_AMOUNT_MISMATCH");
    const usd = await create("USD", 200, "currency-usd");
    const egp = await create("EGP", 300, "currency-egp");
    const capture = (transaction) => appendConfirmedFinancialEvent({ transactionId: transaction._id, operationKey: `test-${transaction._id}`, type: "CAPTURE", amount: transaction.amount, currency: transaction.currency, occurredAt: new Date(), evidenceSource: "PROVIDER" });
    await capture(sar);
    await PaymentTransaction.updateOne({ _id: sar._id }, { $set: { status: "captured" } });
    await PaymentTransaction.updateOne({ _id: usd._id }, { $set: { status: "failed" }, $unset: { idempotencyKey: 1 } });
    await PaymentTransaction.updateOne({ _id: egp._id }, { $set: { status: "authorized" } });
    const totals = [{ currency: "SAR", total: 100 }, { currency: "USD", total: 200 }, { currency: "EGP", total: 300 }];
    let state = summarizeCurrencyPayments({ currencyTotals: totals, transactions: await PaymentTransaction.find({ draftBooking }).select("+financialEvents").lean() });
    assert.deepEqual(state.payments.map(({ status }) => status), ["PAID", "FAILED", "AUTHORIZED"]);
    assert.equal(state.fullyPaid, false);
    await assert.rejects(() => convertDraftToBooking({ draftId: draftBooking, userId: user }), ({ code }) => code === "PRICING_CURRENCY_MISMATCH");
    const retry = await create("USD", 200, "currency-usd");
    assert.notEqual(String(retry._id), String(usd._id));
    await capture(retry);
    await capture(egp);
    await PaymentTransaction.updateOne({ _id: retry._id }, { $set: { status: "captured" } });
    await PaymentTransaction.updateOne({ _id: egp._id }, { $set: { status: "captured" } });
    state = summarizeCurrencyPayments({ currencyTotals: totals, transactions: await PaymentTransaction.find({ draftBooking }).select("+financialEvents").lean() });
    assert.deepEqual(state.payments.map(({ status }) => status), ["PAID", "PAID", "PAID"]);
    assert.equal(state.fullyPaid, true);
    await assert.rejects(() => convertDraftToBooking({ draftId: draftBooking, userId: user }), ({ code }) => code === "PRICING_CURRENCY_MISMATCH");
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

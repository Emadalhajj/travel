import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import express from "express";
import jwt from "jsonwebtoken";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import User from "../../models/user-model.js";
import configurationRoutes from "../../routes/payment/payment-configuration-routes.js";
import { getPaymentCurrencySettingsService, updatePaymentCurrencySettingsService } from "../../services/payment/payment-configuration-service.js";
import { getAvailablePaymentCurrenciesService } from "../../services/payment/public-payment-configuration-service.js";

test("isolated payment currency settings enforce a default and strict provider support", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_payment_currencies_${Date.now()}_${process.pid}` });
    assert.deepEqual((await getPaymentCurrencySettingsService()).enabledCurrencies, ["SAR"]);
    const oldSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "isolated-payment-currency-test-secret";
    const app = express(); app.use(express.json()); app.use("/payments/configurations", configurationRoutes);
    const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
    try {
      const regular = await User.create({ email: `currency-user-${Date.now()}@example.test`, password: "test-password", role: "user" });
      const admin = await User.create({ email: `currency-admin-${Date.now()}@example.test`, password: "test-password", role: "admin" });
      const endpoint = `http://127.0.0.1:${server.address().port}/payments/configurations/currency-settings`;
      assert.equal((await fetch(endpoint)).status, 401);
      const headers = (account) => ({ authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, process.env.JWT_SECRET)}`, "content-type": "application/json" });
      assert.equal((await fetch(endpoint, { method: "PUT", headers: headers(regular), body: JSON.stringify({ enabledCurrencies: ["SAR"], defaultCurrency: "SAR" }) })).status, 403);
      assert.equal((await fetch(endpoint, { method: "GET", headers: headers(admin) })).status, 200);
      assert.equal((await fetch(endpoint, { method: "PUT", headers: headers(admin), body: JSON.stringify({ enabledCurrencies: ["SAR"], defaultCurrency: "SAR" }) })).status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    }
    await assert.rejects(() => updatePaymentCurrencySettingsService({ enabledCurrencies: ["USD"], defaultCurrency: "SAR" }), ({ code }) => code === "PAYMENT_CURRENCY_SETTINGS_INVALID");
    await updatePaymentCurrencySettingsService({ enabledCurrencies: ["SAR", "USD"], defaultCurrency: "SAR" });
    const user = new mongoose.Types.ObjectId();
    const draft = await DraftBooking.create({ user, status: "draft", bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", pricing: { currency: "SAR", total: 100 } });
    await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: "https://example.test", credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], isActive: true });
    await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: provider._id, supportedCurrencies: ["SAR"], isActive: true });
    assert.deepEqual((await getAvailablePaymentCurrenciesService({ draftId: draft._id, userId: user })).currencies, []);
    await PaymentProvider.updateOne({ _id: provider._id }, { $set: { supportedCurrencies: ["SAR"] } });
    assert.deepEqual((await getAvailablePaymentCurrenciesService({ draftId: draft._id, userId: user })).currencies, ["SAR"]);
    await assert.rejects(() => getAvailablePaymentCurrenciesService({ draftId: draft._id, userId: new mongoose.Types.ObjectId() }), ({ code }) => code === "DRAFT_BOOKING_UNAVAILABLE");
    await DraftBooking.updateOne({ _id: draft._id }, { $set: { "pricing.currencyTotals": [{ currency: "SAR", subtotal: 100, taxableAmount: 100, taxAmount: 0, total: 100 }, { currency: "USD", subtotal: 50, taxableAmount: 50, taxAmount: 0, total: 50 }] } });
    assert.deepEqual((await getAvailablePaymentCurrenciesService({ draftId: draft._id, userId: user })).currencies, []);
  } finally { await mongoose.disconnect(); await replica.stop(); }
});

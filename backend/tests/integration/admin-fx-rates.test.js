import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import express from "express";
import jwt from "jsonwebtoken";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import AuditLog from "../../models/audit/audit-log-model.js";
import User from "../../models/user-model.js";
import configurationRoutes from "../../routes/payment/payment-configuration-routes.js";
import { assertV1SellingCurrency } from "../../services/payment/initialize-public-payment-service.js";
import { getPaymentCurrencySettingsService, updatePaymentCurrencySettingsService, listPaymentExchangeRatesService, savePaymentExchangeRateService } from "../../services/payment/payment-configuration-service.js";

test("manual FX: exact direction, validation, atomic overlap prevention and audit", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_manual_fx_${Date.now()}_${process.pid}` });
    await updatePaymentCurrencySettingsService({ enabledCurrencies: ["SAR", "USD", "EGP"], defaultCurrency: "SAR" });
    const now = Date.now();
    const entry = { fromCurrency: "USD", toCurrency: "SAR", rate: "3.750000", sourceReference: "Treasury approval 1", validFrom: new Date(now - 1000).toISOString(), validUntil: new Date(now + 86400000).toISOString() };
    for (const change of [{ rate: "0" }, { rate: "NaN" }, { rate: "-3" }, { toCurrency: "USD" }, { toCurrency: "EUR" }, { sourceReference: "" }, { validUntil: new Date(now - 2000).toISOString() }, { validUntil: entry.validFrom }]) {
      await assert.rejects(() => savePaymentExchangeRateService({ input: { ...entry, ...change } }));
    }
    const results = await Promise.allSettled([savePaymentExchangeRateService({ input: entry }), savePaymentExchangeRateService({ input: entry })]);
    assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(results.filter((item) => item.status === "rejected").length, 1);
    let rates = await listPaymentExchangeRatesService();
    assert.equal(rates.length, 1); assert.equal(rates[0].rate, "3.750000");
    assert.equal(rates.some((item) => item.fromCurrency === "SAR" && item.toCurrency === "USD"), false);
    await assert.rejects(() => updatePaymentCurrencySettingsService({ enabledCurrencies: ["SAR", "EGP"], defaultCurrency: "SAR" }), ({ code }) => code === "PRICING_CURRENCY_MISMATCH");
    const id = rates[0].id;
    await savePaymentExchangeRateService({ rateId: id, input: { isActive: false } });
    await savePaymentExchangeRateService({ input: { ...entry, rate: "3.76" } });
    await assert.rejects(() => savePaymentExchangeRateService({ rateId: id, input: { isActive: true } }), ({ code }) => code === "PRICING_PERIOD_OVERLAP");
    rates = await listPaymentExchangeRatesService();
    assert.equal(rates.length, 2);
    assert.equal(await AuditLog.countDocuments({ "metadata.scope": "PAYMENT_EXCHANGE_RATE" }), 3);
    const createAudit = AuditLog.create;
    t.mock.method(AuditLog, "create", async () => { throw new Error("test-audit-failure"); });
    await assert.rejects(() => savePaymentExchangeRateService({ input: { ...entry, fromCurrency: "EGP" } }), /test-audit-failure/);
    t.mock.restoreAll();
    assert.equal(AuditLog.create, createAudit);
    assert.equal((await listPaymentExchangeRatesService()).length, 2);
    const oldSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "isolated-fx-admin-test-secret";
    const app = express(); app.use(express.json()); app.use("/payments/configurations", configurationRoutes);
    const server = await new Promise((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
    try {
      const regular = await User.create({ email: `fx-user-${Date.now()}@example.test`, password: "test-password", role: "user" });
      const admin = await User.create({ email: `fx-admin-${Date.now()}@example.test`, password: "test-password", role: "admin" });
      const endpoint = `http://127.0.0.1:${server.address().port}/payments/configurations/exchange-rates`;
      assert.equal((await fetch(endpoint)).status, 401);
      const headers = (account) => ({ authorization: `Bearer ${jwt.sign({ userId: String(account._id) }, process.env.JWT_SECRET)}`, "content-type": "application/json" });
      assert.equal((await fetch(endpoint, { method: "POST", headers: headers(regular), body: JSON.stringify(entry) })).status, 403);
      assert.equal((await fetch(endpoint, { headers: headers(admin) })).status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    }
    assert.equal((await getPaymentCurrencySettingsService()).defaultCurrency, "SAR");
    assert.equal(assertV1SellingCurrency("SAR"), "SAR");
    assert.throws(() => assertV1SellingCurrency("USD"), ({ code }) => code === "SELLING_CURRENCY_NOT_AVAILABLE");
  } finally { await mongoose.disconnect(); await replica.stop(); }
});

import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import { assertProviderCurrencySupported } from "../../services/payment/payment-checkout-service.js";
import { createPaymentProviderSchema } from "../../services/validators/payment/payment-provider-validation.js";

test("replica set preserves provider currencies and rejects unsupported checkout currency", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_provider_currency_${Date.now()}_${process.pid}` });
    const payload = { code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: "https://example.test", credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR", "USD"] };
    assert.equal(createPaymentProviderSchema.validate(payload).error, undefined);
    const provider = await PaymentProvider.create(payload);
    const stored = await PaymentProvider.findById(provider._id).lean();
    assert.deepEqual(stored.supportedCurrencies, ["SAR", "USD"]);
    assert.doesNotThrow(() => assertProviderCurrencySupported({ provider: stored, currency: "USD", requireExplicit: true }));
    assert.throws(() => assertProviderCurrencySupported({ provider: stored, currency: "EGP", requireExplicit: true }), ({ code }) => code === "PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED");
    assert.doesNotThrow(() => assertProviderCurrencySupported({ provider: {}, currency: "SAR" }));
    assert.throws(() => assertProviderCurrencySupported({ provider: {}, currency: "SAR", requireExplicit: true }), ({ code }) => code === "PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED");
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

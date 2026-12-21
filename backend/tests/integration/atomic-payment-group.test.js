import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import { updateDraftCartService, acceptDraftPriceChangeService } from "../../services/draft-bookings/draft-booking-service.js";
import { createDraftPaymentGroupService } from "../../services/payment/initialize-public-payment-service.js";

test("replica set atomically creates a version-fenced group and reuses it once", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_atomic_group_${Date.now()}_${process.pid}` });
    await PaymentTransaction.init();
    const user = new mongoose.Types.ObjectId();
    const products = await ExtraService.create(["SAR", "USD", "EGP"].map((currency, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Extra ${index}`, isActive: true, isAlwaysAvailable: true, pricing: { basePrice: (index + 1) * 100, currency } })));
    const initial = await DraftBooking.create({ user, status: "draft" });
    const cart = await updateDraftCartService({ draftId: initial._id, userId: user, expectedVersion: initial.__v, travelersCount: 1, items: products.map(({ _id }) => ({ type: "EXTRA_SERVICE", productId: _id })) });
    const accepted = await acceptDraftPriceChangeService({ draftId: initial._id, userId: user, accepted: true, pricingFingerprint: cart.priceChangeConsent.pricingFingerprint });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const config = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR", "USD", "EGP"], isActive: true });
    const input = { draftId: initial._id, userId: user, expectedVersion: accepted.__v, idempotencyKey: "attempt1", configurations: ["SAR", "USD", "EGP"].map((currency) => ({ currency, configurationId: config._id, paymentMethodCode: "CASH" })) };
    const first = await createDraftPaymentGroupService(input);
    assert.equal(first.reused, false);
    assert.deepEqual(first.transactions.map(({ currency }) => currency), ["SAR", "USD", "EGP"]);
    assert.ok(first.transactions.every(({ paymentGroupKey }) => paymentGroupKey === first.paymentGroup.key));
    assert.equal((await createDraftPaymentGroupService(input)).reused, true);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 3);
    await ExtraService.updateOne({ _id: products[0]._id }, { $set: { "pricing.basePrice": 150 } });
    await assert.rejects(() => createDraftPaymentGroupService(input), ({ code }) => code === "PRICE_CHANGED");
    await ExtraService.updateOne({ _id: products[0]._id }, { $set: { "pricing.basePrice": 100 } });
    await DraftBooking.updateOne({ _id: initial._id }, { $inc: { __v: 1 } });
    await assert.rejects(() => createDraftPaymentGroupService(input), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 3);
    await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: "https://example.test", credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR", "USD"], isActive: true });
    const providerConfig = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: provider._id, supportedCurrencies: ["SAR", "USD", "EGP"], isActive: true });
    const second = await DraftBooking.create({ user, status: "draft" });
    const secondCart = await updateDraftCartService({ draftId: second._id, userId: user, expectedVersion: second.__v, travelersCount: 1, items: products.map(({ _id }) => ({ type: "EXTRA_SERVICE", productId: _id })) });
    const secondAccepted = await acceptDraftPriceChangeService({ draftId: second._id, userId: user, accepted: true, pricingFingerprint: secondCart.priceChangeConsent.pricingFingerprint });
    const providerInput = { draftId: second._id, userId: user, expectedVersion: secondAccepted.__v, idempotencyKey: "provider", configurations: ["SAR", "USD", "EGP"].map((currency) => ({ currency, configurationId: providerConfig._id, paymentMethodCode: "CARD" })) };
    await assert.rejects(() => createDraftPaymentGroupService(providerInput), ({ code }) => code === "PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED");
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: second._id }), 0);
    assert.equal((await DraftBooking.findById(second._id)).paymentGroup, null);
    await PaymentProvider.updateOne({ _id: provider._id }, { $addToSet: { supportedCurrencies: "EGP" } });
    const providerGroup = await createDraftPaymentGroupService(providerInput);
    assert.ok(providerGroup.transactions.every((item) => String(item.paymentProvider) === String(provider._id) && item.providerCode === "HYPERPAY"));
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

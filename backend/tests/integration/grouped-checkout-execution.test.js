import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { updateDraftCartService, acceptDraftPriceChangeService, acceptDraftTermsService } from "../../services/draft-bookings/draft-booking-service.js";
import { buildPublicPolicyContract, getApplicablePolicyVersions } from "../../services/policies/cancellation-policy-service.js";
import { createGroupedProviderCheckoutsService } from "../../services/payment/initialize-public-payment-service.js";
import { completeProviderPaymentService } from "../../services/payment/complete-provider-payment-service.js";

test("provider test server creates and reuses grouped checkout sessions", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  let requests = 0;
  const sessions = new Map();
  const server = createServer((request, response) => {
    let body = ""; request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      if (request.method === "POST") {
        requests++; const id = `checkout-${requests}`; const data = new URLSearchParams(body);
        sessions.set(id, { currency: data.get("currency"), amount: data.get("amount"), merchant: data.get("merchantTransactionId") });
        return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, result: { code: "000.200.100" } }));
      }
      const id = request.url.match(/checkouts\/([^/]+)\/payment/)?.[1];
      const entry = sessions.get(id);
      return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `payment-${id}`, result: { code: entry.currency === "USD" && id !== "checkout-4" ? "800.100.100" : "000.000.000" }, currency: entry.currency, amount: entry.amount, merchantTransactionId: entry.merchant, paymentType: "DB" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_group_checkout_${Date.now()}_${process.pid}` });
    await PaymentTransaction.init();
    const user = new mongoose.Types.ObjectId();
    const products = await ExtraService.create(["SAR", "USD", "EGP"].map((currency, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Extra ${index}`, isActive: true, isAlwaysAvailable: true, pricing: { basePrice: 100 * (index + 1), currency } })));
    const draft = await DraftBooking.create({ user, status: "draft", customer: { name: "Test", email: "test@example.test", phone: "0500000000" } });
    const cart = await updateDraftCartService({ draftId: draft._id, userId: user, expectedVersion: draft.__v, travelersCount: 1, items: products.map(({ _id }) => ({ type: "EXTRA_SERVICE", productId: _id })) });
    await acceptDraftPriceChangeService({ draftId: draft._id, userId: user, accepted: true, pricingFingerprint: cart.priceChangeConsent.pricingFingerprint });
    const current = await DraftBooking.findById(draft._id);
    const policy = await buildPublicPolicyContract(current);
    await acceptDraftTermsService({ draftId: draft._id, userId: user, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(current) });
    const accepted = await DraftBooking.findById(draft._id);
    await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR", "USD", "EGP"], isActive: true });
    const config = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: provider._id, supportedCurrencies: ["SAR", "USD", "EGP"], isActive: true });
    const input = { draftId: draft._id, userId: user, expectedVersion: accepted.__v, idempotencyKey: "checkout", configurations: ["SAR", "USD", "EGP"].map((currency) => ({ currency, configurationId: config._id, paymentMethodCode: "CARD" })) };
    const first = await createGroupedProviderCheckoutsService(input);
    assert.equal(first.checkouts.length, 3);
    assert.equal(requests, 3);
    const second = await createGroupedProviderCheckoutsService(input);
    assert.equal(second.checkouts.length, 3);
    assert.equal(requests, 3);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 3);
    const initialTransactions = await PaymentTransaction.find({ draftBooking: draft._id }).lean();
    await completeProviderPaymentService({ transactionId: initialTransactions.find((item) => item.currency === "SAR")._id });
    await completeProviderPaymentService({ transactionId: initialTransactions.find((item) => item.currency === "USD")._id });
    const concurrent = await Promise.allSettled([createGroupedProviderCheckoutsService(input), createGroupedProviderCheckoutsService(input)]);
    const retry = concurrent.find((entry) => entry.status === "fulfilled")?.value;
    assert.ok(retry);
    assert.equal(retry.checkouts.find((item) => item.currency === "SAR").status, "PAID");
    assert.equal(requests, 4);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id, currency: "USD" }), 2);
    await createGroupedProviderCheckoutsService(input);
    assert.equal(requests, 4);
    const replacement = await PaymentTransaction.findOne({ draftBooking: draft._id, currency: "USD", checkoutId: "checkout-4" });
    await completeProviderPaymentService({ transactionId: replacement._id });
    await completeProviderPaymentService({ transactionId: replacement._id });
    assert.equal((await PaymentTransaction.findById(replacement._id).select("+financialEvents")).financialEvents.length, 1);
    await createGroupedProviderCheckoutsService(input);
    assert.equal(requests, 4);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
    await mongoose.disconnect(); await replica.stop(); await new Promise((resolve) => server.close(resolve));
  }
});

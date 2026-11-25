import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryReplSet, MongoMemoryServer } from "mongodb-memory-server";

import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import LegalDocument from "../../models/legal-document-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import "../../models/payments/bank-account-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import User from "../../models/user-model.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import draftBookingRoute from "../../routes/draft-bookings/draft-booking-route.js";
import legalDocumentRoute from "../../routes/legal-document-routes.js";
import publicPaymentRoute from "../../routes/payment/public-payment-routes.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";

const sectionCode = "EXTRA_SERVICE_BOOKING";
const now = () => new Date();

const tokenFor = (user) => jwt.sign(
  { userId: String(user._id) },
  process.env.JWT_SECRET,
  { expiresIn: "5m" },
);

const documentData = ({ documentType, version, publicationStatus, effectiveFrom, effectiveUntil = null }) => ({
  sectionCode,
  documentType,
  titleAr: documentType === "TERMS" ? "الشروط" : "الخصوصية",
  titleEn: documentType === "TERMS" ? "Terms" : "Privacy",
  contentAr: `${documentType} ${version} بالعربية`,
  contentEn: `${documentType} ${version} in English`,
  version,
  publicationStatus,
  publishedAt: publicationStatus === "PUBLISHED" ? now() : null,
  isActive: true,
  effectiveFrom,
  effectiveUntil,
  isDeleted: false,
});

const createDraft = (user, { extraServiceId = null } = {}) => DraftBooking.create({
  bookingContext: "SERVICE",
  serviceType: "EXTRA_SERVICE",
  user: user._id,
  customer: { name: "Legal consent", email: "consent@example.test", phone: "0500000000" },
  travelers: [],
  pricing: { version: 2, subtotal: 100, taxableAmount: 100, total: 100, currency: "SAR" },
  data: extraServiceId
    ? {
      selectedProducts: [{
        category: "extraService",
        productId: extraServiceId,
        chargeType: "PER_BOOKING",
      }],
    }
    : { selectedPackage: { _id: new mongoose.Types.ObjectId() } },
  status: "draft",
});

const startHyperPayMock = async () => {
  let checkoutRequests = 0;
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/checkouts") {
      res.writeHead(404).end();
      return;
    }
    checkoutRequests += 1;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: `checkout-local-${checkoutRequests}`,
      merchantTransactionId: `mock-payment-${checkoutRequests}`,
      result: { code: "000.200.100", description: "Checkout created" },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    get checkoutRequests() { return checkoutRequests; },
    stop: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
};

const startApi = async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", draftBookingRoute);
  app.use("/api", legalDocumentRoute);
  app.use("/api/public/payments", publicPaymentRoute);
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    request: (path, { token, method = "GET", body } = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    stop: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
};

const acceptancePayload = (contract) => ({
  accepted: true,
  locale: "en",
  termsVersion: contract.legalDocuments.terms.version,
  privacyVersion: contract.legalDocuments.privacy.version,
  cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies,
});

test("legal consent HTTP routes enforce authentication, role authorization, and draft ownership", { timeout: 60_000 }, async () => {
  process.env.JWT_SECRET = "legal-consent-http-test-secret";
  const mongo = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", port: 0, launchTimeout: 30_000 },
  });
  await mongoose.connect(mongo.getUri(), { dbName: "legal_consent_http" });
  const api = await startApi();
  try {
    const [owner, other] = await Promise.all([
      User.create({ email: "owner@example.test", password: "secret-1", role: "user" }),
      User.create({ email: "other@example.test", password: "secret-2", role: "user" }),
    ]);
    const draft = await createDraft(owner);

    const anonymous = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      method: "POST", body: { accepted: true },
    });
    assert.equal(anonymous.status, 401);

    const ownerRead = await api.request(`/api/draft-bookings/${draft._id}`, { token: tokenFor(owner) });
    assert.equal(ownerRead.status, 200);
    assert.equal((await ownerRead.json()).data._id, String(draft._id));

    const crossUserConsent = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token: tokenFor(other), method: "POST", body: { accepted: true },
    });
    assert.equal(crossUserConsent.status, 404);

    const forbiddenAdminAction = await api.request("/api/admin/legal-documents/not-an-object-id/publish", {
      token: tokenFor(other), method: "POST",
    });
    assert.equal(forbiddenAdminAction.status, 403);

    const crossUserRead = await api.request(`/api/draft-bookings/${draft._id}`, { token: tokenFor(other) });
    assert.equal(crossUserRead.status, 404);
  } finally {
    await api.stop();
    await mongoose.disconnect();
    await mongo.stop();
  }
});

test("legal consent uses effective published versions, rejects stale cached versions, and accepts an explicit retry", { timeout: 60_000 }, async () => {
  process.env.JWT_SECRET = "legal-consent-http-test-secret";
  const mongo = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", port: 0, launchTimeout: 30_000 },
  });
  await mongoose.connect(mongo.getUri(), { dbName: "legal_consent_contract" });
  const api = await startApi();
  try {
    const owner = await User.create({ email: "contract-owner@example.test", password: "secret-3", role: "user" });
    const token = tokenFor(owner);
    const effectiveFrom = new Date(Date.now() - 60_000);
    await LegalDocument.create([
      documentData({ documentType: "TERMS", version: "terms-published-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
      documentData({ documentType: "PRIVACY", version: "privacy-published-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
      documentData({ documentType: "TERMS", version: "terms-draft-v9", publicationStatus: "DRAFT", effectiveFrom }),
      documentData({ documentType: "PRIVACY", version: "privacy-draft-v9", publicationStatus: "DRAFT", effectiveFrom }),
    ]);
    const draft = await createDraft(owner);

    const initial = await api.request(`/api/draft-bookings/${draft._id}`, { token });
    assert.equal(initial.status, 200);
    const initialPayload = await initial.json();
    const initialContract = initialPayload.data.policyContract;
    assert.equal(initialContract.legalDocuments.terms.version, "terms-published-v1");
    assert.equal(initialContract.legalDocuments.privacy.version, "privacy-published-v1");
    assert.notEqual(initialContract.legalDocuments.terms.version, "terms-draft-v9");

    const accepted = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token, method: "POST", body: acceptancePayload(initialContract),
    });
    assert.equal(accepted.status, 200, await accepted.text());
    const storedInitial = await DraftBooking.findById(draft._id).lean();
    assert.equal(storedInitial.termsAcceptance.termsVersion, "terms-published-v1");
    assert.equal(storedInitial.termsAcceptance.privacyVersion, "privacy-published-v1");

    const changeAt = new Date();
    await LegalDocument.updateOne(
      { sectionCode, documentType: "TERMS", version: "terms-published-v1" },
      { $set: { effectiveUntil: changeAt } },
    );
    await LegalDocument.create(documentData({
      documentType: "TERMS", version: "terms-published-v2", publicationStatus: "PUBLISHED", effectiveFrom: changeAt,
    }));

    const stale = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token, method: "POST", body: acceptancePayload(initialContract),
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, "TERMS_ACCEPTANCE_STALE");

    const refreshed = await api.request(`/api/draft-bookings/${draft._id}`, { token });
    assert.equal(refreshed.status, 200);
    const refreshedContract = (await refreshed.json()).data.policyContract;
    assert.equal(refreshedContract.legalDocuments.terms.version, "terms-published-v2");

    const retried = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token, method: "POST", body: acceptancePayload(refreshedContract),
    });
    assert.equal(retried.status, 200, await retried.text());
    const storedRetry = await DraftBooking.findById(draft._id).lean();
    assert.equal(storedRetry.termsAcceptance.termsVersion, "terms-published-v2");
    assert.equal(storedRetry.termsAcceptance.privacyVersion, "privacy-published-v1");
  } finally {
    await api.stop();
    await mongoose.disconnect();
    await mongo.stop();
  }
});

test("payment initialization rejects stale legal consent without side effects and proceeds after an explicit retry", { timeout: 60_000 }, async () => {
  process.env.JWT_SECRET = "legal-consent-http-test-secret";
  process.env.NODE_ENV = "test";
  const mongo = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", port: 0, launchTimeout: 30_000 },
  });
  const hyperPay = await startHyperPayMock();
  await mongoose.connect(mongo.getUri(), { dbName: "legal_consent_payment_stale" });
  const api = await startApi();
  try {
    const owner = await User.create({
      email: "payment-contract-owner@example.test", password: "secret-4", role: "user",
    });
    const token = tokenFor(owner);
    const effectiveFrom = new Date(Date.now() - 60_000);
    await LegalDocument.create([
      documentData({ documentType: "TERMS", version: "terms-payment-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
      documentData({ documentType: "PRIVACY", version: "privacy-payment-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
    ]);
    const extraService = await ExtraService.create({
      nameAr: "خدمة اختبار الدفع",
      nameEn: "Payment test service",
      pricing: { basePrice: 100, currency: "SAR" },
      isAlwaysAvailable: true,
      isActive: true,
    });
    const draft = await createDraft(owner, { extraServiceId: extraService._id });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    await PaymentMethod.create({
      code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true,
    });
    const provider = await PaymentProvider.create({
      code: "HYPERPAY",
      nameAr: "HyperPay محلي",
      nameEn: "Local HyperPay",
      environment: "TEST",
      baseUrl: hyperPay.baseUrl,
      credentials: { entityId: "entity-local", accessToken: "token-local" },
      supportedPaymentMethods: ["CARD"],
      isActive: true,
    });
    const configuration = await PaymentConfiguration.create({
      sectionCode,
      paymentMethodCode: "CARD",
      configurationType: "PROVIDER",
      providerId: provider._id,
      supportedCurrencies: ["SAR"],
      isActive: true,
    });

    const initial = await api.request(`/api/draft-bookings/${draft._id}`, { token });
    assert.equal(initial.status, 200);
    const initialContract = (await initial.json()).data.policyContract;
    const accepted = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token, method: "POST", body: acceptancePayload(initialContract),
    });
    assert.equal(accepted.status, 200, await accepted.text());

    const changeAt = new Date();
    await LegalDocument.updateOne(
      { sectionCode, documentType: "TERMS", version: "terms-payment-v1" },
      { $set: { effectiveUntil: changeAt } },
    );
    await LegalDocument.create(documentData({
      documentType: "TERMS", version: "terms-payment-v2", publicationStatus: "PUBLISHED", effectiveFrom: changeAt,
    }));

    const initializePayload = {
      draftId: String(draft._id),
      configurationId: String(configuration._id),
      sectionCode,
      paymentMethodCode: "CARD",
    };
    const stale = await api.request("/api/public/payments/initialize", {
      token, method: "POST", body: initializePayload,
    });
    const stalePayload = await stale.json();
    assert.equal(stale.status, 409, JSON.stringify(stalePayload));
    assert.equal(stalePayload.code, "TERMS_ACCEPTANCE_STALE");
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 0);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id }), 0);
    assert.equal(hyperPay.checkoutRequests, 0);

    const refreshed = await api.request(`/api/draft-bookings/${draft._id}`, { token });
    assert.equal(refreshed.status, 200);
    const refreshedContract = (await refreshed.json()).data.policyContract;
    assert.equal(refreshedContract.legalDocuments.terms.version, "terms-payment-v2");
    const retriedAcceptance = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token, method: "POST", body: acceptancePayload(refreshedContract),
    });
    assert.equal(retriedAcceptance.status, 200, await retriedAcceptance.text());

    const initialized = await api.request("/api/public/payments/initialize", {
      token, method: "POST", body: initializePayload,
    });
    const initializedPayload = await initialized.json();
    assert.equal(initialized.status, 201, JSON.stringify(initializedPayload));
    assert.equal(initializedPayload.data.action, "REDIRECT");
    assert.equal(initializedPayload.data.provider.code, "HYPERPAY");
    assert.equal(hyperPay.checkoutRequests, 1);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 1);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id }), 0);
  } finally {
    await api.stop();
    await mongoose.disconnect();
    await hyperPay.stop();
    await mongo.stop();
  }
});

test("CREDIT initialization accepts terms, creates one pending request, and reuses it on retry", { timeout: 120_000 }, async () => {
  process.env.JWT_SECRET = "legal-consent-credit-test-secret";
  process.env.NODE_ENV = "test";
  const replicaSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
    instanceOpts: [{ launchTimeout: 30_000 }],
  });
  await mongoose.connect(replicaSet.getUri("legal_consent_credit_initialize"));
  const api = await startApi();
  try {
    const owner = await User.create({
      email: "credit-initialize-owner@example.test",
      password: "secret-credit",
      role: "user",
    });
    const token = tokenFor(owner);
    const effectiveFrom = new Date(Date.now() - 60_000);
    await LegalDocument.create([
      documentData({ documentType: "TERMS", version: "credit-terms-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
      documentData({ documentType: "PRIVACY", version: "credit-privacy-v1", publicationStatus: "PUBLISHED", effectiveFrom }),
    ]);
    const extraService = await ExtraService.create({
      nameAr: "خدمة اختبار الدفع الآجل",
      nameEn: "Credit initialization test service",
      pricing: { basePrice: 100, currency: "SAR" },
      isAlwaysAvailable: true,
      isActive: true,
    });
    const draft = await createDraft(owner, { extraServiceId: extraService._id });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    await PaymentMethod.create({
      code: "CREDIT",
      nameAr: "آجل",
      nameEn: "Pay later",
      type: "credit",
      isActive: true,
    });
    const configuration = await PaymentConfiguration.create({
      sectionCode,
      paymentMethodCode: "CREDIT",
      configurationType: "MANUAL",
      supportedCurrencies: ["SAR"],
      creditPolicy: {
        customer: {
          enabled: true,
          defaultGrantEnabled: true,
          defaultCreditLimit: 5000,
          defaultTermsDays: 30,
          currency: "SAR",
        },
        agent: { enabled: false },
      },
      isActive: true,
    });

    const draftResponse = await api.request(`/api/draft-bookings/${draft._id}`, { token });
    assert.equal(draftResponse.status, 200);
    const contract = (await draftResponse.json()).data.policyContract;
    const acceptance = await api.request(`/api/draft-bookings/${draft._id}/terms-acceptance`, {
      token,
      method: "POST",
      body: acceptancePayload(contract),
    });
    assert.equal(acceptance.status, 200, await acceptance.text());

    const initializePayload = {
      draftId: String(draft._id),
      configurationId: String(configuration._id),
      sectionCode,
      paymentMethodCode: "CREDIT",
    };
    const initialized = await api.request("/api/public/payments/initialize", {
      token,
      method: "POST",
      body: initializePayload,
    });
    const first = await initialized.json();
    assert.equal(initialized.status, 201, JSON.stringify(first));
    assert.equal(first.data.action, "PENDING_APPROVAL");
    assert.equal(first.data.status, "PENDING_APPROVAL");
    assert.equal(first.data.paymentMethodCode, "CREDIT");

    const transactionId = first.data.paymentTransactionId;
    assert.ok(transactionId);
    const stored = await PaymentTransaction.findById(transactionId).select("+financialEvents");
    assert.equal(stored.methodCode, "CREDIT");
    assert.equal(stored.status, PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL);
    assert.equal(stored.credit.approvalStatus, "PENDING");
    assert.equal(stored.credit.termsDays, 30);
    assert.equal(stored.credit.approvalExpiresAt.getTime() - stored.credit.requestedAt.getTime(), 24 * 60 * 60 * 1000);
    assert.equal(stored.financialEvents.length, 0);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 1);
    assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 0);

    const retried = await api.request("/api/public/payments/initialize", {
      token,
      method: "POST",
      body: initializePayload,
    });
    const second = await retried.json();
    assert.equal(retried.status, 201, JSON.stringify(second));
    assert.equal(second.data.action, "EXISTING_PAYMENT");
    assert.equal(String(second.data.paymentTransactionId), String(transactionId));
    assert.equal(second.data.paymentMethodCode, "CREDIT");
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 1);

    const unchangedDraft = await DraftBooking.findById(draft._id);
    assert.equal(unchangedDraft.status, "draft");
    assert.equal(unchangedDraft.finalBooking, null);

    const cardMethod = await PaymentMethod.create({
      code: "CARD",
      nameAr: "بطاقة",
      nameEn: "Card",
      type: "online",
      isActive: true,
    });
    const conflictDraft = await createDraft(owner, { extraServiceId: extraService._id });
    conflictDraft.pricing = await buildAuthoritativeDraftQuote({ draft: conflictDraft });
    await conflictDraft.save();
    const conflictRead = await api.request(`/api/draft-bookings/${conflictDraft._id}`, { token });
    const conflictContract = (await conflictRead.json()).data.policyContract;
    const conflictAcceptance = await api.request(`/api/draft-bookings/${conflictDraft._id}/terms-acceptance`, {
      token,
      method: "POST",
      body: acceptancePayload(conflictContract),
    });
    assert.equal(conflictAcceptance.status, 200, await conflictAcceptance.text());

    await PaymentTransaction.create({
      draftBooking: conflictDraft._id,
      user: owner._id,
      paymentMethod: cardMethod._id,
      paymentConfigurationId: configuration._id,
      methodCode: "CARD",
      methodNameEn: "Card",
      amount: Number(conflictDraft.pricing.total),
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.PROCESSING,
      paymentReference: `TEST-PRIOR-CARD-${conflictDraft._id}`,
      providerCode: "HYPERPAY",
      providerReference: "provider-processing-reference",
    });

    const conflictResponse = await api.request("/api/public/payments/initialize", {
      token,
      method: "POST",
      body: {
        ...initializePayload,
        draftId: String(conflictDraft._id),
      },
    });
    const conflict = await conflictResponse.json();
    assert.equal(conflictResponse.status, 201, JSON.stringify(conflict));
    assert.equal(conflict.data.action, "EXISTING_PAYMENT");
    assert.equal(conflict.data.paymentMethodCode, "CARD");
    assert.equal(conflict.data.providerCode, "HYPERPAY");
    assert.equal(conflict.data.status, "PROCESSING");
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: conflictDraft._id }), 1);

  } finally {
    await api.stop();
    await mongoose.disconnect();
    await replicaSet.stop();
  }
});

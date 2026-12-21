import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Visa from "../../models/visa-model.js";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import Inventory from "../../models/inventory-model.js";
import Trip from "../../models/transportition/trip-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import User from "../../models/user-model.js";
import LegalDocument from "../../models/legal-document-model.js";
import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PrivateDocument from "../../models/private-document-model.js";
import { buildAuthoritativeDraftQuote, quoteFingerprint } from "../../services/pricing/draft-pricing-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";
import { buildBookingItemsFromDraft, resolveAuthoritativeBookingExtraServiceSnapshots, resolveAuthoritativeBookingVisaSnapshot, updateDraftBooking, updateDraftCartService, getDraftBookingById, acceptDraftPriceChangeService, acceptDraftTermsService, convertDraftToBooking } from "../../services/draft-bookings/draft-booking-service.js";
import { buildExternalFlightOrderInput } from "../../services/trips/external-flight-order-service.js";
import { assertDraftAccommodationAvailable } from "../../services/availability/accommodation-availability-service.js";
import { buildPublicPolicyContract, getApplicablePolicyVersions } from "../../services/policies/cancellation-policy-service.js";
import { initializePublicPaymentService } from "../../services/payment/initialize-public-payment-service.js";
import { payDraftWithAdvanceBalanceService } from "../../services/payment/advance-balance-service.js";
import { capturePaymentTransactionAdminService } from "../../services/payment/payment-transaction-admin-service.js";
import { submitBankTransferProofService } from "../../services/payment/submit-bank-transfer-proof-service.js";
import { approveBankTransferService } from "../../services/payment/bank-transfer-review-service.js";
import { completeProviderPaymentService } from "../../services/payment/complete-provider-payment-service.js";
import { getPublicPaymentConfigurationsService } from "../../services/payment/public-payment-configuration-service.js";
import { approveCreditService } from "../../services/payment/credit-account-service.js";
import { createInventoryHoldService, releaseInventoryHoldService } from "../../services/booking/inventory-hold-service.js";
import { ensureDraftInventoryHoldService } from "../../services/draft-bookings/draft-inventory-hold-service.js";

test("replica set: gated visa cart prices hotel, manual trip and extras", { timeout: 120000 }, async (context) => {
  if (!process.env.TEST_MONGOD_BINARY) return context.skip("Set TEST_MONGOD_BINARY for an isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_visa_cart_${Date.now()}_${process.pid}` });
    await Promise.all([Inventory.init(), InventoryHold.init(), PaymentTransaction.init(), Visa.init()]);
    const owner = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 8, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const trip = await Trip.create({ nameAr: "رحلة", nameEn: "Trip", type: "LAND", subtype: "TOUR", source: "MANUAL", pricing: { basePrice: 150 }, createdBy: owner, isActive: true });
    const departure = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2035, 0, 2, 12), status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    for (const day of [1, 2]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, day), total: 8, available: 8, isActive: true });
    await Inventory.create({ inventoryType: "tripDeparture", itemId: departure._id, date: new Date(2035, 0, 2), total: 8, available: 8, isActive: true });
    const extra = await ExtraService.create({ nameAr: "خدمة", nameEn: "Extra", pricing: { basePrice: 50, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
    const visa = await Visa.create({ name: { ar: "تأشيرة", en: "Visa" }, description: { ar: "اختبار", en: "Test" }, duration: "30", validity: "30", price: 100, visaType: new mongoose.Types.ObjectId(), createdBy: owner, isAlwaysAvailable: true, pricingPolicy: { tax: { enabled: true, rate: 15, inclusive: false } } });
    const initial = await DraftBooking.create({ user: owner, status: "draft" });
    const items = [{ type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } }, { type: "TRIP_DEPARTURE", productId: departure._id, tripId: trip._id }, { type: "VISA", productId: visa._id }, { type: "EXTRA_SERVICE", productId: extra._id }];
    const input = { draftId: initial._id, userId: owner, expectedVersion: initial.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items };
    await assert.rejects(() => updateDraftCartService(input), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ ...input, experimentalVisaCart: true }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ ...input, items: [...items, items[2]] }, { experimentalVisaCart: true }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ ...input, userId: new mongoose.Types.ObjectId() }, { experimentalVisaCart: true }), ({ code }) => code === "DRAFT_BOOKING_UNAVAILABLE");
    await Visa.updateOne({ _id: visa._id }, { $set: { isActive: false } });
    await assert.rejects(() => updateDraftCartService(input, { experimentalVisaCart: true }), ({ code }) => code === "PRICING_PRODUCT_UNAVAILABLE");
    assert.equal((await DraftBooking.findById(initial._id)).__v, initial.__v);
    await Visa.updateOne({ _id: visa._id }, { $set: { isActive: true } });
    const environmentBefore = { NODE_ENV: process.env.NODE_ENV, VISA_CART_NEW_ENABLED: process.env.VISA_CART_NEW_ENABLED, VISA_CART_ALLOWED_USER_IDS: process.env.VISA_CART_ALLOWED_USER_IDS };
    context.after(() => { for (const [key, value] of Object.entries(environmentBefore)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
    process.env.NODE_ENV = "production";
    process.env.VISA_CART_NEW_ENABLED = "true";
    process.env.VISA_CART_ALLOWED_USER_IDS = String(owner);
    const excludedOwner = new mongoose.Types.ObjectId();
    const excluded = await DraftBooking.create({ user: excludedOwner, status: "draft" });
    await assert.rejects(() => updateDraftCartService({ ...input, draftId: excluded._id, userId: excludedOwner, expectedVersion: excluded.__v }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    const saved = await updateDraftCartService(input);
    process.env.VISA_CART_NEW_ENABLED = "false";
    const closedDraft = await DraftBooking.create({ user: owner, status: "draft" });
    await assert.rejects(() => updateDraftCartService({ ...input, draftId: closedDraft._id, expectedVersion: closedDraft.__v }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    assert.deepEqual(saved.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "TRIP_DEPARTURE", "VISA", "EXTRA_SERVICE"]);
    assert.equal(saved.pricing.subtotal, 500);
    assert.equal(saved.pricing.taxAmount, 15);
    assert.equal(saved.pricing.total, 515);
    assert.equal(saved.priceChangeConsent.acceptedAt, null);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: saved._id }), 0);
    await assert.rejects(() => updateDraftCartService(input, { experimentalVisaCart: true }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    const continued = await buildAuthoritativeDraftQuote({ draft: saved, experimentalVisaCart: false });
    assert.equal(continued.total, saved.pricing.total);
    await assert.rejects(() => updateDraftCartService({ ...input, expectedVersion: saved.__v, items: items.map((item) => item.type === "VISA" ? { ...item, productId: new mongoose.Types.ObjectId() } : item) }, { experimentalVisaCart: false }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftBooking({ draftId: saved._id, userId: owner, data: { data: { selectedProducts: [{ type: "visa", productId: new mongoose.Types.ObjectId() }] } } }, { experimentalVisaCart: false }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await Visa.updateOne({ _id: visa._id }, { $set: { price: 120 } });
    const repriced = await updateDraftCartService({ ...input, expectedVersion: saved.__v }, { experimentalVisaCart: false });
    assert.equal(repriced.pricing.total, 538);
    assert.equal(repriced.priceChangeConsent.acceptedAt, null);
    assert.notEqual(repriced.priceChangeConsent.pricingFingerprint, saved.priceChangeConsent.pricingFingerprint);
    const visaSnapshot = await resolveAuthoritativeBookingVisaSnapshot({ draft: repriced });
    const booking = await Booking.create({ bookingNumber: "VISA-SNAPSHOT-TEST", user: owner, bookingContext: "SERVICE", serviceType: "ACCOMMODATION", pricing: repriced.pricing, bookingItems: buildBookingItemsFromDraft(repriced, null, visaSnapshot, []) });
    const persistedBooking = await Booking.findById(booking._id).lean();
    assert.equal(String(persistedBooking.bookingItems.visa.visaId), String(visa._id));
    assert.equal(persistedBooking.bookingItems.visa.executionStatus, "pending");
    await Visa.updateOne({ _id: visa._id }, { $set: { isAlwaysAvailable: false } });
    for (const day of [1, 2]) await Inventory.create({ inventoryType: "visa", itemId: visa._id, date: new Date(2035, 0, day), total: 1, reserved: 0, available: 1, isActive: true });
    const attempts = await Promise.allSettled(["first", "second"].map((key) => ensureDraftInventoryHoldService({ draft: repriced, idempotencyKey: `visa-cart-${key}`, userId: owner })));
    assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
    const hold = attempts.find((attempt) => attempt.status === "fulfilled").value;
    assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 1);
    const reservedVisa = await Inventory.find({ inventoryType: "visa", itemId: visa._id }).lean();
    assert.deepEqual(reservedVisa.map((item) => item.available), [0, 0]);
    assert.deepEqual((await Inventory.find({ inventoryType: "roomType", itemId: room._id }).lean()).map((item) => item.reserved), [1, 1]);
    assert.equal((await Inventory.findOne({ inventoryType: "tripDeparture", itemId: departure._id }).lean()).reserved, 1);
    await releaseInventoryHoldService({ holdId: hold._id, reason: "test-release" });
    const releasedVisa = await Inventory.find({ inventoryType: "visa", itemId: visa._id }).lean();
    assert.deepEqual(releasedVisa.map((item) => item.available), [1, 1]);
    assert.deepEqual((await Inventory.find({ inventoryType: "roomType", itemId: room._id }).lean()).map((item) => item.reserved), [0, 0]);
    assert.equal((await Inventory.findOne({ inventoryType: "tripDeparture", itemId: departure._id }).lean()).reserved, 0);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
    const current = await DraftBooking.findById(initial._id);
    const documents = await PrivateDocument.create(["passport", "photo"].map((name) => ({ ownerType: "DRAFT_BOOKING", ownerId: current._id, storageName: `${name}.jpg`, originalName: `${name}.jpg`, documentType: name, mimeType: "image/jpeg", size: 1, uploadedBy: owner })));
    current.customer = { name: "Test", phone: "0500000000" };
    current.travelers = [{ travelerId: "adult-1", fullName: "Traveler One", passengerCategory: "adult", passportImage: `/api/private-files/draft-documents/${documents[0]._id}` }];
    await current.save();
    // Admission is closed; a previously admitted draft must still complete.
    const feature = { experimentalVisaCart: false };
    await assert.rejects(() => updateDraftBooking({ draftId: current._id, userId: owner, data: { currentStep: "review" } }, feature), ({ code }) => code === "TRAVELER_PERSONAL_PHOTO_REQUIRED");
    assert.equal(await Booking.countDocuments({ sourceDraft: current._id }), 0);
    assert.equal((await DraftBooking.findById(current._id)).status, "draft");
    current.travelers[0].personalPhoto = `/api/private-files/draft-documents/${documents[1]._id}`;
    await current.save();
    const reviewed = await updateDraftBooking({ draftId: current._id, userId: owner, data: { currentStep: "review" } }, feature);
    await acceptDraftPriceChangeService({ draftId: current._id, userId: owner, accepted: true, pricingFingerprint: reviewed.priceChangeConsent.pricingFingerprint }, feature);
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "visa-test", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const configuration = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    const accepted = await DraftBooking.findById(current._id);
    const policy = await buildPublicPolicyContract(accepted);
    await acceptDraftTermsService({ draftId: current._id, userId: owner, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(accepted) });
    const options = { draftId: current._id, userId: owner, configurationId: configuration._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" };
    const initialized = await initializePublicPaymentService(options, feature);
    const retry = await initializePublicPaymentService(options, feature);
    assert.equal(String(initialized.paymentTransactionId), String(retry.paymentTransactionId));
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: current._id }), 1);
    await capturePaymentTransactionAdminService({ transactionId: initialized.paymentTransactionId, userId: owner });
    const converted = await Booking.findOne({ sourceDraft: current._id });
    assert.equal(String(converted.bookingItems.room.roomTypeId), String(room._id));
    assert.equal(String(converted.bookingItems.trip.departureId), String(departure._id));
    assert.equal(String(converted.bookingItems.visa.visaId), String(visa._id));
    assert.equal(converted.bookingItems.visa.executionStatus, "pending");
    assert.equal(converted.bookingItems.extraServices.length, 1);
    assert.equal(converted.pricing.total, current.pricing.total);
    assert.equal(await Booking.countDocuments({ sourceDraft: current._id }), 1);
    await Inventory.updateMany({ inventoryType: "visa", itemId: visa._id }, { $set: { total: 8, available: 7 } });
    const walletUser = await User.create({ email: `visa-wallet-${Date.now()}@example.test`, password: "test-password", role: "user" });
    const creditUser = await User.create({ email: `visa-credit-${Date.now()}@example.test`, password: "test-password", role: "user", creditAccount: { enabled: true, creditLimit: 2000, usedAmount: 0, currency: "SAR", defaultTermsDays: 30 } });
    await AdvanceBalanceAccount.create({ user: walletUser._id, currency: "SAR", availableAmount: 2000 });
    await PaymentMethod.create({ code: "ADVANCE_BALANCE", nameAr: "رصيد", nameEn: "Balance", type: "cash" });
    const walletConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "ADVANCE_BALANCE", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true, advanceBalancePolicy: { customer: { enabled: true } } });
    await PaymentMethod.create({ code: "CREDIT", nameAr: "آجل", nameEn: "Credit", type: "offline" });
    const creditConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CREDIT", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true, creditPolicy: { customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 2000 } } });
    await PaymentMethod.create({ code: "BANK_TRANSFER", nameAr: "تحويل", nameEn: "Bank", type: "offline" });
    const bank = await BankAccount.create({ bankNameAr: "بنك", accountNameAr: "حساب", iban: "SA0380000000000000000000", currency: "SAR", isActive: true, isPublic: true });
    const bankConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "BANK_TRANSFER", configurationType: "BANK_ACCOUNT", bankAccountIds: [bank._id], supportedCurrencies: ["SAR"], isActive: true });
    let providerRequest;
    let providerCheckouts = 0;
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        if (request.method === "POST") { providerCheckouts += 1; providerRequest = new URLSearchParams(body); }
        const data = request.method === "POST" ? { id: "checkout-visa", result: { code: "000.200.100" } } : { id: "provider-visa", result: { code: "000.000.000" }, amount: providerRequest.get("amount"), currency: providerRequest.get("currency"), merchantTransactionId: providerRequest.get("merchantTransactionId"), paymentType: "DB" };
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    context.after(() => new Promise((resolve) => server.close(resolve)));
    const previousEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";
    context.after(() => { process.env.NODE_ENV = previousEnvironment; });
    await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Mock", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "entity-test", accessToken: "token-test" }, supportedPaymentMethods: ["CARD"], isActive: true });
    const providerConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: provider._id, supportedCurrencies: ["SAR"], isActive: true });
    const eligibleCredit = await getPublicPaymentConfigurationsService({ sectionCode: "HOTEL_BOOKING", currency: "SAR", amount: repriced.pricing.total, userId: creditUser._id });
    const eligibleWallet = await getPublicPaymentConfigurationsService({ sectionCode: "HOTEL_BOOKING", currency: "SAR", amount: repriced.pricing.total, userId: walletUser._id });
    const configuredMethods = new Set([...eligibleCredit, ...eligibleWallet].map((item) => item.paymentMethodCode));
    assert.deepEqual([...configuredMethods].sort(), ["ADVANCE_BALANCE", "BANK_TRANSFER", "CARD", "CASH", "CREDIT"]);
    for (const entry of [{ code: "ADVANCE_BALANCE", config: walletConfig, user: walletUser._id }, { code: "BANK_TRANSFER", config: bankConfig, user: owner }, { code: "CARD", config: providerConfig, user: owner }, { code: "CREDIT", config: creditConfig, user: creditUser._id }]) {
      await context.test(`visa mixed ${entry.code}: consent, payment and conversion`, async (methodTest) => {
        const fresh = await DraftBooking.create({ user: entry.user, status: "draft", customer: { name: "Test", phone: "0500000000" } });
        const draftDocs = await PrivateDocument.create(["passport", "photo"].map((name) => ({ ownerType: "DRAFT_BOOKING", ownerId: fresh._id, storageName: `${name}.jpg`, originalName: `${name}.jpg`, documentType: name, mimeType: "image/jpeg", size: 1, uploadedBy: entry.user })));
        fresh.travelers = [{ travelerId: "adult-1", fullName: "Traveler One", passengerCategory: "adult", passportImage: `/api/private-files/draft-documents/${draftDocs[0]._id}`, personalPhoto: `/api/private-files/draft-documents/${draftDocs[1]._id}` }];
        await fresh.save();
        const cartInput = { ...input, draftId: fresh._id, userId: entry.user, expectedVersion: fresh.__v };
        const cart = await updateDraftCartService(cartInput, { experimentalVisaCart: true });
        await assert.rejects(() => updateDraftCartService(cartInput, feature), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
        const review = await updateDraftBooking({ draftId: fresh._id, userId: entry.user, data: { currentStep: "review" } }, feature);
        const contract = await buildPublicPolicyContract(review);
        await acceptDraftTermsService({ draftId: fresh._id, userId: entry.user, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(review) });
        const request = { draftId: fresh._id, userId: entry.user, configurationId: entry.config._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: entry.code, ...(entry.code === "BANK_TRANSFER" ? { selectedBankAccountId: bank._id } : {}) };
        await assert.rejects(() => initializePublicPaymentService(request, feature), ({ code }) => code === "PRICE_CHANGED");
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fresh._id }), 0);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: fresh._id, status: "held" }), 0);
        await acceptDraftPriceChangeService({ draftId: fresh._id, userId: entry.user, accepted: true, pricingFingerprint: cart.priceChangeConsent.pricingFingerprint }, feature);
        if (entry.code === "ADVANCE_BALANCE") methodTest.mock.method(AdvanceBalanceLedger, "create", async () => { throw new Error("VISA_TEST_ROLLBACK"); });
        else methodTest.mock.method(PaymentTransaction, "create", async () => { throw new Error("VISA_TEST_ROLLBACK"); });
        await assert.rejects(() => initializePublicPaymentService(request, feature), /VISA_TEST_ROLLBACK/);
        methodTest.mock.restoreAll();
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fresh._id }), 0);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: fresh._id, status: "held" }), 0);
        if (entry.code === "ADVANCE_BALANCE") assert.equal((await AdvanceBalanceAccount.findOne({ user: entry.user })).availableAmount, 2000);
        const concurrent = await Promise.allSettled([initializePublicPaymentService(request, feature), initializePublicPaymentService(request, feature)]);
        const initializedPayment = concurrent.find((result) => result.status === "fulfilled")?.value;
        assert.ok(initializedPayment, JSON.stringify(concurrent.map((result) => result.reason?.code || result.reason?.message)));
        for (const rejected of concurrent.filter((result) => result.status === "rejected")) assert.ok(["DRAFT_CONCURRENT_UPDATE", "DRAFT_PAYMENT_IN_PROGRESS", ...(entry.code === "CARD" ? ["PAYMENT_PROVIDER_RESULT_UNCERTAIN"] : [])].includes(rejected.reason.code), rejected.reason.code || rejected.reason.message);
        const repeated = await initializePublicPaymentService(request, feature);
        assert.equal(String(initializedPayment.paymentTransactionId), String(repeated.paymentTransactionId));
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fresh._id }), 1);
        if (entry.code === "BANK_TRANSFER") {
          await submitBankTransferProofService({ transactionId: initializedPayment.paymentTransactionId, transferReference: "TEST-TRANSFER", userId: owner });
          await approveBankTransferService({ transactionId: initializedPayment.paymentTransactionId, adminUserId: owner });
        }
        if (entry.code === "CARD") {
          assert.equal(providerCheckouts, 1);
          await completeProviderPaymentService({ transactionId: initializedPayment.paymentTransactionId });
        }
        if (entry.code === "CREDIT") await approveCreditService({ transactionId: initializedPayment.paymentTransactionId, adminUserId: owner });
        const result = await Booking.findOne({ sourceDraft: fresh._id });
        assert.ok(result);
        assert.equal(String(result.bookingItems.visa.visaId), String(visa._id));
        assert.equal(result.pricing.total, cart.pricing.total);
        assert.equal(await Booking.countDocuments({ sourceDraft: fresh._id }), 1);
        if (entry.code === "ADVANCE_BALANCE") {
          assert.equal((await AdvanceBalanceAccount.findOne({ user: entry.user })).availableAmount, 2000 - cart.pricing.total);
          assert.equal(await AdvanceBalanceLedger.countDocuments({ user: entry.user }), 1);
        }
      });
    }
  } finally { await mongoose.disconnect(); await replica.stop(); }
});

test("replica set: extra-service pricing, inventory and Booking snapshots agree", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_cart_extra_${Date.now()}_${process.pid}` });
    await Promise.all([ExtraService.init(), Booking.init()]);
    const services = await ExtraService.create([100, 200].map((amount, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, descriptionAr: "خدمة", descriptionEn: "Service", pricing: { basePrice: amount, currency: "SAR" }, isAlwaysAvailable: false })));
    const draft = { bookingContext: "CUSTOM_PACKAGE", travelers: [], data: { searchCriteria: { travelersCount: 2, startDate: "2035-01-01", endDate: "2035-01-03" }, selectedProducts: services.map((service) => ({ type: "extraService", productId: service._id })) } };
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    const requirements = buildInventoryRequirementsFromDraft({ draft });
    const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft });
    const booking = await Booking.create({ bookingNumber: "CART-TEST-1", user: new mongoose.Types.ObjectId(), bookingContext: "CUSTOM_PACKAGE", pricing: draft.pricing, bookingItems: buildBookingItemsFromDraft(draft, null, null, snapshots) });
    const stored = await Booking.findById(booking._id).lean();
    assert.equal(draft.pricing.lines.length, 2);
    assert.equal(draft.pricing.subtotal, 600);
    assert.deepEqual(requirements.inventoryReservations.map((item) => String(item.itemId)), services.map((service) => String(service._id)));
    assert.deepEqual(requirements.inventoryReservations.map((item) => item.quantity), [2, 2]);
    assert.deepEqual(stored.bookingItems.extraServices.map((item) => String(item.extraServiceId)), services.map((service) => String(service._id)));
    assert.deepEqual(stored.bookingItems.extraServices.map((item) => item.price), [200, 400]);
    assert.equal(stored.pricing.total, draft.pricing.total);
    const owner = new mongoose.Types.ObjectId();
    const persistedDraft = await DraftBooking.create({ ...draft, user: owner, status: "draft" });
    const expectedVersion = persistedDraft.__v;
    const attempts = await Promise.allSettled(["first", "second"].map((name) => updateDraftBooking({ draftId: persistedDraft._id, userId: owner, expectedVersion, data: { customer: { name } } })));
    assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(attempts.filter((item) => item.status === "rejected").length, 1);
    assert.equal(attempts.find((item) => item.status === "rejected").reason.code, "DRAFT_CONCURRENT_UPDATE");
    const latest = await DraftBooking.findById(persistedDraft._id).lean();
    assert.equal(latest.__v, expectedVersion + 1);
    assert.equal(latest.pricing.total, draft.pricing.total);
    await assert.rejects(() => updateDraftBooking({ draftId: persistedDraft._id, userId: owner, expectedVersion, data: { customer: { name: "stale" } } }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    const cartDraft = await DraftBooking.create({ user: owner, status: "draft" });
    const cartInput = { draftId: cartDraft._id, userId: owner, travelersCount: 2, startDate: "2035-01-01", endDate: "2035-01-03" };
    await assert.rejects(() => updateDraftCartService({ ...cartInput, items: [] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    const first = await updateDraftCartService({ ...cartInput, expectedVersion: cartDraft.__v, items: [{ type: "EXTRA_SERVICE", productId: services[0]._id, price: 1 }] });
    assert.equal(first.pricing.total, 200);
    const second = await updateDraftCartService({ ...cartInput, expectedVersion: first.__v, items: services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id })) });
    assert.equal(second.pricing.total, 600);
    assert.equal(second.priceChangeConsent.acceptedAt, null);
    const restored = await getDraftBookingById({ draftId: cartDraft._id, userId: owner });
    assert.equal(restored.pricing.total, 600);
    const modified = await updateDraftCartService({ ...cartInput, travelersCount: 3, expectedVersion: second.__v, items: services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id })) });
    assert.equal(modified.pricing.total, 900);
    await assert.rejects(() => updateDraftCartService({ ...cartInput, expectedVersion: first.__v, items: [] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    await assert.rejects(() => updateDraftCartService({ ...cartInput, userId: new mongoose.Types.ObjectId(), expectedVersion: modified.__v, items: [] }), ({ code }) => code === "DRAFT_BOOKING_UNAVAILABLE");
    await assert.rejects(() => updateDraftCartService({ ...cartInput, expectedVersion: modified.__v, items: [{ type: "ROOM_TYPE", productId: services[0]._id }] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ ...cartInput, expectedVersion: modified.__v, items: [services[0], services[0]].map((service) => ({ type: "EXTRA_SERVICE", productId: service._id })) }), ({ code }) => code === "DRAFT_DUPLICATE_EXTRA_SERVICE");
    const removed = await updateDraftCartService({ ...cartInput, expectedVersion: modified.__v, items: [{ type: "EXTRA_SERVICE", productId: services[1]._id }] });
    assert.equal(removed.pricing.total, 400);
    const emptied = await updateDraftCartService({ ...cartInput, expectedVersion: removed.__v, items: [] });
    assert.equal(emptied.data.selectedProducts.length, 0);
    assert.equal(emptied.priceChangeConsent, null);
    const competing = await Promise.allSettled(services.map((service) => updateDraftCartService({ ...cartInput, expectedVersion: emptied.__v, items: [{ type: "EXTRA_SERVICE", productId: service._id }] })));
    assert.equal(competing.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(competing.filter((item) => item.status === "rejected").length, 1);
    assert.equal(competing.find((item) => item.status === "rejected").reason.code, "DRAFT_CONCURRENT_UPDATE");
    assert.equal((await DraftBooking.findById(cartDraft._id).lean()).data.selectedProducts.length, 1);
  } finally {
    if (mongoose.connection.readyState) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
    await replica.stop();
  }
});

test("replica set: local departure and extra services retain authoritative pricing and inventory", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_trip_cart_${Date.now()}_${process.pid}` });
    const owner = new mongoose.Types.ObjectId();
    const trip = await Trip.create({ nameAr: "رحلة", nameEn: "Trip", type: "LAND", subtype: "TOUR", source: "MANUAL", pricing: { basePrice: 150 }, createdBy: owner, isActive: true });
    const departureAt = new Date(2035, 0, 5, 12);
    const departure = await TripDeparture.create({ tripId: trip._id, departureAt, status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    await Inventory.create({ inventoryType: "tripDeparture", itemId: departure._id, date: new Date(2035, 0, 5), total: 5, available: 5, isActive: true });
    const services = await ExtraService.create([50, 75].map((amount, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, pricing: { basePrice: amount, currency: "SAR" }, isAlwaysAvailable: true, isActive: true })));
    const draft = await DraftBooking.create({ user: owner, status: "draft" });
    const items = [{ type: "TRIP_DEPARTURE", productId: departure._id, tripId: trip._id }, ...services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id }))];
    const updated = await updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: draft.__v, travelersCount: 2, items });
    assert.deepEqual(updated.pricing.lines.map((line) => line.sourceType), ["TRIP_DEPARTURE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
    assert.equal(updated.pricing.subtotal, 550);
    assert.equal(updated.priceChangeConsent.acceptedAt, null);
    const requirements = buildInventoryRequirementsFromDraft({ draft: updated });
    assert.equal(requirements.inventoryReservations.length, 1);
    assert.equal(String(requirements.inventoryReservations[0].itemId), String(departure._id));
    assert.equal(requirements.inventoryReservations[0].quantity, 2);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id }), 0);
    const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft: updated });
    const booking = await Booking.create({ bookingNumber: "TRIP-CART-TEST", user: owner, bookingContext: "SERVICE", pricing: updated.pricing, bookingItems: buildBookingItemsFromDraft(updated, null, null, snapshots) });
    assert.equal(String(booking.bookingItems.trip.departureId), String(departure._id));
    assert.equal(booking.bookingItems.trip.price, 300);
    assert.equal(booking.bookingItems.extraServices.length, 2);
    const external = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2035, 0, 6, 12), status: "SCHEDULED", source: "API", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    const externalDraft = await DraftBooking.create({ user: owner, status: "draft" });
    await assert.rejects(() => updateDraftCartService({ draftId: externalDraft._id, userId: owner, expectedVersion: externalDraft.__v, travelersCount: 2, items: [{ type: "TRIP_DEPARTURE", productId: external._id, tripId: trip._id }] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: updated.__v, travelersCount: 2, items: [{ type: "TRIP_DEPARTURE", productId: external._id, tripId: trip._id }] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: updated.__v, travelersCount: 2, items: [items[0], items[0]] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: draft.__v, travelersCount: 2, items }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    const competing = await Promise.allSettled([1, 2].map(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: updated.__v, travelersCount: 2, items })));
    assert.equal(competing.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(competing.filter((item) => item.status === "rejected").length, 1);
    const current = await DraftBooking.findById(draft._id);
    current.customer = { name: "Test", phone: "0500000000" };
    current.travelers = [{ travelerId: "adult-1", fullName: "Traveler One", passengerCategory: "adult" }, { travelerId: "adult-2", fullName: "Traveler Two", passengerCategory: "adult" }];
    await current.save();
    await acceptDraftPriceChangeService({ draftId: draft._id, userId: owner, accepted: true, pricingFingerprint: current.priceChangeConsent.pricingFingerprint });
    const payment = await PaymentTransaction.create({ draftBooking: draft._id, user: owner, methodCode: "MADA", amount: current.pricing.total, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: current.pricing.total, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    const hold = await createInventoryHoldService({ idempotencyKey: `trip-cart:${draft._id}`, draftBooking: draft._id, paymentTransaction: payment._id, inventoryReservations: requirements.inventoryReservations });
    const converted = await convertDraftToBooking({ draftId: draft._id, userId: owner, inventoryHoldId: hold._id, paymentData: { paymentTransactionId: payment._id, currency: "SAR", paymentMethod: "MADA" } });
    assert.equal(String(converted.booking.bookingItems.trip.departureId), String(departure._id));
    assert.equal(converted.booking.bookingItems.trip.price, 300);
    assert.equal(converted.booking.bookingItems.extraServices.length, 2);
    assert.equal(converted.booking.pricing.total, current.pricing.total);
    assert.equal((await InventoryHold.findById(hold._id)).status, "committed");
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "FLIGHT_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "trip-test", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const configuration = await PaymentConfiguration.create({ sectionCode: "FLIGHT_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    const paymentDraft = await DraftBooking.create({ user: owner, status: "draft", customer: { name: "Test", phone: "0500000000" } });
    const cart = await updateDraftCartService({ draftId: paymentDraft._id, userId: owner, expectedVersion: paymentDraft.__v, travelersCount: 1, items });
    await acceptDraftPriceChangeService({ draftId: cart._id, userId: owner, accepted: true, pricingFingerprint: cart.priceChangeConsent.pricingFingerprint });
    const policyDraft = await DraftBooking.findById(cart._id);
    const policy = await buildPublicPolicyContract(policyDraft);
    await acceptDraftTermsService({ draftId: cart._id, userId: owner, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(policyDraft) });
    const paymentOptions = { draftId: cart._id, userId: owner, configurationId: configuration._id, sectionCode: "FLIGHT_BOOKING", paymentMethodCode: "CASH" };
    const results = await Promise.allSettled([initializePublicPaymentService(paymentOptions), initializePublicPaymentService(paymentOptions)]);
    assert.ok(results.some((result) => result.status === "fulfilled"));
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: cart._id }), 1);
    const paymentHolds = await InventoryHold.find({ draftBooking: cart._id, status: "held" }).lean();
    assert.equal(paymentHolds.length, 1);
    assert.equal((await Inventory.findOne({ inventoryType: "tripDeparture", itemId: departure._id }).lean()).reserved, 3);
  } finally { await mongoose.disconnect(); await replica.stop(); }
});

test("replica set: accommodation cart retains room and prices every extra service", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_hotel_cart_${Date.now()}_${process.pid}` });
    const owner = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const tax = { tax: { enabled: true, rate: 15, inclusive: false } };
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 6, pricing: { basePrice: 300, currency: "SAR" }, pricingPolicy: tax, isActive: true });
    const services = await ExtraService.create([100, 200].map((amount, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, descriptionAr: "خدمة", descriptionEn: "Service", pricing: { basePrice: amount, currency: "SAR" }, pricingPolicy: tax, isAlwaysAvailable: false })));
    for (const day of [1, 2]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, day), total: 6, reserved: 0, blocked: 0, available: 6, isActive: true });
    const extraDraft = await DraftBooking.create({ user: owner, status: "draft" });
    const extras = await updateDraftCartService({ draftId: extraDraft._id, userId: owner, expectedVersion: extraDraft.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id })) });
    const combined = await updateDraftCartService({ draftId: extraDraft._id, userId: owner, expectedVersion: extras.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [...services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id })), { type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } }] });
    assert.equal(String(combined._id), String(extraDraft._id));
    assert.equal(String(combined.hotel.roomTypeId), String(room._id));
    assert.deepEqual(combined.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
    assert.equal(combined.priceChangeConsent.acceptedAt, null);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: extraDraft._id }), 0);
    const draft = await DraftBooking.create({ user: owner, status: "draft", bookingContext: "SERVICE", serviceType: "ACCOMMODATION", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: room._id, checkIn: new Date("2035-01-01"), checkOut: new Date("2035-01-03"), nights: 2, roomsCount: 1, adults: 1 }, data: { selectedProducts: [{ type: "room", productId: room._id }] } });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    const result = await updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: draft.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [{ type: "ROOM_TYPE", productId: room._id }, ...services.map((service) => ({ type: "EXTRA_SERVICE", productId: service._id, price: 1 }))] });
    assert.deepEqual(result.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
    assert.equal(result.pricing.subtotal, 900);
    assert.equal(result.pricing.taxAmount, 135);
    assert.equal(result.pricing.total, 1035);
    assert.equal(result.priceChangeConsent.previousPricing.subtotal, 600);
    assert.equal(result.priceChangeConsent.acceptedAt, null);
    const requirements = buildInventoryRequirementsFromDraft({ draft: result });
    assert.equal(requirements.inventoryReservations.length, 3);
    assert.deepEqual(requirements.inventoryReservations.map((item) => String(item.itemId)), [room, ...services].map((item) => String(item._id)));
    assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id }), 0);
    await assert.rejects(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: draft.__v, travelersCount: 1, items: [] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    await assert.rejects(() => updateDraftCartService({ draftId: draft._id, userId: owner, expectedVersion: result.__v, travelersCount: 1, items: [{ type: "ROOM_TYPE", productId: new mongoose.Types.ObjectId() }] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    await assert.rejects(() => acceptDraftPriceChangeService({ draftId: draft._id, userId: owner, accepted: true, pricingFingerprint: "old" }), ({ code }) => code === "PRICE_CHANGED");
    await acceptDraftPriceChangeService({ draftId: draft._id, userId: owner, accepted: true, pricingFingerprint: result.priceChangeConsent.pricingFingerprint });
    const accepted = await DraftBooking.findById(draft._id);
    assert.ok(accepted.priceChangeConsent.acceptedAt);
    for (const resource of requirements.inventoryReservations.filter((item) => String(item.itemId) !== String(room._id))) {
      for (const day of [1, 2]) await Inventory.create({ inventoryType: resource.inventoryType, itemId: resource.itemId, date: new Date(2035, 0, day), total: 6, reserved: 0, blocked: 0, available: 6, isActive: true });
    }
    const payment = await PaymentTransaction.create({ draftBooking: draft._id, user: owner, methodCode: "MADA", amount: accepted.pricing.total, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: accepted.pricing.total, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    const hold = await createInventoryHoldService({ idempotencyKey: `mixed:${draft._id}`, draftBooking: draft._id, paymentTransaction: payment._id, inventoryReservations: requirements.inventoryReservations });
    const convert = () => convertDraftToBooking({ draftId: draft._id, userId: owner, inventoryHoldId: hold._id, paymentData: { paymentTransactionId: payment._id, paidAmount: accepted.pricing.total, currency: "SAR", paymentMethod: "MADA" } });
    const converted = await convert();
    const stored = await Booking.findById(converted.booking._id).lean();
    assert.equal(String(stored.bookingItems.room.roomTypeId), String(room._id));
    assert.deepEqual(stored.bookingItems.extraServices.map((item) => String(item.extraServiceId)), services.map((item) => String(item._id)));
    assert.equal(stored.pricing.lines.length, 3);
    assert.equal(stored.pricing.subtotal, accepted.pricing.subtotal);
    assert.equal(stored.pricing.taxAmount, accepted.pricing.taxAmount);
    assert.equal(stored.pricing.total, accepted.pricing.total);
    assert.equal((await InventoryHold.findById(hold._id)).status, "committed");
    assert.equal(await Inventory.countDocuments({ itemId: { $in: [room._id, ...services.map((item) => item._id)] }, reserved: 1, available: 5 }), 6);
    const reused = await convert();
    assert.equal(String(reused.booking._id), String(stored._id));
    assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id }), 1);
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

test("replica set: external flight offer joins hotel and extras with authoritative revalidation", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_external_flight_cart_${Date.now()}_${process.pid}` });
    const owner = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "جدة", en: "Jeddah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 4, pricing: { basePrice: 300, currency: "SAR" }, isActive: true });
    const extra = await ExtraService.create({ nameAr: "خدمة", nameEn: "Extra", pricing: { basePrice: 50, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
    for (const day of [1, 2]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2099, 0, day), total: 4, reserved: 0, blocked: 0, available: 4, isActive: true });
    const offer = {
      offerId: "off_cart_1",
      offerRequestId: "orq_cart_1",
      expiresAt: "2098-12-01T00:00:00.000Z",
      origin: { code: "JED" },
      destination: { code: "CAI" },
      pricing: { total: 420, currency: "SAR" },
      passengers: {
        count: 1,
        items: [{ providerPassengerId: "pas_adult_1", category: "adult" }],
      },
      slices: [{
        id: "slice_cart_1",
        origin: { code: "JED" },
        destination: { code: "CAI" },
        segmentIds: ["seg_cart_1"],
      }],
      segments: [{
        id: "seg_cart_1",
        origin: { code: "JED" },
        destination: { code: "CAI" },
        departureAt: "2099-01-01T08:00:00.000Z",
        arrivalAt: "2099-01-01T10:00:00.000Z",
        marketingCarrier: { iataCode: "XY", name: "Example Air" },
        flightNumber: "101",
      }],
      supportedIdentityDocumentTypes: [],
      paymentRequirements: {},
    };
    let flightOfferValidationCount = 0;
    const flightOfferDependencies = {
      getOffer: async ({ offerId }) => {
        assert.equal(offerId, offer.offerId);
        flightOfferValidationCount += 1;
        return structuredClone(offer);
      },
    };
    const draft = await DraftBooking.create({
      user: owner,
      status: "draft",
      travelers: [{
        travelerId: "adult-1",
        passengerCategory: "adult",
        givenName: "Ali",
        familyName: "Saleh",
        birthDate: new Date("1990-01-02"),
        gender: "male",
        email: "ali@example.test",
        phoneNumber: "+966500000001",
      }],
    });
    const expected = {
      route: { origin: "JED", destination: "CAI" },
      pricing: offer.pricing,
      passengers: { adults: 1, children: 0, infants: 0, total: 1 },
    };
    const cartInput = {
      draftId: draft._id,
      userId: owner,
      expectedVersion: draft.__v,
      travelersCount: 1,
      startDate: "2099-01-01",
      endDate: "2099-01-03",
      items: [
        { type: "FLIGHT_OFFER", offerId: offer.offerId, expected },
        {
          type: "ROOM_TYPE",
          productId: room._id,
          hotel: {
            checkIn: "2099-01-01",
            checkOut: "2099-01-03",
            roomsCount: 1,
            adults: 1,
            children: 0,
          },
        },
        { type: "EXTRA_SERVICE", productId: extra._id },
      ],
    };
    const combined = await updateDraftCartService(
      cartInput,
      { flightOfferDependencies },
    );
    assert.equal(combined.serviceType, "FLIGHT");
    assert.equal(combined.trip.source, "API");
    assert.equal(combined.trip.departureId, null);
    assert.equal(combined.trip.external.offerId, offer.offerId);
    assert.equal(String(combined.hotel.roomTypeId), String(room._id));
    assert.deepEqual(combined.pricing.lines.map((line) => line.sourceType), [
      "EXTERNAL_FLIGHT",
      "ROOM_TYPE",
      "EXTRA_SERVICE",
    ]);
    assert.equal(
      combined.pricing.subtotal,
      combined.pricing.lines.reduce((total, line) => total + line.subtotal, 0),
    );
    assert.equal(combined.pricing.lines[0].subtotal, 420);
    assert.equal(combined.priceChangeConsent.acceptedAt, null);
    assert.equal(flightOfferValidationCount, 1);
    const refreshed = await updateDraftCartService(
      {
        ...cartInput,
        expectedVersion: combined.__v,
        items: cartInput.items.filter((item) => item.type !== "FLIGHT_OFFER"),
      },
      { flightOfferDependencies },
    );
    assert.equal(flightOfferValidationCount, 2);
    assert.equal(refreshed.trip.external.offerId, offer.offerId);
    assert.equal(refreshed.pricing.total, combined.pricing.total);
    await assertDraftAccommodationAvailable(refreshed);
    await Inventory.updateMany(
      { inventoryType: "roomType", itemId: room._id },
      { $set: { available: 0 } },
    );
    await assert.rejects(
      () => assertDraftAccommodationAvailable(refreshed),
      ({ code }) => code === "ACCOMMODATION_NOT_AVAILABLE",
    );

    const requirements = buildInventoryRequirementsFromDraft({ draft: combined });
    assert.deepEqual(
      requirements.inventoryReservations.map((reservation) => String(reservation.itemId)),
      [String(room._id)],
    );
    const orderInput = await buildExternalFlightOrderInput({
      draft: combined,
      payment: { orderType: "instant" },
    }, {
      revalidation: { getOffer: async () => structuredClone(offer) },
    });
    assert.equal(orderInput.offer.offerId, offer.offerId);
    assert.equal(orderInput.offer.pricing.total, 420);
    await assert.rejects(
      () => buildExternalFlightOrderInput({
        draft: combined,
        payment: { orderType: "instant" },
      }, {
        revalidation: {
          getOffer: async () => ({
            ...structuredClone(offer),
            pricing: { total: 450, currency: "SAR" },
          }),
        },
      }),
      ({ code }) => code === "EXTERNAL_FLIGHT_PRICE_CHANGED",
    );
    await assert.rejects(
      () => buildExternalFlightOrderInput({
        draft: combined,
        payment: { orderType: "instant" },
      }, {
        revalidation: { getOffer: async () => { throw new Error("unavailable"); } },
      }),
      ({ code }) => code === "EXTERNAL_FLIGHT_UNAVAILABLE",
    );

    const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft: combined });
    const bookingItems = buildBookingItemsFromDraft(
      combined,
      orderInput.snapshot,
      null,
      snapshots,
    );
    const booking = await Booking.create({
      bookingNumber: "EXTERNAL-FLIGHT-CART-TEST",
      user: owner,
      bookingContext: "SERVICE",
      pricing: combined.pricing,
      bookingItems,
    });
    assert.equal(String(booking.bookingItems.room.roomTypeId), String(room._id));
    assert.equal(booking.bookingItems.trip.source, "API");
    assert.equal(booking.bookingItems.trip.external.offerId, offer.offerId);
    assert.equal(booking.bookingItems.extraServices.length, 1);
    assert.equal(booking.pricing.total, combined.pricing.total);
    await acceptDraftPriceChangeService({
      draftId: combined._id,
      userId: owner,
      accepted: true,
      pricingFingerprint: combined.priceChangeConsent.pricingFingerprint,
    });
    assert.ok((await DraftBooking.findById(combined._id)).priceChangeConsent.acceptedAt);
    await assert.rejects(
      () => updateDraftCartService(cartInput, { flightOfferDependencies }),
      ({ code }) => code === "DRAFT_CONCURRENT_UPDATE",
    );
    await t.test("replace and remove a saved external offer atomically", async () => {
      await Inventory.updateMany({ inventoryType: "roomType", itemId: room._id }, { $set: { available: 4 } });
      const latest = await DraftBooking.findById(combined._id);
      const alternate = { ...structuredClone(offer), offerId: "off_cart_2", pricing: { total: 470, currency: "SAR" } };
      const validateAlternate = { getOffer: async ({ offerId }) => { assert.equal(offerId, alternate.offerId); return structuredClone(alternate); } };
      const input = { draftId: latest._id, userId: owner, expectedVersion: latest.__v, travelersCount: 1, startDate: "2099-01-01", endDate: "2099-01-03", removeComponents: ["FLIGHT_OFFER"], items: [{ type: "FLIGHT_OFFER", offerId: alternate.offerId, expected: { ...expected, pricing: alternate.pricing } }, { type: "EXTRA_SERVICE", productId: extra._id }] };
      await assert.rejects(() => updateDraftCartService(input, { flightOfferDependencies: { getOffer: async () => ({ ...alternate, pricing: { total: 500, currency: "SAR" } }) } }), ({ code }) => code === "EXTERNAL_FLIGHT_PRICE_CHANGED");
      const unchanged = await DraftBooking.findById(latest._id);
      assert.equal(unchanged.__v, latest.__v);
      assert.equal(unchanged.trip.external.offerId, offer.offerId);
      const replaced = await updateDraftCartService(input, { flightOfferDependencies: validateAlternate });
      assert.equal(replaced.trip.external.offerId, alternate.offerId);
      assert.equal(replaced.pricing.lines.find((line) => line.sourceType === "EXTERNAL_FLIGHT").total, 470);
      assert.equal(replaced.priceChangeConsent.acceptedAt, null);
      assert.equal(String(replaced.hotel.roomTypeId), String(room._id));
      await assert.rejects(() => updateDraftCartService(input, { flightOfferDependencies: validateAlternate }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
      const removed = await updateDraftCartService({ ...input, expectedVersion: replaced.__v, items: [{ type: "EXTRA_SERVICE", productId: extra._id }] }, { flightOfferDependencies: { getOffer: () => { throw new Error("removed offer must not be revalidated"); } } });
      assert.equal(removed.trip, null);
      assert.equal(removed.serviceType, "ACCOMMODATION");
      assert.deepEqual(removed.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "EXTRA_SERVICE"]);
      assert.equal(removed.priceChangeConsent.acceptedAt, null);
    });
    await t.test("a new external flight creates stable traveler identifiers", async () => {
      const empty = await DraftBooking.create({ user: owner, status: "draft" });
      const withFlight = await updateDraftCartService({ draftId: empty._id, userId: owner, expectedVersion: empty.__v, travelersCount: 1, items: [{ type: "FLIGHT_OFFER", offerId: offer.offerId, expected }] }, { flightOfferDependencies });
      assert.equal(withFlight.travelers.length, 1);
      assert.ok(withFlight.travelers[0].travelerId);
      const id = withFlight.travelers[0].travelerId;
      const refreshed = await updateDraftCartService({ draftId: empty._id, userId: owner, expectedVersion: withFlight.__v, travelersCount: 1, items: [] }, { flightOfferDependencies });
      assert.equal(refreshed.travelers[0].travelerId, id);
    });
  } finally {
    if (mongoose.connection.readyState) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
    await replica.stop();
  }
});

test("replica set: hotel, manual trip and extras remain aligned in both orders", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_mixed_cart_${Date.now()}_${process.pid}` });
    await Promise.all([Inventory.init(), InventoryHold.init(), PaymentTransaction.init(), Booking.init()]);
    const owner = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 8, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const trip = await Trip.create({ nameAr: "رحلة", nameEn: "Trip", type: "LAND", subtype: "TOUR", source: "MANUAL", pricing: { basePrice: 150 }, createdBy: owner, isActive: true });
    const departure = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2035, 0, 2, 12), status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    const external = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2035, 0, 3, 12), status: "SCHEDULED", source: "API", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    for (const day of [1, 2]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, day), total: 8, available: 8, isActive: true });
    await Inventory.create({ inventoryType: "tripDeparture", itemId: departure._id, date: new Date(2035, 0, 2), total: 8, available: 8, isActive: true });
    const extras = await ExtraService.create([50, 75].map((amount, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, pricing: { basePrice: amount, currency: "SAR" }, isAlwaysAvailable: true, isActive: true })));
    const roomItem = { type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } };
    const tripItem = { type: "TRIP_DEPARTURE", productId: departure._id, tripId: trip._id };
    const extraItems = extras.map((extra) => ({ type: "EXTRA_SERVICE", productId: extra._id }));
    const drafts = [];
    for (const [first, second] of [[roomItem, tripItem], [tripItem, roomItem]]) {
      const initial = await DraftBooking.create({ user: owner, status: "draft", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
      const common = { draftId: initial._id, userId: owner, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
      const firstSave = await updateDraftCartService({ ...common, expectedVersion: initial.__v, items: [first, ...extraItems] });
      if (first.type === "ROOM_TYPE") await assert.rejects(() => updateDraftCartService({ ...common, expectedVersion: firstSave.__v, items: [{ type: "TRIP_DEPARTURE", productId: external._id, tripId: trip._id }, ...extraItems] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
      const combined = await updateDraftCartService({ ...common, expectedVersion: firstSave.__v, items: [second, ...extraItems] });
      await assert.rejects(() => updateDraftCartService({ ...common, expectedVersion: combined.__v, items: [roomItem, roomItem, ...extraItems] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
      await assert.rejects(() => updateDraftCartService({ ...common, expectedVersion: combined.__v, items: [tripItem, tripItem, ...extraItems] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
      assert.deepEqual(combined.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
      assert.equal(combined.pricing.subtotal, 475);
      assert.equal(combined.priceChangeConsent.acceptedAt, null);
      assert.deepEqual(buildInventoryRequirementsFromDraft({ draft: combined }).inventoryReservations.map((item) => String(item.itemId)), [room, departure].map((item) => String(item._id)));
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id }), 0);
      await assert.rejects(() => updateDraftCartService({ ...common, expectedVersion: firstSave.__v, items: [second, ...extraItems] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: owner, accepted: true, pricingFingerprint: combined.priceChangeConsent.pricingFingerprint });
      drafts.push(await DraftBooking.findById(initial._id));
    }
    await t.test("legacy and current selections preserve pricing, fingerprint, inventory and booking items", async () => {
      const current = drafts[0].toObject();
      const legacy = drafts[0].toObject();
      legacy.data.selectedProductsList = legacy.data.selectedProducts;
      delete legacy.data.selectedProducts;
      const currentQuote = await buildAuthoritativeDraftQuote({ draft: current });
      const repeatedQuote = await buildAuthoritativeDraftQuote({ draft: current });
      const legacyQuote = await buildAuthoritativeDraftQuote({ draft: legacy });
      assert.equal(quoteFingerprint(currentQuote), quoteFingerprint(repeatedQuote));
      assert.equal(quoteFingerprint(currentQuote), quoteFingerprint(legacyQuote));
      assert.deepEqual(currentQuote.lines.map((line) => line.sourceType), ["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
      current.pricing = currentQuote;
      legacy.pricing = legacyQuote;
      assert.deepEqual(buildInventoryRequirementsFromDraft({ draft: current }), buildInventoryRequirementsFromDraft({ draft: legacy }));
      const currentExtras = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft: current });
      const legacyExtras = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft: legacy });
      assert.deepEqual(buildBookingItemsFromDraft(current, null, null, currentExtras), buildBookingItemsFromDraft(legacy, null, null, legacyExtras));
    });
    await t.test("read projection preserves legacy and current drafts without mutation", async () => {
      const project = (draft) => {
        const selections = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
        const selectionSource = draft.data?.selectedProducts ? "data.selectedProducts" : "data.selectedProductsList";
        return (draft.pricing?.lines || []).map((line) => {
          const identity = String(line.sourceId);
          const selection = selections.find((item) => String(item.departureId || item.roomTypeId || item.refId || item.productId || item._id || "") === identity);
          const details = line.sourceType === "ROOM_TYPE" ? draft.hotel : line.sourceType === "TRIP_DEPARTURE" ? draft.trip : selection;
          const source = line.sourceType === "ROOM_TYPE" ? "hotel" : line.sourceType === "TRIP_DEPARTURE" && draft.trip?.departureId ? "trip" : selectionSource;
          const dateRange = line.sourceType === "ROOM_TYPE" ? { startDate: draft.hotel?.checkIn, endDate: draft.hotel?.checkOut } : line.sourceType === "TRIP_DEPARTURE" ? { startDate: draft.trip?.departureAt, endDate: draft.trip?.arrivalAt } : { startDate: draft.data?.searchCriteria?.startDate, endDate: draft.data?.searchCriteria?.endDate };
          return { type: line.sourceType, identity, quantity: line.quantity, dateRange, typeSpecificData: JSON.parse(JSON.stringify(details || {})), source };
        });
      };
      const current = JSON.parse(JSON.stringify(drafts[0].toObject()));
      const legacy = JSON.parse(JSON.stringify(current));
      legacy.data.selectedProductsList = legacy.data.selectedProducts;
      delete legacy.data.selectedProducts;
      const currentBefore = JSON.stringify(current);
      const legacyBefore = JSON.stringify(legacy);
      const fingerprint = quoteFingerprint(current.pricing);
      const currentProjection = project(current);
      const legacyProjection = project(legacy);
      assert.deepEqual(currentProjection.map(({ source, ...item }) => item), legacyProjection.map(({ source, ...item }) => item));
      assert.deepEqual(currentProjection.map((item) => item.type), current.pricing.lines.map((line) => line.sourceType));
      assert.deepEqual(currentProjection.map((item) => item.identity), [String(room._id), String(departure._id), ...extras.map((extra) => String(extra._id))]);
      assert.equal(new Set(currentProjection.map((item) => `${item.type}:${item.identity}`)).size, 4);
      assert.equal(currentProjection[0].typeSpecificData.roomTypeId, String(room._id));
      assert.equal(currentProjection[1].typeSpecificData.tripId, String(trip._id));
      assert.equal(legacyProjection[2].source, "data.selectedProductsList");
      assert.equal(quoteFingerprint(current.pricing), fingerprint);
      assert.deepEqual(current.priceChangeConsent, legacy.priceChangeConsent);
      assert.equal(JSON.stringify(current), currentBefore);
      assert.equal(JSON.stringify(legacy), legacyBefore);
    });
    await t.test("experimental projection retains unpriced selections and reports ambiguous representations", async () => {
      const project = (draft) => {
        const items = new Map();
        const conflicts = [];
        const aliases = { room: "ROOM_TYPE", rooms: "ROOM_TYPE", roomtype: "ROOM_TYPE", hotel: "ROOM_TYPE", trip: "TRIP_DEPARTURE", trips: "TRIP_DEPARTURE", flight: "TRIP_DEPARTURE", ticket: "TRIP_DEPARTURE", extras: "EXTRA_SERVICE", extraservice: "EXTRA_SERVICE", extraservices: "EXTRA_SERVICE" };
        const add = (type, identity, source, data) => {
          if (!type || !identity) { conflicts.push({ code: "UNIDENTIFIED_SELECTION", source, data }); return; }
          const key = `${type}:${identity}`;
          const previous = items.get(key);
          if (previous) {
            if (previous.sources.includes(source)) conflicts.push({ code: "DUPLICATE_SELECTION", key, source });
            if (previous.selection && source.startsWith("data.") && previous.selection.quantity != null && data.quantity != null && previous.selection.quantity !== data.quantity) conflicts.push({ code: "CONFLICTING_SELECTION", key, sources: [...previous.sources, source] });
            if (source.startsWith("data.") && !previous.selection) previous.selection = data;
            previous.sources.push(source);
          } else items.set(key, { type, identity: String(identity), sources: [source], selection: source.startsWith("data.") ? data : null, details: data });
        };
        if (draft.hotel?.roomTypeId) add("ROOM_TYPE", draft.hotel.roomTypeId, "hotel", draft.hotel);
        if (draft.trip?.departureId) add("TRIP_DEPARTURE", draft.trip.departureId, "trip", draft.trip);
        for (const field of ["selectedProducts", "selectedProductsList"]) {
          const selected = draft.data?.[field];
          if (selected == null) continue;
          if (!Array.isArray(selected)) { conflicts.push({ code: "INVALID_SELECTION_ARRAY", source: `data.${field}` }); continue; }
          for (const item of selected) {
            const key = String(item.category || item.type || item.productType || item.serviceType || "").replace(/[^a-z]/gi, "").toLowerCase();
            add(aliases[key], item.departureId || item.roomTypeId || item.refId || item.productId || item._id || item.id, `data.${field}`, item);
          }
        }
        const current = draft.data?.selectedProducts;
        const legacy = draft.data?.selectedProductsList;
        for (const type of ["ROOM_TYPE", "TRIP_DEPARTURE"]) if ([...items.values()].filter((item) => item.type === type).length > 1) conflicts.push({ code: "MULTIPLE_SINGLETONS", type });
        if (Array.isArray(current) && Array.isArray(legacy)) {
          const ids = (list) => list.map((item) => `${aliases[String(item.category || item.type || "").replace(/[^a-z]/gi, "").toLowerCase()] || "UNKNOWN"}:${String(item.departureId || item.roomTypeId || item.refId || item.productId || item._id || item.id || "")}`);
          if (JSON.stringify(ids(current)) !== JSON.stringify(ids(legacy))) conflicts.push({ code: "CONFLICTING_SELECTION_ARRAYS", sources: ["data.selectedProducts", "data.selectedProductsList"] });
        }
        const ordered = [];
        for (const line of draft.pricing?.lines || []) {
          const key = `${line.sourceType}:${String(line.sourceId)}`;
          const item = items.get(key);
          if (!item) { conflicts.push({ code: "PRICING_WITHOUT_SELECTION", key }); continue; }
          if (item.pricing) { conflicts.push({ code: "DUPLICATE_PRICING_LINE", key }); continue; }
          item.pricing = { quantity: line.quantity, subtotal: line.subtotal, total: line.total };
          ordered.push(item);
        }
        for (const item of items.values()) if (!item.pricing) ordered.push(item);
        return { items: ordered.map((item) => ({ ...item, priced: Boolean(item.pricing) })), conflicts };
      };
      const current = JSON.parse(JSON.stringify(drafts[0].toObject()));
      const unpricedId = String(new mongoose.Types.ObjectId());
      const legacyOnlyId = String(new mongoose.Types.ObjectId());
      current.data.selectedProducts.push({ type: "extraService", productId: unpricedId, quantity: 2 });
      current.data.selectedProductsList = current.data.selectedProducts.map((item) => ({ ...item }));
      current.data.selectedProductsList.push({ type: "extraService", productId: legacyOnlyId });
      current.data.selectedProductsList.find((item) => item.productId === unpricedId).quantity = 3;
      const before = JSON.stringify(current);
      const fingerprint = quoteFingerprint(current.pricing);
      const consent = JSON.stringify(current.priceChangeConsent);
      const result = project(current);
      assert.deepEqual(result.items.slice(0, 4).map((item) => `${item.type}:${item.identity}`), current.pricing.lines.map((line) => `${line.sourceType}:${line.sourceId}`));
      assert.equal(new Set(result.items.map((item) => `${item.type}:${item.identity}`)).size, 6);
      assert.equal(result.items.find((item) => item.identity === unpricedId).priced, false);
      assert.equal(result.items.find((item) => item.identity === legacyOnlyId).priced, false);
      assert.ok(result.conflicts.some((item) => item.code === "CONFLICTING_SELECTION_ARRAYS"));
      assert.ok(result.conflicts.some((item) => item.code === "CONFLICTING_SELECTION"));
      assert.equal(JSON.stringify(current), before);
      assert.equal(quoteFingerprint(current.pricing), fingerprint);
      assert.equal(JSON.stringify(current.priceChangeConsent), consent);
      const identical = JSON.parse(before);
      identical.data.selectedProductsList = identical.data.selectedProducts.map((item) => ({ ...item }));
      const identicalResult = project(identical);
      assert.equal(identicalResult.conflicts.length, 0);
      assert.equal(identicalResult.items.find((item) => item.identity === unpricedId).sources.length, 2);
      const emptyCurrent = JSON.parse(before);
      emptyCurrent.data.selectedProducts = [];
      assert.ok(project(emptyCurrent).conflicts.some((item) => item.code === "CONFLICTING_SELECTION_ARRAYS"));
      assert.ok(project(emptyCurrent).items.some((item) => item.identity === legacyOnlyId));
      const duplicate = JSON.parse(before);
      duplicate.data.selectedProducts.push({ ...duplicate.data.selectedProducts[1] });
      assert.ok(project(duplicate).conflicts.some((item) => item.code === "DUPLICATE_SELECTION"));
    });
    await t.test("historical room and flight representations retain fields and report execution conflicts", async () => {
      const current = JSON.parse(JSON.stringify(drafts[0].toObject()));
      const roomId = String(room._id);
      const departureId = String(departure._id);
      const tripId = String(trip._id);
      const legacy = {
        ...current,
        data: { ...current.data, selectedProducts: [
          { type: "ROOM_TYPE", productId: roomId, quantity: current.hotel.roomsCount, unitPrice: 1, total: 1 },
          { type: "flight", _id: departureId, tripId, departureId, departureAt: current.trip.departureAt },
          ...current.data.selectedProducts.filter((item) => item.type === "extraService"),
        ] },
      };
      const before = JSON.stringify(legacy);
      const fingerprint = quoteFingerprint(legacy.pricing);
      const consent = JSON.stringify(legacy.priceChangeConsent);
      const report = (draft) => {
        const observations = [];
        const conflicts = [];
        const missing = [];
        const fields = {
          ROOM_TYPE: ["hotelId", "roomTypeId", "checkIn", "checkOut", "roomsCount", "adults", "children", "mealPlan"],
          TRIP_DEPARTURE: ["tripId", "departureId", "departureAt", "arrivalAt", "source", "quantity", "chargeType"],
          EXTRA_SERVICE: ["quantity", "chargeType", "startDate", "endDate"],
        };
        const compare = (type, snapshot, selection) => {
          for (const field of fields[type]) {
            const left = snapshot?.[field];
            const right = selection?.[field];
            if (left == null || right == null) {
              if (left == null && right == null) missing.push({ type, field });
            } else if (String(left) !== String(right)) conflicts.push({ type, field, left, right });
            else observations.push({ type, field });
          }
        };
        const selected = draft.data.selectedProducts;
        const selectedRoom = selected.find((item) => item.type === "ROOM_TYPE");
        const selectedTrip = selected.find((item) => item.type === "flight");
        compare("ROOM_TYPE", draft.hotel, { ...selectedRoom, roomTypeId: selectedRoom?.productId, roomsCount: selectedRoom?.quantity });
        compare("TRIP_DEPARTURE", draft.trip, selectedTrip);
        for (const item of selected.filter((entry) => entry.type === "extraService")) compare("EXTRA_SERVICE", draft.data.searchCriteria, item);
        return { observations, conflicts, missing, rawSelections: selected.map((item) => ({ ...item })), lines: draft.pricing.lines.map((line) => ({ ...line })) };
      };
      const equivalent = report(legacy);
      assert.equal(equivalent.conflicts.length, 0);
      assert.ok(equivalent.observations.some((item) => item.type === "TRIP_DEPARTURE" && item.field === "tripId"));
      assert.equal(equivalent.rawSelections[0].unitPrice, 1);
      assert.notEqual(equivalent.lines.find((line) => line.sourceType === "ROOM_TYPE").unitPrice, 1);
      assert.ok(equivalent.missing.some((item) => item.type === "EXTRA_SERVICE" && item.field === "chargeType"));
      const conflict = JSON.parse(before);
      conflict.data.selectedProducts[0].quantity += 1;
      conflict.data.selectedProducts[1].tripId = String(new mongoose.Types.ObjectId());
      conflict.data.selectedProducts[1].departureAt = "2030-01-01T00:00:00.000Z";
      const conflictingReport = report(conflict);
      assert.deepEqual(conflictingReport.conflicts.map((item) => item.field).sort(), ["departureAt", "roomsCount", "tripId"]);
      assert.equal(conflictingReport.rawSelections[1].tripId, conflict.data.selectedProducts[1].tripId);
      assert.equal(quoteFingerprint(legacy.pricing), fingerprint);
      assert.equal(JSON.stringify(legacy.priceChangeConsent), consent);
      assert.equal(JSON.stringify(legacy), before);
    });
    await t.test("cart deletion retains hotel and trip while removing extras", async () => {
      const initial = await DraftBooking.create({ user: owner, status: "draft" });
      const common = { draftId: initial._id, userId: owner, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
      const combined = await updateDraftCartService({ ...common, expectedVersion: initial.__v, items: [roomItem, tripItem, ...extraItems] });
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: owner, accepted: true, pricingFingerprint: combined.priceChangeConsent.pricingFingerprint });
      const accepted = await DraftBooking.findById(initial._id);
      const unchanged = await updateDraftCartService({ ...common, expectedVersion: accepted.__v, items: [roomItem, tripItem, ...extraItems] });
      assert.equal(unchanged.priceChangeConsent.pricingFingerprint, combined.priceChangeConsent.pricingFingerprint);
      assert.ok(unchanged.priceChangeConsent.acceptedAt);
      const removed = await updateDraftCartService({ ...common, expectedVersion: unchanged.__v, items: [] });
      assert.equal(String(removed.hotel.roomTypeId), String(room._id));
      assert.equal(String(removed.trip.departureId), String(departure._id));
      assert.deepEqual(removed.pricing.lines.map((line) => line.sourceType), ["ROOM_TYPE", "TRIP_DEPARTURE"]);
      await assert.rejects(updateDraftCartService({ ...common, expectedVersion: combined.__v, items: [] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
      await assert.rejects(updateDraftCartService({ ...common, expectedVersion: removed.__v, items: [{ type: "TRIP_DEPARTURE", productId: external._id, tripId: trip._id }] }), ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION");
    });
    await t.test("trip snapshot reads use the cart transaction session", async (sessionTest) => {
      const initial = await DraftBooking.create({ user: owner, status: "draft" });
      const original = mongoose.Query.prototype.exec;
      const observations = [];
      sessionTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if ([TripDeparture, Trip, Inventory].includes(this.model) && this.op === "findOne") observations.push({ model: this.model.modelName, session: Boolean(this.getOptions().session) });
        return original.apply(this, args);
      });
      await updateDraftCartService({ draftId: initial._id, userId: owner, expectedVersion: initial.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [tripItem] });
      sessionTest.mock.restoreAll();
      assert.ok(observations.some((entry) => entry.model === TripDeparture.modelName && entry.session));
      for (const model of [TripDeparture, Trip, Inventory]) assert.ok(observations.some((entry) => entry.model === model.modelName && entry.session), JSON.stringify(observations));
      assert.ok(observations.every((entry) => entry.session), JSON.stringify(observations));
      sessionTest.diagnostic(JSON.stringify(observations));
    });
    await t.test("trip snapshot and pricing retain the transaction snapshot during concurrent edits", async (raceTest) => {
      const initial = await DraftBooking.create({ user: owner, status: "draft" });
      const original = mongoose.Query.prototype.exec;
      let signal;
      let release;
      let intercepted = false;
      const paused = new Promise((resolve) => { signal = resolve; });
      const gate = new Promise((resolve) => { release = resolve; });
      raceTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!intercepted && this.model === Trip && this.op === "findOne" && this.getOptions().session && String(this.getFilter()._id) === String(trip._id)) {
          intercepted = true;
          signal();
          await gate;
        }
        return original.apply(this, args);
      });
      const pending = updateDraftCartService({ draftId: initial._id, userId: owner, expectedVersion: initial.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [tripItem] });
      await paused;
      try {
        await Trip.updateOne({ _id: trip._id }, { $set: { nameEn: "Concurrent edit" } });
        await TripDeparture.updateOne({ _id: departure._id }, { $set: { "pricing.basePrice": 250 } });
      } finally { release(); }
      const saved = await pending;
      raceTest.mock.restoreAll();
      assert.equal(saved.trip.nameEn, "Trip");
      assert.equal(saved.trip.unitPrice, 150);
      assert.equal(saved.pricing.lines.length, 1);
      assert.equal(saved.pricing.lines[0].unitPrice, 150);
      assert.equal(String(saved.trip.departureId), String(departure._id));
      await assert.rejects(updateDraftCartService({ draftId: initial._id, userId: owner, expectedVersion: initial.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [tripItem] }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
      await Trip.updateOne({ _id: trip._id }, { $set: { nameEn: "Trip" } });
      await TripDeparture.updateOne({ _id: departure._id }, { $set: { "pricing.basePrice": 150 } });
    });
    await t.test("MongoDB session keeps a stable trip snapshot during a concurrent edit", async () => {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const before = await Trip.findById(trip._id).session(session).lean();
          await Trip.updateOne({ _id: trip._id }, { $set: { nameEn: "Concurrent scoped edit" } });
          const scoped = await Trip.findById(trip._id).session(session).lean();
          const unscoped = await Trip.findById(trip._id).lean();
          assert.equal(scoped.nameEn, before.nameEn);
          assert.equal(unscoped.nameEn, "Concurrent scoped edit");
        });
      } finally {
        await session.endSession();
        await Trip.updateOne({ _id: trip._id }, { $set: { nameEn: "Trip" } });
      }
    });
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "mixed-test", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const configuration = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    await t.test("triple cart provider: both race outcomes", { timeout: 60000 }, async (raceTest) => {
      let requests = 0;
      const server = createServer((request, response) => {
        requests += 1;
        request.resume();
        request.on("end", () => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "checkout-test", result: { code: "000.200.100" } })));
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const previousEnvironment = process.env.NODE_ENV;
      process.env.NODE_ENV = "test";
      try {
        await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
        const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Mock", environment: "TEST", baseUrl: `http://127.0.0.1:${server.address().port}`, credentials: { entityId: "entity-test", accessToken: "token-test" }, supportedPaymentMethods: ["CARD"], isActive: true });
        const providerConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: provider._id, supportedCurrencies: ["SAR"], isActive: true });
        for (const cartWins of [true, false, "rollback"]) {
          const initial = await DraftBooking.create({ user: owner, status: "draft", customer: { name: "Test", email: "test@example.test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
          const common = { draftId: initial._id, userId: owner, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
          const combined = await updateDraftCartService({ ...common, expectedVersion: initial.__v, items: [roomItem, tripItem, ...extraItems] });
          await acceptDraftPriceChangeService({ draftId: initial._id, userId: owner, accepted: true, pricingFingerprint: combined.priceChangeConsent.pricingFingerprint });
          const accepted = await DraftBooking.findById(initial._id);
          const contract = await buildPublicPolicyContract(accepted);
          await acceptDraftTermsService({ draftId: initial._id, userId: owner, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(accepted) });
          const options = { draftId: initial._id, userId: owner, configurationId: providerConfig._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CARD" };
          if (cartWins === "rollback") {
            const beforeRequests = requests;
            const inventoryBefore = await Inventory.find({ itemId: { $in: [room._id, departure._id] } }).sort({ _id: 1 }).lean();
            raceTest.mock.method(PaymentTransaction, "create", async () => { throw new Error("TEST_PROVIDER_TRANSACTION_ROLLBACK"); });
            await assert.rejects(initializePublicPaymentService(options), /TEST_PROVIDER_TRANSACTION_ROLLBACK/);
            raceTest.mock.restoreAll();
            const inventoryAfter = await Inventory.find({ itemId: { $in: [room._id, departure._id] } }).sort({ _id: 1 }).lean();
            assert.deepEqual(inventoryAfter.map((item) => item.reserved), inventoryBefore.map((item) => item.reserved));
            assert.equal(requests, beforeRequests);
            assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
            assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
            assert.equal((await DraftBooking.findById(initial._id)).pricing.total, combined.pricing.total);
            continue;
          }
          const original = mongoose.Query.prototype.exec;
          let signal;
          let release;
          let intercepted = false;
          const paused = new Promise((resolve) => { signal = resolve; });
          const gate = new Promise((resolve) => { release = resolve; });
          raceTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
            const matches = cartWins ? this.op === "findOneAndUpdate" : this.op === "findOne" && this.getFilter().user;
            if (!intercepted && this.model === DraftBooking && matches && this.getOptions().session && String(this.getFilter()._id) === String(initial._id)) {
              intercepted = true;
              signal();
              await gate;
            }
            return original.apply(this, args);
          });
          const beforeRequests = requests;
          if (cartWins) {
            const pending = Promise.allSettled([initializePublicPaymentService(options)]);
            await paused;
            const current = await DraftBooking.findById(initial._id);
            let edited;
            try { edited = await updateDraftCartService({ ...common, expectedVersion: current.__v, items: [extraItems[0]] }); } finally { release(); }
            const [result] = await pending;
            assert.equal(result.status, "rejected");
            assert.ok(["DRAFT_CONCURRENT_UPDATE", "PRICE_CHANGED"].includes(result.reason.code), result.reason.code);
            assert.equal(edited.pricing.lines.length, 3);
            assert.equal(edited.priceChangeConsent.acceptedAt, null);
            assert.equal(requests, beforeRequests);
            assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
            assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
          } else {
            const current = await DraftBooking.findById(initial._id);
            const pending = Promise.allSettled([updateDraftCartService({ ...common, expectedVersion: current.__v, items: [extraItems[0]] })]);
            await paused;
            try { await initializePublicPaymentService(options); } finally { release(); }
            const [result] = await pending;
            assert.equal(result.status, "rejected");
            assert.ok(["DRAFT_CONCURRENT_UPDATE", "DRAFT_PAYMENT_IN_PROGRESS"].includes(result.reason.code), result.reason.code);
            const saved = await DraftBooking.findById(initial._id);
            assert.equal(saved.pricing.total, combined.pricing.total);
            assert.equal(saved.pricing.lines.length, 4);
            await initializePublicPaymentService(options);
            assert.equal(requests - beforeRequests, 1);
            assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 1);
            assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 1);
          }
          assert.equal(await Booking.countDocuments({ sourceDraft: initial._id }), 0);
          raceTest.mock.restoreAll();
        }
      } finally {
        process.env.NODE_ENV = previousEnvironment;
        await new Promise((resolve) => server.close(resolve));
      }
    });
    await t.test("triple cart advance balance: race, retry and rollback", { timeout: 60000 }, async (walletTest) => {
      const walletUser = await User.create({ email: `triple-wallet-${Date.now()}@example.test`, password: "test-password", role: "user" });
      await PaymentMethod.create({ code: "ADVANCE_BALANCE", nameAr: "رصيد", nameEn: "Balance", type: "offline" });
      const walletConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "ADVANCE_BALANCE", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true, advanceBalancePolicy: { customer: { enabled: true } } });
      await AdvanceBalanceAccount.create({ user: walletUser._id, currency: "SAR", availableAmount: 2000 });
      const initial = await DraftBooking.create({ user: walletUser._id, status: "draft", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
      const common = { draftId: initial._id, userId: walletUser._id, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
      const combined = await updateDraftCartService({ ...common, expectedVersion: initial.__v, items: [roomItem, tripItem, ...extraItems] });
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: walletUser._id, accepted: true, pricingFingerprint: combined.priceChangeConsent.pricingFingerprint });
      const pay = () => payDraftWithAdvanceBalanceService({ draftId: initial._id, userId: walletUser._id, configurationId: walletConfig._id, amount: 1, currency: "SAR" });
      const original = mongoose.Query.prototype.exec;
      let signal;
      let release;
      let intercepted = false;
      const paused = new Promise((resolve) => { signal = resolve; });
      const gate = new Promise((resolve) => { release = resolve; });
      walletTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!intercepted && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(initial._id)) {
          intercepted = true;
          signal();
          await gate;
        }
        return original.apply(this, args);
      });
      const pending = Promise.allSettled([pay()]);
      await paused;
      const current = await DraftBooking.findById(initial._id);
      let edited;
      try { edited = await updateDraftCartService({ ...common, expectedVersion: current.__v, items: [extraItems[0]] }); } finally { release(); }
      const [result] = await pending;
      walletTest.mock.restoreAll();
      assert.equal(result.status, "rejected");
      assert.ok(["DRAFT_CONCURRENT_UPDATE", "PRICE_CHANGED"].includes(result.reason.code), result.reason.code);
      assert.equal(edited.priceChangeConsent.acceptedAt, null);
      assert.equal((await AdvanceBalanceAccount.findOne({ user: walletUser._id })).availableAmount, 2000);
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: walletUser._id }), 0);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
      await assert.rejects(pay(), ({ code }) => code === "PRICE_CHANGED");
      const restoredCart = await updateDraftCartService({ ...common, expectedVersion: edited.__v, items: extraItems });
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: walletUser._id, accepted: true, pricingFingerprint: restoredCart.priceChangeConsent.pricingFingerprint });
      const inventoryBeforeRollback = await Inventory.find({ itemId: { $in: [room._id, departure._id] } }).sort({ _id: 1 }).lean();
      walletTest.mock.method(AdvanceBalanceLedger, "create", async () => { throw new Error("TEST_LEDGER_ROLLBACK"); });
      await assert.rejects(pay(), /TEST_LEDGER_ROLLBACK/);
      walletTest.mock.restoreAll();
      assert.equal((await AdvanceBalanceAccount.findOne({ user: walletUser._id })).availableAmount, 2000);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
      const inventoryAfterRollback = await Inventory.find({ itemId: { $in: [room._id, departure._id] } }).sort({ _id: 1 }).lean();
      assert.deepEqual(inventoryAfterRollback.map((item) => item.reserved), inventoryBeforeRollback.map((item) => item.reserved));
      const saved = await DraftBooking.findById(initial._id);
      const contract = await buildPublicPolicyContract(saved);
      await acceptDraftTermsService({ draftId: initial._id, userId: walletUser._id, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(saved) });
      const options = { draftId: initial._id, userId: walletUser._id, configurationId: walletConfig._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "ADVANCE_BALANCE" };
      const paid = await initializePublicPaymentService(options);
      const retry = await initializePublicPaymentService(options);
      assert.equal(String(paid.paymentTransactionId), String(retry.paymentTransactionId));
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: walletUser._id }), 1);
      assert.equal((await AdvanceBalanceAccount.findOne({ user: walletUser._id })).availableAmount, 2000 - restoredCart.pricing.total);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 1);
      assert.equal(await Booking.countDocuments({ sourceDraft: initial._id }), 1);
      assert.ok(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }) <= 1);
      const winningDraft = await DraftBooking.create({ user: walletUser._id, status: "draft", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
      const winningCommon = { ...common, draftId: winningDraft._id };
      const winningCart = await updateDraftCartService({ ...winningCommon, expectedVersion: winningDraft.__v, items: [roomItem, tripItem, ...extraItems] });
      await acceptDraftPriceChangeService({ draftId: winningDraft._id, userId: walletUser._id, accepted: true, pricingFingerprint: winningCart.priceChangeConsent.pricingFingerprint });
      const winningSaved = await DraftBooking.findById(winningDraft._id);
      const winningContract = await buildPublicPolicyContract(winningSaved);
      await acceptDraftTermsService({ draftId: winningDraft._id, userId: walletUser._id, accepted: true, locale: "en", termsVersion: winningContract.legalDocuments.terms.version, privacyVersion: winningContract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(winningSaved) });
      const beforeRace = await DraftBooking.findById(winningDraft._id);
      let notifyCart;
      let releaseCart;
      let cartIntercepted = false;
      const cartPaused = new Promise((resolve) => { notifyCart = resolve; });
      const cartGate = new Promise((resolve) => { releaseCart = resolve; });
      walletTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!cartIntercepted && this.model === DraftBooking && this.op === "findOne" && this.getOptions().session && this.getFilter().user && String(this.getFilter()._id) === String(winningDraft._id)) {
          cartIntercepted = true;
          notifyCart();
          await cartGate;
        }
        return original.apply(this, args);
      });
      const edit = Promise.allSettled([updateDraftCartService({ ...winningCommon, expectedVersion: beforeRace.__v, items: [extraItems[0]] })]);
      await cartPaused;
      const winningOptions = { ...options, draftId: winningDraft._id };
      try { await initializePublicPaymentService(winningOptions); } finally { releaseCart(); }
      const [editResult] = await edit;
      walletTest.mock.restoreAll();
      assert.equal(editResult.status, "rejected");
      assert.ok(["DRAFT_BOOKING_UNAVAILABLE", "DRAFT_CONCURRENT_UPDATE", "DRAFT_PAYMENT_IN_PROGRESS"].includes(editResult.reason.code), editResult.reason.code);
      assert.equal((await DraftBooking.findById(winningDraft._id)).pricing.lines.length, 4);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: winningDraft._id }), 1);
      assert.equal(await Booking.countDocuments({ sourceDraft: winningDraft._id }), 1);
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: walletUser._id }), 2);
      await initializePublicPaymentService(winningOptions);
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: walletUser._id }), 2);
    });
    await t.test("triple cart bank transfer: cart wins and payment retry", { timeout: 60000 }, async (bankTest) => {
      await PaymentMethod.create({ code: "BANK_TRANSFER", nameAr: "تحويل", nameEn: "Bank transfer", type: "offline" });
      const bank = await BankAccount.create({ bankNameAr: "بنك", accountNameAr: "حساب", iban: "SA0380000000000000000000", currency: "SAR", isActive: true, isPublic: true });
      const bankConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "BANK_TRANSFER", configurationType: "BANK_ACCOUNT", bankAccountIds: [bank._id], supportedCurrencies: ["SAR"], isActive: true });
      const initial = await DraftBooking.create({ user: owner, status: "draft", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
      const common = { draftId: initial._id, userId: owner, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
      const combined = await updateDraftCartService({ ...common, expectedVersion: initial.__v, items: [roomItem, tripItem, ...extraItems] });
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: owner, accepted: true, pricingFingerprint: combined.priceChangeConsent.pricingFingerprint });
      const accepted = await DraftBooking.findById(initial._id);
      const contract = await buildPublicPolicyContract(accepted);
      await acceptDraftTermsService({ draftId: initial._id, userId: owner, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(accepted) });
      const options = { draftId: initial._id, userId: owner, configurationId: bankConfig._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "BANK_TRANSFER", selectedBankAccountId: bank._id };
      const original = mongoose.Query.prototype.exec;
      let signal;
      let release;
      let intercepted = false;
      const paused = new Promise((resolve) => { signal = resolve; });
      const gate = new Promise((resolve) => { release = resolve; });
      bankTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!intercepted && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(initial._id)) {
          intercepted = true;
          signal();
          await gate;
        }
        return original.apply(this, args);
      });
      const pending = Promise.allSettled([initializePublicPaymentService(options)]);
      await paused;
      const current = await DraftBooking.findById(initial._id);
      let edited;
      try { edited = await updateDraftCartService({ ...common, expectedVersion: current.__v, items: [extraItems[0]] }); } finally { release(); }
      const [result] = await pending;
      bankTest.mock.restoreAll();
      assert.equal(result.status, "rejected");
      assert.ok(["DRAFT_CONCURRENT_UPDATE", "PRICE_CHANGED"].includes(result.reason.code), result.reason.code);
      assert.equal(edited.priceChangeConsent.acceptedAt, null);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
      await assert.rejects(initializePublicPaymentService(options), ({ code }) => code === "PRICE_CHANGED");
      const restoredCart = await updateDraftCartService({ ...common, expectedVersion: edited.__v, items: extraItems });
      await acceptDraftPriceChangeService({ draftId: initial._id, userId: owner, accepted: true, pricingFingerprint: restoredCart.priceChangeConsent.pricingFingerprint });
      bankTest.mock.method(PaymentTransaction, "create", async () => { throw new Error("TEST_BANK_TRANSACTION_ROLLBACK"); });
      await assert.rejects(initializePublicPaymentService(options), /TEST_BANK_TRANSACTION_ROLLBACK/);
      bankTest.mock.restoreAll();
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 0);
      const paid = await initializePublicPaymentService(options);
      const retry = await initializePublicPaymentService(options);
      assert.equal(String(paid.paymentTransactionId), String(retry.paymentTransactionId));
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: initial._id }), 1);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: initial._id, status: "held" }), 1);
      const locked = await DraftBooking.findById(initial._id);
      await assert.rejects(updateDraftCartService({ ...common, expectedVersion: locked.__v, items: extraItems }), ({ code }) => code === "DRAFT_PAYMENT_IN_PROGRESS");
    });
    const policy = await buildPublicPolicyContract(drafts[0]);
    await acceptDraftTermsService({ draftId: drafts[0]._id, userId: owner, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(drafts[0]) });
    const options = { draftId: drafts[0]._id, userId: owner, configurationId: configuration._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" };
    const originalExec = mongoose.Query.prototype.exec;
    const secondPolicy = await buildPublicPolicyContract(drafts[1]);
    await acceptDraftTermsService({ draftId: drafts[1]._id, userId: owner, accepted: true, locale: "en", termsVersion: secondPolicy.legalDocuments.terms.version, privacyVersion: secondPolicy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(drafts[1]) });
    let releasePayment;
    let notifyPayment;
    const paymentPaused = new Promise((resolve) => { notifyPayment = resolve; });
    const paymentGate = new Promise((resolve) => { releasePayment = resolve; });
    let paymentIntercepted = false;
    t.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
      if (!paymentIntercepted && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(drafts[1]._id)) {
        paymentIntercepted = true;
        notifyPayment();
        await paymentGate;
      }
      return originalExec.apply(this, args);
    });
    const paymentAttempt = Promise.allSettled([initializePublicPaymentService({ ...options, draftId: drafts[1]._id })]);
    await paymentPaused;
    const beforeEdit = await DraftBooking.findById(drafts[1]._id);
    let edited;
    try {
      edited = await updateDraftCartService({ draftId: drafts[1]._id, userId: owner, expectedVersion: beforeEdit.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [extraItems[0]] });
    } finally { releasePayment(); }
    const [rejectedPayment] = await paymentAttempt;
    t.mock.restoreAll();
    assert.equal(rejectedPayment.status, "rejected");
    assert.ok(["DRAFT_CONCURRENT_UPDATE", "PRICE_CHANGED"].includes(rejectedPayment.reason.code), rejectedPayment.reason.code);
    assert.equal(edited.pricing.lines.length, 3);
    assert.equal(edited.priceChangeConsent.acceptedAt, null);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: drafts[1]._id }), 0);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: drafts[1]._id, status: "held" }), 0);
    const restored = await updateDraftCartService({ draftId: drafts[1]._id, userId: owner, expectedVersion: edited.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: extraItems });
    await acceptDraftPriceChangeService({ draftId: drafts[1]._id, userId: owner, accepted: true, pricingFingerprint: restored.priceChangeConsent.pricingFingerprint });
    drafts[1] = await DraftBooking.findById(drafts[1]._id);
    let releaseCart;
    let notifyCart;
    const cartPaused = new Promise((resolve) => { notifyCart = resolve; });
    const cartGate = new Promise((resolve) => { releaseCart = resolve; });
    let intercepted = false;
    t.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
      if (!intercepted && this.model === DraftBooking && this.op === "findOne" && this.getOptions().session && this.getFilter().user && String(this.getFilter()._id) === String(drafts[0]._id)) {
        intercepted = true;
        notifyCart();
        await cartGate;
      }
      return originalExec.apply(this, args);
    });
    const beforeRace = await DraftBooking.findById(drafts[0]._id);
    const cartAttempt = updateDraftCartService({ draftId: drafts[0]._id, userId: owner, expectedVersion: beforeRace.__v, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03", items: [extraItems[0]] });
    const cartResult = Promise.allSettled([cartAttempt]);
    await cartPaused;
    try { await initializePublicPaymentService(options); } finally { releaseCart(); }
    const [rejectedCart] = await cartResult;
    t.mock.restoreAll();
    assert.equal(rejectedCart.status, "rejected");
    assert.ok(["DRAFT_CONCURRENT_UPDATE", "DRAFT_PAYMENT_IN_PROGRESS"].includes(rejectedCart.reason.code), rejectedCart.reason.code);
    const afterRace = await DraftBooking.findById(drafts[0]._id);
    assert.equal(afterRace.pricing.total, beforeRace.pricing.total);
    assert.equal(afterRace.pricing.lines.length, 4);
    const results = await Promise.allSettled([initializePublicPaymentService(options), initializePublicPaymentService(options)]);
    assert.ok(results.some((result) => result.status === "fulfilled"));
    await initializePublicPaymentService(options).catch(() => {});
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: drafts[0]._id }), 1);
    assert.equal(await InventoryHold.countDocuments({ draftBooking: drafts[0]._id, status: "held" }), 1);
    const initialized = await PaymentTransaction.findOne({ draftBooking: drafts[0]._id });
    await capturePaymentTransactionAdminService({ transactionId: initialized._id, userId: owner });
    const initializedBooking = await Booking.findOne({ sourceDraft: drafts[0]._id }).lean();
    assert.ok(initializedBooking);
    assert.equal(String(initializedBooking.bookingItems.room.roomTypeId), String(room._id));
    assert.equal(String(initializedBooking.bookingItems.trip.departureId), String(departure._id));
    assert.equal(initializedBooking.bookingItems.extraServices.length, 2);
    assert.equal(initializedBooking.pricing.total, drafts[0].pricing.total);
    assert.equal(await Booking.countDocuments({ sourceDraft: drafts[0]._id }), 1);
    await DraftBooking.updateOne({ _id: drafts[1]._id }, { $set: { "data.selectedProductsList": drafts[1].data.selectedProducts }, $unset: { "data.selectedProducts": "" } });
    drafts[1] = await DraftBooking.findById(drafts[1]._id);
    const requirements = buildInventoryRequirementsFromDraft({ draft: drafts[1] });
    const payment = await PaymentTransaction.create({ draftBooking: drafts[1]._id, user: owner, methodCode: "MADA", amount: drafts[1].pricing.total, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: drafts[1].pricing.total, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    const hold = await createInventoryHoldService({ idempotencyKey: `mixed-all:${drafts[1]._id}`, draftBooking: drafts[1]._id, paymentTransaction: payment._id, inventoryReservations: requirements.inventoryReservations });
    const convert = () => convertDraftToBooking({ draftId: drafts[1]._id, userId: owner, inventoryHoldId: hold._id, paymentData: { paymentTransactionId: payment._id, currency: "SAR", paymentMethod: "MADA" } });
    const converted = await convert();
    assert.equal(String(converted.booking.bookingItems.room.roomTypeId), String(room._id));
    assert.equal(String(converted.booking.bookingItems.trip.departureId), String(departure._id));
    assert.equal(converted.booking.bookingItems.extraServices.length, 2);
    assert.deepEqual(converted.booking.bookingItems.extraServices.map((item) => String(item.extraServiceId)).sort(), initializedBooking.bookingItems.extraServices.map((item) => String(item.extraServiceId)).sort());
    assert.equal(converted.booking.pricing.total, drafts[1].pricing.total);
    assert.equal(String((await convert()).booking._id), String(converted.booking._id));
    assert.equal(await Booking.countDocuments({ sourceDraft: drafts[1]._id }), 1);
  } finally { await mongoose.disconnect(); await replica.stop(); }
});

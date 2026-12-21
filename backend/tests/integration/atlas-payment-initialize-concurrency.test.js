import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Booking from "../../models/booking/booking-model.js";
import LegalDocument from "../../models/legal-document-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import Inventory from "../../models/inventory-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Coupon from "../../models/pricing/coupon-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import User from "../../models/user-model.js";
import "../../models/payments/bank-account-model.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";
import { acceptDraftTermsService, acceptDraftPriceChangeService, updateDraftBooking, updateDraftCartService, applyDraftCouponService, removeDraftCouponService, setDraftAdminDiscountService } from "../../services/draft-bookings/draft-booking-service.js";
import { buildPublicPolicyContract, getApplicablePolicyVersions } from "../../services/policies/cancellation-policy-service.js";
import { initializePublicPaymentService } from "../../services/payment/initialize-public-payment-service.js";
import { createInventoryHoldService, releaseInventoryHoldService } from "../../services/booking/inventory-hold-service.js";
import { payDraftWithAdvanceBalanceService } from "../../services/payment/advance-balance-service.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";

test("Atlas initializes two concurrent provider payments with one active transaction", { timeout: 180000 }, async (t) => {
  const replica = !process.env.ATLAS_TEST_URI && process.env.TEST_MONGOD_BINARY
    ? await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, instanceOpts: [{ launchTimeout: 30000 }], replSet: { count: 1 } })
    : null;
  const uri = process.env.ATLAS_TEST_URI || replica?.getUri();
  if (!uri) return t.skip("Set ATLAS_TEST_URI or TEST_MONGOD_BINARY for an isolated test replica set");
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  const dbName = process.env.ATLAS_TEST_DB || `tr_test_init_${Date.now()}_${process.pid}`;
  assert.match(dbName, /^tr_test_[a-z0-9_]+$/);
  await mongoose.connect(uri, { dbName });
  assert.equal(mongoose.connection.name, dbName);
  await Promise.all([InventoryHold.init(), PaymentTransaction.init(), Inventory.init()]);
  let requests = 0;
  let disconnectProvider = false;
  let providerBody = "";
  const provider = createServer((req, res) => {
    requests += 1;
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      providerBody = body;
      if (disconnectProvider) return req.socket.destroy();
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "checkout-test", result: { code: "000.200.100", description: "Checkout created" } }));
    });
  });
  try {
    await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
    const runId = `${Date.now()}${process.pid}`;
    const user = await User.create({ email: `atomic${runId}@example.test`, password: "test-password", role: "user" });
    const effectiveFrom = new Date("2020-01-01T00:00:00Z");
    for (const documentType of ["TERMS", "PRIVACY"]) if (!await LegalDocument.exists({ sectionCode: "EXTRA_SERVICE_BOOKING", documentType, version: "test-v1" })) await LegalDocument.create({ sectionCode: "EXTRA_SERVICE_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص الاختبار", contentEn: "Test content", version: "test-v1", publicationStatus: "PUBLISHED", publishedAt: effectiveFrom, effectiveFrom, isActive: true, isDeleted: false });
    const product = await ExtraService.create({ nameAr: "خدمة اختبار", nameEn: "Test service", pricing: { basePrice: 100, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
    const draft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    const contract = await buildPublicPolicyContract(draft);
    await acceptDraftTermsService({ draftId: draft._id, userId: user._id, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(draft) });
    if (!await PaymentMethod.exists({ code: "CARD" })) await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    let paymentProvider = await PaymentProvider.findOne({ code: "HYPERPAY" });
    if (paymentProvider) await PaymentProvider.updateOne({ _id: paymentProvider._id }, { $set: { baseUrl: `http://127.0.0.1:${provider.address().port}` } });
    else paymentProvider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Mock", environment: "TEST", baseUrl: `http://127.0.0.1:${provider.address().port}`, credentials: { entityId: "entity-test", accessToken: "token-test" }, supportedPaymentMethods: ["CARD"], isActive: true });
    let configuration = await PaymentConfiguration.findOne({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER" });
    if (!configuration) configuration = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: paymentProvider._id, supportedCurrencies: ["SAR"], isActive: true });
    const options = { draftId: draft._id, userId: user._id, configurationId: configuration._id, sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CARD" };
    if (!process.env.ATLAS_LIMITED_ONLY) {
    let arrivals = 0;
    let release;
    const barrier = new Promise((resolve) => { release = resolve; });
    const originalExec = mongoose.Query.prototype.exec;
    t.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
      if (this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(draft._id) && arrivals < 2) {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      }
      return originalExec.apply(this, args);
    });
    const results = await Promise.allSettled([initializePublicPaymentService(options), initializePublicPaymentService(options)]);
    assert.equal(arrivals, 2, "both requests must reach the synchronization point");
    const storedDraft = await DraftBooking.findById(draft._id).lean();
    const transactions = await PaymentTransaction.find({ draftBooking: draft._id, isDeleted: { $ne: true }, status: { $in: ["initiated", "pending", "processing", "authorized", "captured", "success"] } }).lean();
    t.diagnostic(JSON.stringify({ results: results.map((r) => r.status === "rejected" ? { status: r.status, code: r.reason?.code, message: r.reason?.message } : { status: r.status, action: r.value?.action }), transactionCount: transactions.length, total: storedDraft.pricing.total, currency: storedDraft.pricing.currency, holdCount: await InventoryHold.countDocuments({ draftBooking: draft._id }), providerRequests: requests }));
    assert.equal(transactions.length, 1, JSON.stringify(results.map((r) => r.status === "rejected" ? { code: r.reason?.code, message: r.reason?.message } : r.value)));
    assert.equal(transactions[0].amount, storedDraft.pricing.total);
    assert.equal(transactions[0].currency, storedDraft.pricing.currency);
    assert.ok(await InventoryHold.countDocuments({ draftBooking: draft._id }) <= 1);
    assert.equal(requests, 1, `provider called ${requests} times`);
    assert.ok(results.some((result) => result.status === "fulfilled"), "at least one payment initialization should succeed");
    t.mock.restoreAll();

    await t.test("cart mutation and provider initialization cannot both commit conflicting prices", async (raceTest) => {
      const additional = await ExtraService.create({ nameAr: "إضافة", nameEn: "Additional", pricing: { basePrice: 200, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
      const raceDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id }], searchCriteria: { travelersCount: 1 } }, status: "draft" });
      raceDraft.pricing = await buildAuthoritativeDraftQuote({ draft: raceDraft });
      await raceDraft.save();
      const terms = await buildPublicPolicyContract(raceDraft);
      await acceptDraftTermsService({ draftId: raceDraft._id, userId: user._id, accepted: true, locale: "en", termsVersion: terms.legalDocuments.terms.version, privacyVersion: terms.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(raceDraft) });
      const version = (await DraftBooking.findById(raceDraft._id).lean()).__v;
      const beforeRequests = requests;
      const outcomes = await Promise.allSettled([
        updateDraftCartService({ draftId: raceDraft._id, userId: user._id, expectedVersion: version, travelersCount: 1, items: [{ type: "EXTRA_SERVICE", productId: product._id }, { type: "EXTRA_SERVICE", productId: additional._id }] }),
        initializePublicPaymentService({ ...options, draftId: raceDraft._id }),
      ]);
      const latest = await DraftBooking.findById(raceDraft._id).lean();
      const transactions = await PaymentTransaction.find({ draftBooking: raceDraft._id, isDeleted: { $ne: true } }).lean();
      const holds = await InventoryHold.find({ draftBooking: raceDraft._id, status: "held" }).lean();
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1, JSON.stringify(outcomes.map((outcome) => outcome.reason?.code || outcome.status)));
      if (outcomes[0].status === "fulfilled") {
        assert.equal(latest.pricing.total, 300);
        assert.equal(transactions.length, 0);
        assert.equal(holds.length, 0);
        assert.equal(requests - beforeRequests, 0);
      } else {
        assert.equal(latest.pricing.total, 100);
        assert.equal(transactions.length, 1);
        assert.equal(transactions[0].amount, 100);
        assert.ok(holds.length <= 1);
        assert.equal(requests - beforeRequests, 1);
        await assert.rejects(() => updateDraftCartService({ draftId: raceDraft._id, userId: user._id, expectedVersion: latest.__v, travelersCount: 1, items: [] }), ({ code }) => code === "DRAFT_PAYMENT_IN_PROGRESS");
      }

      const winnerHotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
      const room = await RoomType.create({ hotel: winnerHotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 3, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
      const paymentWinner = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", phone: "0500000000" }, data: { selectedProducts: [{ type: "extraService", productId: product._id }], searchCriteria: { travelersCount: 1 } }, status: "draft" });
      paymentWinner.pricing = await buildAuthoritativeDraftQuote({ draft: paymentWinner });
      await paymentWinner.save();
      const winnerTerms = await buildPublicPolicyContract(paymentWinner);
      await acceptDraftTermsService({ draftId: paymentWinner._id, userId: user._id, accepted: true, locale: "en", termsVersion: winnerTerms.legalDocuments.terms.version, privacyVersion: winnerTerms.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(paymentWinner) });
      const before = await DraftBooking.findById(paymentWinner._id).lean();
      let releaseEdit, signalEdit;
      const paused = new Promise((resolve) => { signalEdit = resolve; });
      const gate = new Promise((resolve) => { releaseEdit = resolve; });
      const exec = mongoose.Query.prototype.exec;
      let intercepted = false;
      raceTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!intercepted && this.model === DraftBooking && this.op === "findOne" && this.getOptions().session && String(this.getFilter()._id) === String(paymentWinner._id) && this.getFilter().user) {
          intercepted = true;
          signalEdit();
          await gate;
        }
        return exec.apply(this, args);
      });
      const edit = updateDraftCartService({ draftId: paymentWinner._id, userId: user._id, expectedVersion: before.__v, travelersCount: 1, items: [{ type: "EXTRA_SERVICE", productId: product._id }, { type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } }] });
      await paused;
      try { await initializePublicPaymentService({ ...options, draftId: paymentWinner._id }); } finally { releaseEdit(); }
      await assert.rejects(edit, ({ code }) => ["DRAFT_PAYMENT_IN_PROGRESS", "DRAFT_CONCURRENT_UPDATE"].includes(code));
      const after = await DraftBooking.findById(paymentWinner._id).lean();
      assert.equal(after.pricing.total, before.pricing.total);
      assert.deepEqual(after.pricing.lines.map((line) => String(line.sourceId)), before.pricing.lines.map((line) => String(line.sourceId)));
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: paymentWinner._id }), 1);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: paymentWinner._id, status: "held" }), 0);
      assert.equal(await Booking.countDocuments({ sourceDraft: paymentWinner._id }), 0);
    });

    await t.test("room addition races payment initialization without inconsistent reservations", async (raceTest) => {
      const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
      const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 3, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
      for (const day of [1, 2]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, day), total: 3, reserved: 0, available: 3, isActive: true });
      const raceDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", phone: "0500000000" }, data: { selectedProducts: [{ type: "extraService", productId: product._id }], searchCriteria: { travelersCount: 1 } }, status: "draft" });
      raceDraft.pricing = await buildAuthoritativeDraftQuote({ draft: raceDraft });
      await raceDraft.save();
      const terms = await buildPublicPolicyContract(raceDraft);
      await acceptDraftTermsService({ draftId: raceDraft._id, userId: user._id, accepted: true, locale: "en", termsVersion: terms.legalDocuments.terms.version, privacyVersion: terms.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(raceDraft) });
      const version = (await DraftBooking.findById(raceDraft._id).lean()).__v;
      const outcomes = await Promise.allSettled([
        updateDraftCartService({ draftId: raceDraft._id, userId: user._id, expectedVersion: version, travelersCount: 1, items: [{ type: "EXTRA_SERVICE", productId: product._id }, { type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } }] }),
        initializePublicPaymentService({ ...options, draftId: raceDraft._id }),
      ]);
      const latest = await DraftBooking.findById(raceDraft._id).lean();
      const transactions = await PaymentTransaction.find({ draftBooking: raceDraft._id, isDeleted: { $ne: true } }).lean();
      const holds = await InventoryHold.find({ draftBooking: raceDraft._id, status: "held" }).lean();
      raceTest.diagnostic(JSON.stringify({ outcomes: outcomes.map((outcome) => outcome.status === "fulfilled" ? "fulfilled" : outcome.reason?.code || outcome.reason?.message), transactions: transactions.length, holds: holds.length, room: String(latest.hotel?.roomTypeId || ""), total: latest.pricing.total }));
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
      assert.ok(transactions.length <= 1);
      assert.ok(holds.length <= 1);
      assert.equal(await Booking.countDocuments({ sourceDraft: raceDraft._id }), 0);
      assert.equal(await Inventory.countDocuments({ itemId: room._id, reserved: { $ne: 0 } }), 0);
      if (outcomes[0].status === "fulfilled") {
        assert.equal(String(latest.hotel.roomTypeId), String(room._id));
        assert.equal(latest.priceChangeConsent.acceptedAt, null);
        assert.equal(transactions.length, 0);
        assert.equal(holds.length, 0);
      } else {
        assert.equal(transactions.length, 1);
        assert.equal(transactions[0].amount, latest.pricing.total);
        await assert.rejects(() => updateDraftCartService({ draftId: raceDraft._id, userId: user._id, expectedVersion: latest.__v, travelersCount: 1, items: [] }), ({ code }) => code === "DRAFT_PAYMENT_IN_PROGRESS");
      }
    });

    await t.test("mixed hotel payment failure releases partial inventory", async (failureTest) => {
      for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: `mixed-${runId}`, publicationStatus: "PUBLISHED", publishedAt: effectiveFrom, effectiveFrom, isActive: true });
      const hotelConfig = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: paymentProvider._id, supportedCurrencies: ["SAR"], isActive: true });
      const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
      const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 3, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
      const extra = await ExtraService.create({ nameAr: "خدمة", nameEn: "Extra", pricing: { basePrice: 50, currency: "SAR" }, isAlwaysAvailable: false, isActive: true });
      for (const day of [1, 2]) {
        await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 1, day), total: 3, available: 3, isActive: true });
        await Inventory.create({ inventoryType: "extraService", itemId: extra._id, date: new Date(2035, 1, day), total: day === 1 ? 1 : 0, available: day === 1 ? 1 : 0, isActive: true });
      }
      const mixed = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", user: user._id, customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: room._id, checkIn: new Date(2035, 1, 1), checkOut: new Date(2035, 1, 3), nights: 2, roomsCount: 1, adults: 1 }, data: { selectedProducts: [{ type: "extraService", productId: extra._id }], searchCriteria: { travelersCount: 1, startDate: "2035-02-01", endDate: "2035-02-03" } }, status: "draft" });
      mixed.pricing = await buildAuthoritativeDraftQuote({ draft: mixed });
      await mixed.save();
      const terms = await buildPublicPolicyContract(mixed);
      await acceptDraftTermsService({ draftId: mixed._id, userId: user._id, accepted: true, locale: "en", termsVersion: terms.legalDocuments.terms.version, privacyVersion: terms.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(mixed) });
      const beforeRequests = requests;
      await assert.rejects(initializePublicPaymentService({ ...options, draftId: mixed._id, configurationId: hotelConfig._id, sectionCode: "HOTEL_BOOKING" }));
      const holds = await InventoryHold.find({ draftBooking: mixed._id }).lean();
      const payments = await PaymentTransaction.find({ draftBooking: mixed._id }).lean();
      const rows = await Inventory.find({ itemId: { $in: [room._id, extra._id] } }).lean();
      failureTest.diagnostic(JSON.stringify({ holds: holds.map((hold) => hold.status), payments: payments.map((payment) => payment.status), reserved: rows.map((row) => row.reserved), providerRequests: requests - beforeRequests }));
      assert.equal(await Booking.countDocuments({ sourceDraft: mixed._id }), 0);
      assert.ok(payments.length <= 1);
      assert.equal(holds.filter((hold) => hold.status === "held").length, 0);
      assert.ok(rows.every((row) => row.reserved === 0));
      assert.equal(requests, beforeRequests);
    });

    await t.test("draft edit commits while payment initialization is preparing its conditional write", async (editTest) => {
      requests = 0;
      const newProduct = await ExtraService.create({ nameAr: "خدمة أخرى", nameEn: "Other service", pricing: { basePrice: 200, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
      const editingDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
      editingDraft.pricing = await buildAuthoritativeDraftQuote({ draft: editingDraft });
      await editingDraft.save();
      const editingContract = await buildPublicPolicyContract(editingDraft);
      await acceptDraftTermsService({ draftId: editingDraft._id, userId: user._id, accepted: true, locale: "en", termsVersion: editingContract.legalDocuments.terms.version, privacyVersion: editingContract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(editingDraft) });
      let signalReached, releasePayment;
      const reached = new Promise((resolve) => { signalReached = resolve; });
      const resume = new Promise((resolve) => { releasePayment = resolve; });
      const exec = mongoose.Query.prototype.exec;
      let paused = false;
      editTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!paused && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(editingDraft._id)) {
          paused = true;
          signalReached();
          await resume;
        }
        return exec.apply(this, args);
      });
      const payment = initializePublicPaymentService({ ...options, draftId: editingDraft._id });
      await reached;
      let edit;
      try {
        edit = await updateDraftBooking({ draftId: editingDraft._id, userId: user._id, data: { data: { selectedProducts: [{ category: "extraService", productId: newProduct._id, chargeType: "PER_BOOKING" }] } } });
      } finally {
        releasePayment();
      }
      const [paymentResult] = await Promise.allSettled([payment]);
      const current = await DraftBooking.findById(editingDraft._id).lean();
      const active = await PaymentTransaction.find({ draftBooking: editingDraft._id, isDeleted: { $ne: true }, status: { $in: ["initiated", "pending", "processing", "authorized", "captured", "success"] } }).lean();
      editTest.diagnostic(JSON.stringify({ editTotal: edit.pricing.total, savedTotal: current.pricing.total, payment: paymentResult.status === "rejected" ? { code: paymentResult.reason?.code, message: paymentResult.reason?.message } : paymentResult.value?.action, amounts: active.map((item) => item.amount), providerRequests: requests }));
      assert.equal(edit.pricing.total, 200);
      assert.equal(current.pricing.total, 200);
      assert.ok(active.length <= 1);
      if (active.length) assert.equal(active[0].amount, current.pricing.total);
      else assert.equal(paymentResult.status, "rejected");
      assert.ok(await InventoryHold.countDocuments({ draftBooking: editingDraft._id }) <= 1);
      assert.ok(requests <= 1);
    });

    await t.test("payment commits while a previously checked edit is waiting to save", async (editTest) => {
      requests = 0;
      const newProduct = await ExtraService.create({ nameAr: "خدمة بديلة", nameEn: "Alternative service", pricing: { basePrice: 200, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
      const editingDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
      editingDraft.pricing = await buildAuthoritativeDraftQuote({ draft: editingDraft });
      await editingDraft.save();
      const editingContract = await buildPublicPolicyContract(editingDraft);
      await acceptDraftTermsService({ draftId: editingDraft._id, userId: user._id, accepted: true, locale: "en", termsVersion: editingContract.legalDocuments.terms.version, privacyVersion: editingContract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(editingDraft) });
      let signalReached, releaseEdit;
      const reached = new Promise((resolve) => { signalReached = resolve; });
      const resume = new Promise((resolve) => { releaseEdit = resolve; });
      const save = DraftBooking.prototype.save;
      let paused = false;
      editTest.mock.method(DraftBooking.prototype, "save", async function (...args) {
        if (!paused && String(this._id) === String(editingDraft._id) && this.isModified("data") && this.pricing.total === 200) {
          paused = true;
          signalReached();
          await resume;
        }
        return save.apply(this, args);
      });
      const edit = updateDraftBooking({ draftId: editingDraft._id, userId: user._id, data: { data: { selectedProducts: [{ category: "extraService", productId: newProduct._id, chargeType: "PER_BOOKING" }] } } });
      await reached;
      let payment;
      try {
        payment = await initializePublicPaymentService({ ...options, draftId: editingDraft._id });
      } finally {
        releaseEdit();
      }
      const [editResult] = await Promise.allSettled([edit]);
      const current = await DraftBooking.findById(editingDraft._id).lean();
      const active = await PaymentTransaction.find({ draftBooking: editingDraft._id, isDeleted: { $ne: true }, status: { $in: ["initiated", "pending", "processing", "authorized", "captured", "success"] } }).lean();
      editTest.diagnostic(JSON.stringify({ edit: editResult.status, error: editResult.reason?.name, payment: payment.action, savedTotal: current.pricing.total, amounts: active.map((item) => item.amount), providerRequests: requests }));
      assert.equal(editResult.status, "rejected");
      assert.equal(editResult.reason.code, "DRAFT_CONCURRENT_UPDATE");
      assert.equal(active.length, 1);
      assert.equal(active[0].amount, 100);
      assert.equal(current.pricing.total, active[0].amount);
      assert.ok(await InventoryHold.countDocuments({ draftBooking: editingDraft._id }) <= 1);
      assert.equal(requests, 1);
    });

    for (const [action, winner] of [["apply", "coupon"], ["apply", "payment"], ["remove", "coupon"], ["remove", "payment"]]) {
      await t.test(`coupon ${action}: ${winner} commits first`, async (couponTest) => {
        requests = 0;
        const couponProduct = await ExtraService.create({ nameAr: "خدمة كوبون", nameEn: "Coupon service", pricing: { basePrice: 200, currency: "SAR" }, pricingPolicy: { couponEligible: true }, isAlwaysAvailable: true, isActive: true });
        const coupon = await Coupon.create({ code: `TEST${action}${winner}${runId}`.toUpperCase(), discountType: "FIXED", value: 50, currency: "SAR", isActive: true });
        const couponDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: couponProduct._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
        couponDraft.pricing = await buildAuthoritativeDraftQuote({ draft: couponDraft });
        await couponDraft.save();
        if (action === "remove") await applyDraftCouponService({ draftId: couponDraft._id, userId: user._id, code: coupon.code });
        const freshDraft = await DraftBooking.findById(couponDraft._id);
        const couponContract = await buildPublicPolicyContract(freshDraft);
        await acceptDraftTermsService({ draftId: freshDraft._id, userId: user._id, accepted: true, locale: "en", termsVersion: couponContract.legalDocuments.terms.version, privacyVersion: couponContract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(freshDraft) });
        let signalReached, release;
        const reached = new Promise((resolve) => { signalReached = resolve; });
        const resume = new Promise((resolve) => { release = resolve; });
        let paused = false;
        const mutateCoupon = () => action === "apply" ? applyDraftCouponService({ draftId: freshDraft._id, userId: user._id, code: coupon.code }) : removeDraftCouponService({ draftId: freshDraft._id, userId: user._id });
        const startPayment = () => initializePublicPaymentService({ ...options, draftId: freshDraft._id });
        let couponResult, paymentResult;
        if (winner === "coupon") {
          const exec = mongoose.Query.prototype.exec;
          couponTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
            if (!paused && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(freshDraft._id)) {
              paused = true; signalReached(); await resume;
            }
            return exec.apply(this, args);
          });
          const payment = Promise.allSettled([startPayment()]);
          await reached;
          try { couponResult = await mutateCoupon(); } finally { release(); }
          [paymentResult] = await payment;
        } else {
          const save = DraftBooking.prototype.save;
          couponTest.mock.method(DraftBooking.prototype, "save", async function (...args) {
            if (!paused && String(this._id) === String(freshDraft._id) && this.isModified("pricing") && this.pricing.total === (action === "apply" ? 150 : 200)) {
              paused = true; signalReached(); await resume;
            }
            return save.apply(this, args);
          });
          const change = Promise.allSettled([mutateCoupon()]);
          await reached;
          try { paymentResult = { status: "fulfilled", value: await startPayment() }; } finally { release(); }
          [couponResult] = await change;
        }
        const current = await DraftBooking.findById(freshDraft._id).lean();
        const transactions = await PaymentTransaction.find({ draftBooking: freshDraft._id, isDeleted: { $ne: true }, status: { $in: ["initiated", "pending", "processing", "authorized", "captured", "success"] } }).lean();
        const couponWithClaims = await Coupon.findById(coupon._id).select("+usageRecords").lean();
        const claims = couponWithClaims.usageRecords.filter((item) => String(item.draftBooking) === String(freshDraft._id) && item.state === "CLAIMED");
        const holds = await InventoryHold.countDocuments({ draftBooking: freshDraft._id });
        const expectedTotal = ((action === "apply") === (winner === "coupon")) ? 150 : 200;
        couponTest.diagnostic(JSON.stringify({ total: current.pricing.total, coupon: current.pricing.coupon?.code || null, transactionAmounts: transactions.map((item) => item.amount), currency: transactions[0]?.currency, claims: claims.length, holds, providerRequests: requests, couponResult: couponResult?.status || "fulfilled", couponError: couponResult?.reason?.name, paymentResult: paymentResult.status, paymentError: paymentResult.reason?.code }));
        assert.equal(current.pricing.total, expectedTotal);
        assert.equal(Boolean(current.pricing.coupon), expectedTotal === 150);
        assert.ok(transactions.length <= 1);
        if (transactions.length) {
          assert.equal(transactions[0].amount, expectedTotal);
          assert.equal(transactions[0].currency, "SAR");
          assert.equal(claims.length, expectedTotal === 150 ? 1 : 0);
        } else {
          assert.equal(paymentResult.status, "rejected");
          assert.equal(claims.length, 0);
        }
        if (winner === "payment") {
          assert.equal(couponResult.status, "rejected");
          assert.equal(couponResult.reason.code, "DRAFT_CONCURRENT_UPDATE");
        }
        assert.ok(holds <= 1);
        assert.ok(requests <= 1);
      });
    }

    await t.test("concurrent draft edits preserve the winning update", async (raceTest) => {
      const draft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
      draft.pricing = await buildAuthoritativeDraftQuote({ draft });
      await draft.save();
      let signalReached, release;
      const reached = new Promise((resolve) => { signalReached = resolve; });
      const resume = new Promise((resolve) => { release = resolve; });
      const save = DraftBooking.prototype.save;
      let paused = false;
      raceTest.mock.method(DraftBooking.prototype, "save", async function (...args) {
        if (!paused && String(this._id) === String(draft._id) && this.customer.name === "First") {
          paused = true; signalReached(); await resume;
        }
        return save.apply(this, args);
      });
      const first = Promise.allSettled([updateDraftBooking({ draftId: draft._id, userId: user._id, data: { customer: { name: "First" } } })]);
      await reached;
      try { await updateDraftBooking({ draftId: draft._id, userId: user._id, data: { customer: { name: "Winner" } } }); } finally { release(); }
      const [result] = await first;
      const current = await DraftBooking.findById(draft._id).lean();
      assert.equal(result.status, "rejected");
      assert.equal(result.reason.code, "DRAFT_CONCURRENT_UPDATE");
      assert.equal(current.customer.name, "Winner");
      assert.equal(current.pricing.total, 100);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id, status: "held" }), 0);
    });

    for (const action of ["apply", "remove"]) {
      await t.test(`concurrent draft repricing rejects stale coupon ${action}`, async (raceTest) => {
        const initialProduct = await ExtraService.create({ nameAr: "خدمة", nameEn: "Coupon race", pricing: { basePrice: 200, currency: "SAR" }, pricingPolicy: { couponEligible: true }, isAlwaysAvailable: true, isActive: true });
        const replacement = await ExtraService.create({ nameAr: "بديل", nameEn: "Replacement", pricing: { basePrice: 300, currency: "SAR" }, pricingPolicy: { couponEligible: true }, isAlwaysAvailable: true, isActive: true });
        const coupon = await Coupon.create({ code: `RACE${action}${runId}`.toUpperCase(), discountType: "FIXED", value: 50, currency: "SAR", isActive: true });
        const draft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: initialProduct._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
        draft.pricing = await buildAuthoritativeDraftQuote({ draft });
        await draft.save();
        if (action === "remove") await applyDraftCouponService({ draftId: draft._id, userId: user._id, code: coupon.code });
        let signalReached, release;
        const reached = new Promise((resolve) => { signalReached = resolve; });
        const resume = new Promise((resolve) => { release = resolve; });
        const save = DraftBooking.prototype.save;
        let paused = false;
        raceTest.mock.method(DraftBooking.prototype, "save", async function (...args) {
          if (!paused && String(this._id) === String(draft._id) && this.isModified("pricing") && this.pricing.total === (action === "apply" ? 150 : 200)) {
            paused = true; signalReached(); await resume;
          }
          return save.apply(this, args);
        });
        const operation = Promise.allSettled([action === "apply" ? applyDraftCouponService({ draftId: draft._id, userId: user._id, code: coupon.code }) : removeDraftCouponService({ draftId: draft._id, userId: user._id })]);
        await reached;
        try {
          await updateDraftBooking({ draftId: draft._id, userId: user._id, data: { data: { selectedProducts: [{ category: "extraService", productId: replacement._id, chargeType: "PER_BOOKING" }] } } });
        } finally { release(); }
        const [result] = await operation;
        const current = await DraftBooking.findById(draft._id).lean();
        const savedCoupon = await Coupon.findById(coupon._id).select("+usageRecords").lean();
        assert.equal(result.status, "rejected");
        assert.equal(result.reason.code, "PRICE_CHANGED");
        assert.equal(current.pricing.total, action === "apply" ? 300 : 250);
        assert.equal(Boolean(current.pricing.coupon), action === "remove");
        assert.ok(current.priceChangeConsent && !current.priceChangeConsent.acceptedAt);
        assert.equal(savedCoupon.usageRecords.length, 0);
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draft._id }), 0);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: draft._id, status: "held" }), 0);
      });
    }

    const retryFixture = async () => {
      requests = 0; providerBody = ""; disconnectProvider = false;
      const item = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], data: { selectedProducts: [{ category: "extraService", productId: product._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
      item.pricing = await buildAuthoritativeDraftQuote({ draft: item });
      await item.save();
      const policy = await buildPublicPolicyContract(item);
      await acceptDraftTermsService({ draftId: item._id, userId: user._id, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(item) });
      return { ...options, draftId: item._id };
    };

    await t.test("retry after commit before provider handoff", async (retryTest) => {
      const retryOptions = await retryFixture();
      const exec = mongoose.Query.prototype.exec;
      let injected = false;
      retryTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!injected && this.model === PaymentProvider && this.op === "findOne") {
          injected = true;
          throw new Error("TEST_POST_COMMIT_FAILURE");
        }
        return exec.apply(this, args);
      });
      await assert.rejects(initializePublicPaymentService(retryOptions), /TEST_POST_COMMIT_FAILURE/);
      retryTest.mock.restoreAll();
      const before = await PaymentTransaction.findOne({ draftBooking: retryOptions.draftId }).select("+events").lean();
      assert.ok(before);
      assert.equal(before.providerHandoffStartedAt, null);
      const result = await initializePublicPaymentService(retryOptions);
      const after = await PaymentTransaction.find({ draftBooking: retryOptions.draftId }).select("+events").lean();
      retryTest.diagnostic(JSON.stringify({ firstId: String(before._id), retryAction: result.action, retryId: String(result.paymentTransactionId), transactions: after.length, status: after[0]?.status, handoff: after[0]?.providerHandoffStartedAt, checkoutId: after[0]?.checkoutId, events: after[0]?.events?.length, holds: await InventoryHold.countDocuments({ draftBooking: retryOptions.draftId }), providerRequests: requests }));
      assert.equal(after.length, 1);
      assert.equal(String(result.paymentTransactionId), String(before._id));
      assert.equal(requests, 1, "retry must resume the saved transaction before handoff");
      const body = new URLSearchParams(providerBody);
      assert.equal(Number(body.get("amount")), before.amount);
      assert.equal(body.get("currency"), before.currency);
      assert.equal(body.get("merchantTransactionId"), before.paymentReference);
    });

    await t.test("uncertain provider handoff is not sent twice", async (retryTest) => {
      const retryOptions = await retryFixture();
      disconnectProvider = true;
      await assert.rejects(initializePublicPaymentService(retryOptions));
      const before = await PaymentTransaction.findOne({ draftBooking: retryOptions.draftId }).select("+events").lean();
      assert.ok(before?.providerHandoffStartedAt);
      assert.notEqual(before.status, "failed");
      disconnectProvider = false;
      const retry = await Promise.allSettled([initializePublicPaymentService(retryOptions)]);
      const after = await PaymentTransaction.find({ draftBooking: retryOptions.draftId }).select("+events").lean();
      retryTest.diagnostic(JSON.stringify({ retryStatus: retry[0].status, retryCode: retry[0].reason?.code, transactions: after.length, status: after[0]?.status, handoff: after[0]?.providerHandoffStartedAt, checkoutId: after[0]?.checkoutId, events: after[0]?.events?.length, holds: await InventoryHold.countDocuments({ draftBooking: retryOptions.draftId }), providerRequests: requests }));
      assert.equal(after.length, 1);
      assert.equal(String(after[0]._id), String(before._id));
      assert.equal(retry[0].status, "rejected");
      assert.equal(retry[0].reason.code, "PAYMENT_PROVIDER_RESULT_UNCERTAIN");
      assert.notEqual(after[0].status, "failed");
      assert.equal(requests, 1);
    });

    await t.test("retry after saved checkout reuses checkout and events", async (retryTest) => {
      const retryOptions = await retryFixture();
      const first = await initializePublicPaymentService(retryOptions);
      const before = await PaymentTransaction.findOne({ draftBooking: retryOptions.draftId }).select("+events").lean();
      const retry = await initializePublicPaymentService(retryOptions);
      const after = await PaymentTransaction.find({ draftBooking: retryOptions.draftId }).select("+events").lean();
      retryTest.diagnostic(JSON.stringify({ firstAction: first.action, retryAction: retry.action, firstCheckout: first.checkoutId, retryCheckout: retry.checkoutId, transactions: after.length, status: after[0]?.status, handoff: after[0]?.providerHandoffStartedAt, checkoutId: after[0]?.checkoutId, eventsBefore: before.events.length, eventsAfter: after[0]?.events?.length, holds: await InventoryHold.countDocuments({ draftBooking: retryOptions.draftId }), providerRequests: requests }));
      assert.equal(after.length, 1);
      assert.equal(String(retry.paymentTransactionId), String(before._id));
      assert.equal(retry.checkoutId, first.checkoutId);
      assert.equal(after[0].events.length, before.events.length);
      assert.equal(requests, 1);
    });

    }
    const limitedFixture = async ({ secondDayAvailable = true } = {}) => {
      requests = 0; providerBody = ""; disconnectProvider = false;
      const service = await ExtraService.create({ nameAr: "خدمة محدودة", nameEn: "Limited service", pricing: { basePrice: 100, currency: "SAR" }, isAlwaysAvailable: false, isActive: true });
      const startDate = new Date(2031, 9, 2);
      const endDate = new Date(2031, 9, secondDayAvailable ? 3 : 4);
      await Inventory.create({ inventoryType: "extraService", itemId: service._id, date: startDate, total: 1, reserved: 0, blocked: 0, isActive: true });
      if (!secondDayAvailable) await Inventory.create({ inventoryType: "extraService", itemId: service._id, date: new Date(2031, 9, 3), total: 0, reserved: 0, blocked: 0, isActive: true });
      const item = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: user._id, customer: { name: "Test", email: "atomic@example.test", phone: "0500000000" }, travelers: [], program: { startDate, endDate }, data: { selectedProducts: [{ category: "extraService", productId: service._id, chargeType: "PER_BOOKING" }] }, status: "draft" });
      item.pricing = await buildAuthoritativeDraftQuote({ draft: item });
      await item.save();
      const policy = await buildPublicPolicyContract(item);
      await acceptDraftTermsService({ draftId: item._id, userId: user._id, accepted: true, locale: "en", termsVersion: policy.legalDocuments.terms.version, privacyVersion: policy.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(item) });
      return { draftId: item._id, itemId: service._id, paymentOptions: { ...options, draftId: item._id } };
    };

    await t.test("limited inventory: concurrent payment requests reserve only one unit", { timeout: 30000, skip: Boolean(process.env.PRICE_CONSENT_ONLY) }, async (holdTest) => {
      const fixture = await limitedFixture();
      let arrivals = 0, release;
      const barrier = new Promise((resolve) => { release = resolve; });
      const exec = mongoose.Query.prototype.exec;
      holdTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(fixture.draftId) && arrivals < 2) { arrivals += 1; if (arrivals === 2) release(); await barrier; }
        return exec.apply(this, args);
      });
      const outcomes = await Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions), initializePublicPaymentService(fixture.paymentOptions)]);
      const holds = await InventoryHold.find({ draftBooking: fixture.draftId }).lean();
      const inventory = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
      const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
      const savedDraft = await DraftBooking.findById(fixture.draftId).lean();
      holdTest.diagnostic(JSON.stringify({ outcomes: outcomes.map((item) => item.status === "fulfilled" ? { status: item.status, transactionId: item.value?.paymentTransactionId } : { status: item.status, name: item.reason?.name, code: item.reason?.code, message: item.reason?.message, labels: item.reason?.errorLabels }), draft: { status: savedDraft.status, version: savedDraft.__v, total: savedDraft.pricing.total }, payments: payments.map((item) => ({ id: item._id, status: item.status, amount: item.amount })), holds: holds.map((item) => ({ status: item.status, transactionId: item.paymentTransaction })), total: inventory.total, reserved: inventory.reserved, available: inventory.available, providerRequests: requests }));
      assert.equal(arrivals, 2);
      assert.ok(outcomes.some((item) => item.status === "fulfilled"));
      assert.equal(holds.length, 1);
      assert.equal(holds[0].status, "held");
      assert.equal(payments.length, 1);
      assert.equal(String(holds[0].paymentTransaction), String(payments[0]._id));
      assert.notEqual(payments[0].status, "failed");
      assert.equal(inventory.reserved, 1);
      assert.equal(inventory.available, 0);
      assert.equal(requests, 1);
    });

    if (process.env.PROVIDER_CONCURRENCY_ONLY) return;

    await t.test("released inventory does not consume capacity and a later active hold does", { skip: Boolean(process.env.PRICE_CONSENT_ONLY) }, async () => {
      const fixture = await limitedFixture();
      const startDate = new Date(2031, 9, 2);
      const endDate = new Date(2031, 9, 3);
      const input = { draftBooking: fixture.draftId, inventoryReservations: [{ inventoryType: "extraService", reservationMode: "PERIOD", itemId: fixture.itemId, startDate, endDate, quantity: 1 }] };
      const first = await createInventoryHoldService({ ...input, idempotencyKey: `release-test:${fixture.draftId}:first` });
      await releaseInventoryHoldService({ holdId: first._id });
      const released = await InventoryHold.findById(first._id).lean();
      const afterRelease = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
      assert.equal(released.status, "released");
      assert.equal(released.isActive, false);
      assert.equal(afterRelease.reserved, 0);
      assert.equal(afterRelease.available, 1);
      const second = await createInventoryHoldService({ ...input, idempotencyKey: `release-test:${fixture.draftId}:second` });
      const afterReserve = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
      assert.equal(second.status, "held");
      assert.equal(afterReserve.reserved, 1);
      assert.equal(afterReserve.available, 0);
    });

    await t.test("limited inventory: retry after commit reuses a single hold", { skip: Boolean(process.env.PRICE_CONSENT_ONLY) }, async (holdTest) => {
      const fixture = await limitedFixture();
      let injected = false;
      const exec = mongoose.Query.prototype.exec;
      holdTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!injected && this.model === PaymentProvider && this.op === "findOne") { injected = true; throw new Error("TEST_POST_COMMIT_FAILURE"); }
        return exec.apply(this, args);
      });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), /TEST_POST_COMMIT_FAILURE/);
      holdTest.mock.restoreAll();
      const first = await initializePublicPaymentService(fixture.paymentOptions);
      const again = await initializePublicPaymentService(fixture.paymentOptions);
      const holds = await InventoryHold.find({ draftBooking: fixture.draftId }).lean();
      const inventory = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
      holdTest.diagnostic(JSON.stringify({ holds: holds.map((item) => item.status), reserved: inventory.reserved, providerRequests: requests, firstId: String(first.paymentTransactionId), retryId: String(again.paymentTransactionId) }));
      assert.equal(String(first.paymentTransactionId), String(again.paymentTransactionId));
      assert.equal(holds.length, 1);
      assert.equal(holds[0].status, "held");
      assert.equal(inventory.reserved, 1);
      assert.equal(requests, 1);
    });

    await t.test("limited inventory: failed reservation releases partial inventory before provider", { skip: Boolean(process.env.PRICE_CONSENT_ONLY) }, async (holdTest) => {
      const fixture = await limitedFixture({ secondDayAvailable: false });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions));
      const holds = await InventoryHold.find({ draftBooking: fixture.draftId }).lean();
      const inventory = await Inventory.find({ inventoryType: "extraService", itemId: fixture.itemId }).sort({ date: 1 }).lean();
      const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
      holdTest.diagnostic(JSON.stringify({ holds: holds.map((item) => item.status), reserved: inventory.map((item) => item.reserved), total: inventory.map((item) => item.total), payments: payments.map((item) => item.status), providerRequests: requests }));
      assert.equal(holds.length, 1);
      assert.equal(holds[0].status, "released");
      assert.equal(holds[0].isActive, false);
      assert.deepEqual(inventory.map((item) => item.reserved), [0, 0]);
      assert.deepEqual(inventory.map((item) => item.available), [1, 0]);
      assert.equal(payments.length, 1);
      assert.equal(payments[0].status, "failed");
      assert.equal(requests, 0);
    });

    await t.test("policy and pricing snapshots remain unchanged when initialization transaction rolls back", { skip: Boolean(process.env.PRICE_CONSENT_ONLY) }, async (policyTest) => {
      const fixture = await limitedFixture();
      const before = await DraftBooking.findById(fixture.draftId).lean();
      const exec = mongoose.Query.prototype.exec;
      let injected = false;
      policyTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!injected && this.model === PaymentMethod && this.op === "findOne" && this.getOptions().session) {
          injected = true;
          throw new Error("TEST_POLICY_ROLLBACK");
        }
        return exec.apply(this, args);
      });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), /TEST_POLICY_ROLLBACK/);
      const after = await DraftBooking.findById(fixture.draftId).lean();
      const payments = await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId });
      policyTest.diagnostic(JSON.stringify({ injected, beforeVersion: before.__v, afterVersion: after.__v, beforeCapturedAt: before.cancellationPolicySnapshot?.capturedAt, afterCapturedAt: after.cancellationPolicySnapshot?.capturedAt, beforeTotal: before.pricing.total, afterTotal: after.pricing.total, payments, providerRequests: requests }));
      assert.equal(injected, true);
      assert.deepEqual(after.pricing, before.pricing);
      assert.deepEqual(after.cancellationPolicySnapshot, before.cancellationPolicySnapshot);
      assert.deepEqual(after.componentCancellationPolicies, before.componentCancellationPolicies);
      assert.deepEqual(after.componentPricingSnapshots, before.componentPricingSnapshots);
      assert.equal(payments, 0);
      assert.equal(requests, 0);
    });

    await t.test("PRICE_CHANGED updates the draft without creating a payment when no payment is active", async (priceTest) => {
      const fixture = await limitedFixture();
      const before = await DraftBooking.findById(fixture.draftId).lean();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      const [result] = await Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions)]);
      const after = await DraftBooking.findById(fixture.draftId).lean();
      const payments = await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId });
      priceTest.diagnostic(JSON.stringify({ code: result.reason?.code, beforeTotal: before.pricing.total, afterTotal: after.pricing.total, beforeVersion: before.__v, afterVersion: after.__v, payments, providerRequests: requests }));
      assert.equal(result.status, "rejected");
      assert.equal(result.reason.code, "PRICE_CHANGED");
      assert.equal(after.pricing.total, 150);
      assert.equal(after.__v, before.__v + 1);
      assert.equal(payments, 0);
      assert.equal(requests, 0);
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
      const fingerprint = after.priceChangeConsent.pricingFingerprint;
      await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: fingerprint });
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 175 } });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      await assert.rejects(acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: fingerprint }), ({ code }) => code === "PRICE_CHANGED");
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
    });

    await t.test("advance balance rejects pending price consent without creating financial resources", async () => {
      const fixture = await limitedFixture();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      const before = await DraftBooking.findById(fixture.draftId).lean();
      await assert.rejects(payDraftWithAdvanceBalanceService({ draftId: fixture.draftId, userId: user._id, configurationId: new mongoose.Types.ObjectId(), amount: 1, currency: "SAR" }), ({ code }) => code === "PRICE_CHANGED");
      const after = await DraftBooking.findById(fixture.draftId).lean();
      assert.equal(after.__v, before.__v);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId }), 0);
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: user._id }), 0);
    });

    await t.test("advance balance accepted price is debited once across concurrent requests and retry", async (walletTest) => {
      const fixture = await limitedFixture();
      await PaymentMethod.create({ code: "ADVANCE_BALANCE", nameAr: "رصيد", nameEn: "Balance", type: "offline" });
      const configuration = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "ADVANCE_BALANCE", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true, advanceBalancePolicy: { customer: { enabled: true } } });
      await AdvanceBalanceAccount.create({ user: user._id, currency: "SAR", availableAmount: 1000 });
      const paymentOptions = { ...fixture.paymentOptions, configurationId: configuration._id, paymentMethodCode: "ADVANCE_BALANCE" };
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      await assert.rejects(initializePublicPaymentService(paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      const pending = await DraftBooking.findById(fixture.draftId).lean();
      await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: pending.priceChangeConsent.pricingFingerprint });
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 175 } });
      await assert.rejects(initializePublicPaymentService(paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      await assert.rejects(acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: pending.priceChangeConsent.pricingFingerprint }), ({ code }) => code === "PRICE_CHANGED");
      const latest = await DraftBooking.findById(fixture.draftId).lean();
      await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: latest.priceChangeConsent.pricingFingerprint });
      const outcomes = await Promise.allSettled([initializePublicPaymentService(paymentOptions), initializePublicPaymentService(paymentOptions)]);
      const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
      const holds = await InventoryHold.find({ draftBooking: fixture.draftId }).lean();
      const ledger = await AdvanceBalanceLedger.find({ user: user._id }).lean();
      const account = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
      const savedDraft = await DraftBooking.findById(fixture.draftId).lean();
      walletTest.diagnostic(JSON.stringify({ outcomes: outcomes.map((value) => value.status === "fulfilled" ? value.value.action : value.reason?.code || value.reason?.message), payments: payments.map((value) => value.status), holds: holds.map((value) => value.status), ledger: ledger.length, available: account.availableAmount, draftStatus: savedDraft.status }));
      assert.ok(outcomes.some((value) => value.status === "fulfilled"));
      assert.equal(payments.length, 1);
      assert.equal(ledger.length, 1);
      assert.equal(account.availableAmount, 825);
      const retry = await initializePublicPaymentService(paymentOptions);
      assert.equal(String(retry.paymentTransactionId), String(payments[0]._id));
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: user._id }), 1);
    });

    for (const methodCode of ["CASH", "BANK_TRANSFER", "CREDIT"]) {
      await t.test(`${methodCode} rejects unapproved pricing and creates at most one payment after consent`, async (methodTest) => {
        const fixture = await limitedFixture();
        await PaymentMethod.create({ code: methodCode, nameAr: "اختبار", nameEn: methodCode, type: methodCode === "CASH" ? "cash" : "offline" });
        const account = methodCode === "BANK_TRANSFER" ? await BankAccount.create({ bankNameAr: "بنك", accountNameAr: "حساب", iban: "SA0380000000000000000000", currency: "SAR", isActive: true, isPublic: true }) : null;
        const configuration = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: methodCode, configurationType: account ? "BANK_ACCOUNT" : "MANUAL", bankAccountIds: account ? [account._id] : [], supportedCurrencies: ["SAR"], isActive: true, ...(methodCode === "CREDIT" ? { creditPolicy: { customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 1000, defaultTermsDays: 30, currency: "SAR" } } } : {}) });
        const paymentOptions = { ...fixture.paymentOptions, configurationId: configuration._id, paymentMethodCode: methodCode, ...(account ? { selectedBankAccountId: account._id } : {}) };
        await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
        await assert.rejects(initializePublicPaymentService(paymentOptions), ({ code }) => code === "PRICE_CHANGED");
        await assert.rejects(initializePublicPaymentService(paymentOptions), ({ code }) => code === "PRICE_CHANGED");
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId }), 0);
        const pending = await DraftBooking.findById(fixture.draftId).lean();
        await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: pending.priceChangeConsent.pricingFingerprint });
        await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 175 } });
        await assert.rejects(initializePublicPaymentService(paymentOptions), ({ code }) => code === "PRICE_CHANGED");
        await assert.rejects(acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: pending.priceChangeConsent.pricingFingerprint }), ({ code }) => code === "PRICE_CHANGED");
        const latest = await DraftBooking.findById(fixture.draftId).lean();
        await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: latest.priceChangeConsent.pricingFingerprint });
        const outcomes = await Promise.allSettled([initializePublicPaymentService(paymentOptions), initializePublicPaymentService(paymentOptions)]);
        const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
        const holds = await InventoryHold.find({ draftBooking: fixture.draftId }).lean();
        const stored = await DraftBooking.findById(fixture.draftId).lean();
        methodTest.diagnostic(JSON.stringify({ outcomes: outcomes.map((value) => value.status === "fulfilled" ? value.value.action : value.reason?.code || value.reason?.message), payments: payments.map((value) => ({ status: value.status, amount: value.amount })), holds: holds.map((value) => ({ status: value.status, active: value.isActive })), draftStatus: stored.status }));
        assert.ok(outcomes.some((value) => value.status === "fulfilled"));
        for (const outcome of outcomes.filter((value) => value.status === "rejected")) assert.equal(outcome.reason.code, "DRAFT_CONCURRENT_UPDATE");
        assert.equal(payments.length, 1);
        assert.equal(payments[0].amount, 175);
        assert.equal(holds.filter((value) => value.isActive).length, 1);
        const retry = await initializePublicPaymentService(paymentOptions);
        assert.equal(String(retry.paymentTransactionId), String(payments[0]._id));
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 1);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId, isActive: true }), 1);
      });
    }

    await t.test("advance balance rolls back payment, balance, and inventory when ledger creation fails", async (rollbackTest) => {
      const fixture = await limitedFixture();
      const configuration = await PaymentConfiguration.findOne({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "ADVANCE_BALANCE" }).lean();
      const before = await DraftBooking.findById(fixture.draftId).lean();
      const balanceBefore = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
      const ledgerBefore = await AdvanceBalanceLedger.countDocuments({ user: user._id });
      rollbackTest.mock.method(AdvanceBalanceLedger, "create", async () => { throw new Error("TEST_LEDGER_ROLLBACK"); });
      await assert.rejects(payDraftWithAdvanceBalanceService({ draftId: fixture.draftId, userId: user._id, configurationId: configuration._id, amount: 100, currency: "SAR" }), /TEST_LEDGER_ROLLBACK/);
      const after = await DraftBooking.findById(fixture.draftId).lean();
      const balanceAfter = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
      const inventory = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
      assert.equal(after.__v, before.__v);
      assert.deepEqual(after.pricing, before.pricing);
      assert.equal(balanceAfter.availableAmount, balanceBefore.availableAmount);
      assert.equal(await AdvanceBalanceLedger.countDocuments({ user: user._id }), ledgerBefore);
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId }), 0);
      assert.equal(inventory.reserved, 0);
      assert.equal(inventory.available, 1);
    });

    for (const methodCode of ["CASH", "BANK_TRANSFER", "CREDIT"]) {
      await t.test(`${methodCode} transaction failure leaves no payment or inventory hold`, async (rollbackTest) => {
        const fixture = await limitedFixture();
        const configuration = await PaymentConfiguration.findOne({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: methodCode }).lean();
        const before = await DraftBooking.findById(fixture.draftId).lean();
        rollbackTest.mock.method(PaymentTransaction, "create", async () => { throw new Error("TEST_PAYMENT_ROLLBACK"); });
        await assert.rejects(initializePublicPaymentService({ ...fixture.paymentOptions, configurationId: configuration._id, paymentMethodCode: methodCode }), /TEST_PAYMENT_ROLLBACK/);
        const after = await DraftBooking.findById(fixture.draftId).lean();
        const inventory = await Inventory.findOne({ inventoryType: "extraService", itemId: fixture.itemId }).lean();
        assert.deepEqual(after.pricing, before.pricing);
        assert.equal(after.status, before.status);
        assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
        assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId }), 0);
        assert.equal(inventory.reserved, 0);
        assert.equal(inventory.available, 1);
      });
    }

    if (process.env.PRICE_CONSENT_ONLY) return;

    await t.test("PRICE_CHANGED cannot rewrite a draft with an active payment", async (priceTest) => {
      const fixture = await limitedFixture();
      await initializePublicPaymentService(fixture.paymentOptions);
      const before = await DraftBooking.findById(fixture.draftId).lean();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 200 } });
      const [retry] = await Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions)]);
      const after = await DraftBooking.findById(fixture.draftId).lean();
      const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
      priceTest.diagnostic(JSON.stringify({ retry: retry.status, code: retry.reason?.code, beforeTotal: before.pricing.total, afterTotal: after.pricing.total, beforeVersion: before.__v, afterVersion: after.__v, amounts: payments.map((payment) => payment.amount), providerRequests: requests }));
      assert.equal(payments.length, 1);
      assert.equal(after.pricing.total, payments[0].amount);
      assert.deepEqual(after.pricing, before.pricing);
      assert.equal(requests, 1);
    });

    await t.test("approved price permits provider initialization without duplicate transactions", async () => {
      const fixture = await limitedFixture();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      const pending = await DraftBooking.findById(fixture.draftId).lean();
      await acceptDraftPriceChangeService({ draftId: fixture.draftId, userId: user._id, accepted: true, pricingFingerprint: pending.priceChangeConsent.pricingFingerprint });
      const outcomes = await Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions), initializePublicPaymentService(fixture.paymentOptions)]);
      const payments = await PaymentTransaction.find({ draftBooking: fixture.draftId }).lean();
      assert.ok(outcomes.some((outcome) => outcome.status === "fulfilled"));
      assert.equal(payments.length, 1);
      assert.equal(payments[0].amount, 150);
    });

    await t.test("PRICE_CHANGED save conflicts with a concurrent draft edit", async (priceTest) => {
      const fixture = await limitedFixture();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      const alternate = await ExtraService.create({ nameAr: "خدمة بديلة", nameEn: "Alternative", pricing: { basePrice: 200, currency: "SAR" }, isAlwaysAvailable: true, isActive: true });
      let signalReached, release;
      const reached = new Promise((resolve) => { signalReached = resolve; });
      const resume = new Promise((resolve) => { release = resolve; });
      const exec = mongoose.Query.prototype.exec;
      let paused = false;
      priceTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!paused && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(fixture.draftId) && this.getUpdate()?.$set?.pricing?.total === 150) {
          paused = true; signalReached(); await resume;
        }
        return exec.apply(this, args);
      });
      const pending = Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions)]);
      await reached;
      try {
        await updateDraftBooking({ draftId: fixture.draftId, userId: user._id, data: { data: { selectedProducts: [{ category: "extraService", productId: alternate._id, chargeType: "PER_BOOKING" }] } } });
      } finally { release(); }
      const [payment] = await pending;
      const after = await DraftBooking.findById(fixture.draftId).lean();
      const payments = await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId });
      priceTest.diagnostic(JSON.stringify({ payment: payment.status, error: payment.reason?.name, code: payment.reason?.code, total: after.pricing.total, version: after.__v, payments, providerRequests: requests }));
      assert.equal(payment.status, "rejected");
      assert.equal(payment.reason.code, "PRICE_CHANGED");
      assert.notEqual(payment.reason.name, "VersionError");
      assert.equal(after.pricing.total, 200);
      assert.equal(payments, 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId, isActive: true }), 0);
      assert.equal(requests, 0);
      await assert.rejects(initializePublicPaymentService(fixture.paymentOptions), ({ code }) => code === "PRICE_CHANGED");
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
    });

    await t.test("price refresh concurrent with a non-pricing edit returns a business conflict", { timeout: 30000 }, async (conflictTest) => {
      const fixture = await limitedFixture();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricing.basePrice": 150 } });
      let signalReached, release;
      const reached = new Promise((resolve) => { signalReached = resolve; });
      const resume = new Promise((resolve) => { release = resolve; });
      const exec = mongoose.Query.prototype.exec;
      let paused = false;
      conflictTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!paused && this.model === DraftBooking && this.op === "findOneAndUpdate" && this.getOptions().session && String(this.getFilter()._id) === String(fixture.draftId) && this.getUpdate()?.$set?.pricing?.total === 150) {
          paused = true; signalReached(); await resume;
        }
        return exec.apply(this, args);
      });
      const pending = Promise.allSettled([initializePublicPaymentService(fixture.paymentOptions)]);
      await reached;
      try {
        await DraftBooking.updateOne({ _id: fixture.draftId }, { $set: { "customer.name": "Updated" }, $inc: { __v: 1 } });
      } finally { release(); }
      const [payment] = await pending;
      assert.equal(payment.status, "rejected");
      assert.equal(payment.reason.code, "DRAFT_CONCURRENT_UPDATE");
      assert.notEqual(payment.reason.name, "VersionError");
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: fixture.draftId }), 0);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: fixture.draftId, isActive: true }), 0);
      assert.equal(requests, 0);
    });

    await t.test("draft admin discount is audited, reflected in payment and locked afterwards", async (discountTest) => {
      const fixture = await limitedFixture();
      const req = { user: { _id: user._id, role: "admin" }, headers: {}, method: "PUT", originalUrl: "/test/admin-discount" };
      const set = (discount, reason = "approved") => setDraftAdminDiscountService({ draftId: fixture.draftId, discount, reason, req });
      await assert.rejects(setDraftAdminDiscountService({ draftId: fixture.draftId, discount: { type: "FIXED", value: 10 }, req }), ({ code }) => code === "ADMIN_DISCOUNT_REASON_REQUIRED");
      assert.equal((await set({ type: "FIXED", value: 10 })).total, 90);
      assert.equal((await set({ type: "PERCENTAGE", value: 20 })).total, 80);
      assert.equal((await set(null)).total, 100);
      assert.equal((await set({ type: "FIXED", value: 25 })).total, 75);
      const result = await initializePublicPaymentService(fixture.paymentOptions);
      const draft = await DraftBooking.findById(fixture.draftId).lean();
      const payment = await PaymentTransaction.findById(result.paymentTransactionId).lean();
      const audit = await AuditLog.find({ entity: "draft_booking", entityId: fixture.draftId, "metadata.operation": "draft_admin_discount" }).sort({ createdAt: 1 }).lean();
      assert.equal(draft.pricing.total, 75);
      assert.equal(draft.pricing.draftAdminDiscountAmount, 25);
      assert.equal(payment.amount, 75);
      assert.deepEqual(audit.map((item) => item.action), ["create", "update", "delete", "create"]);
      await assert.rejects(set({ type: "FIXED", value: 30 }), ({ code }) => code === "DRAFT_PAYMENT_IN_PROGRESS");
      discountTest.diagnostic(JSON.stringify({ total: draft.pricing.total, paymentAmount: payment.amount, audit: audit.map((item) => item.action), providerRequests: requests }));
    });

    await t.test("winning admin discount retains coupon candidate without claiming it", async (discountTest) => {
      const fixture = await limitedFixture();
      await ExtraService.updateOne({ _id: fixture.itemId }, { $set: { "pricingPolicy.couponEligible": true, "pricingPolicy.tax": { enabled: true, rate: 15, inclusive: false } } });
      const coupon = await Coupon.create({ code: `ADMIN${Date.now()}${process.pid}`, discountType: "FIXED", value: 20, currency: "SAR", isActive: true });
      await applyDraftCouponService({ draftId: fixture.draftId, userId: user._id, code: coupon.code });
      const req = { user: { _id: user._id, role: "admin" }, headers: {}, method: "PUT", originalUrl: "/test/admin-discount" };
      const quote = await setDraftAdminDiscountService({ draftId: fixture.draftId, discount: { type: "FIXED", value: 25 }, reason: "approved", req });
      assert.equal(quote.draftAdminDiscountAmount, 25);
      assert.equal(quote.taxAmount, 11.25);
      assert.equal(quote.total, 86.25);
      assert.equal(quote.coupon, null);
      assert.equal(quote.couponCandidate.code, coupon.code);
      const result = await initializePublicPaymentService(fixture.paymentOptions);
      const payment = await PaymentTransaction.findById(result.paymentTransactionId).lean();
      const savedDraft = await DraftBooking.findById(fixture.draftId).lean();
      const savedCoupon = await Coupon.findById(coupon._id).select("+usageRecords").lean();
      const audit = await AuditLog.findOne({ entity: "draft_booking", entityId: fixture.draftId, "metadata.operation": "draft_admin_discount", action: "create" }).lean();
      assert.equal(savedDraft.pricing.draftAdminDiscountAmount, 25);
      assert.equal(savedDraft.pricing.taxAmount, 11.25);
      assert.equal(savedDraft.pricing.total, 86.25);
      assert.equal(payment.amount, savedDraft.pricing.total);
      assert.ok(audit);
      assert.equal(savedCoupon.usageRecords.length, 0);
      discountTest.diagnostic(JSON.stringify({ total: quote.total, paymentAmount: payment.amount, couponClaims: savedCoupon.usageRecords.length }));
    });

    await t.test("admin discount and pricing roll back if audit write fails", async (discountTest) => {
      const fixture = await limitedFixture();
      const before = await DraftBooking.findById(fixture.draftId).lean();
      discountTest.mock.method(AuditLog, "create", async () => { throw new Error("TEST_AUDIT_FAILURE"); });
      await assert.rejects(setDraftAdminDiscountService({ draftId: fixture.draftId, discount: { type: "FIXED", value: 25 }, reason: "approved", req: { user: { _id: user._id }, headers: {} } }), /TEST_AUDIT_FAILURE/);
      const after = await DraftBooking.findById(fixture.draftId).lean();
      assert.equal(after.__v, before.__v);
      assert.equal(after.pricing.total, before.pricing.total);
      assert.equal(after.draftAdminDiscount, null);
    });

    await t.test("concurrent admin discount cannot overwrite a started payment", async (discountTest) => {
      const fixture = await limitedFixture();
      let signal, release;
      const reached = new Promise((resolve) => { signal = resolve; });
      const resume = new Promise((resolve) => { release = resolve; });
      const save = DraftBooking.prototype.save;
      let paused = false;
      discountTest.mock.method(DraftBooking.prototype, "save", async function (...args) {
        if (!paused && String(this._id) === String(fixture.draftId) && this.isModified("draftAdminDiscount") && args[0]?.session) {
          paused = true; signal(); await resume;
        }
        return save.apply(this, args);
      });
      const change = Promise.allSettled([setDraftAdminDiscountService({ draftId: fixture.draftId, discount: { type: "FIXED", value: 25 }, reason: "approved", req: { user: { _id: user._id }, headers: {} } })]);
      await reached;
      let payment;
      try { payment = await initializePublicPaymentService(fixture.paymentOptions); } finally { release(); }
      const [outcome] = await change;
      const saved = await DraftBooking.findById(fixture.draftId).lean();
      const transaction = await PaymentTransaction.findById(payment.paymentTransactionId).lean();
      assert.equal(outcome.status, "rejected");
      assert.equal(saved.draftAdminDiscount, null);
      assert.equal(saved.pricing.total, transaction.amount);
      assert.equal(transaction.amount, 100);
      discountTest.diagnostic(JSON.stringify({ error: outcome.reason?.code || outcome.reason?.name, total: saved.pricing.total, amount: transaction.amount }));
    });
  } finally {
    t.mock.restoreAll();
    if (provider.listening) await new Promise((resolve) => provider.close(resolve));
    await mongoose.disconnect();
    if (replica) await replica.stop();
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

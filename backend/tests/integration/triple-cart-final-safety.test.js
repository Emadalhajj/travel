import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Trip from "../../models/transportition/trip-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import LegalDocument from "../../models/legal-document-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { updateDraftCartService, acceptDraftPriceChangeService, acceptDraftTermsService } from "../../services/draft-bookings/draft-booking-service.js";
import { buildPublicPolicyContract, getApplicablePolicyVersions } from "../../services/policies/cancellation-policy-service.js";
import { initializePublicPaymentService } from "../../services/payment/initialize-public-payment-service.js";
import { releaseInventoryHoldService } from "../../services/booking/inventory-hold-service.js";

test("triple cart final safety on replica set", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("Set TEST_MONGOD_BINARY to run an isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_triple_final_${Date.now()}_${process.pid}` });
    await Promise.all([Inventory.init(), InventoryHold.init(), PaymentTransaction.init(), Booking.init()]);
    const owner = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 8, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const trip = await Trip.create({ nameAr: "رحلة", nameEn: "Trip", type: "LAND", subtype: "TOUR", source: "MANUAL", pricing: { basePrice: 150 }, createdBy: owner, isActive: true });
    const departure = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2035, 0, 2, 12), status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    const extras = await ExtraService.create([50, 75].map((amount, index) => ({ nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, pricing: { basePrice: amount, currency: "SAR" }, isAlwaysAvailable: index === 0, isActive: true })));
    for (const day of [1, 2]) {
      await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, day), total: 8, available: 8, isActive: true });
      await Inventory.create({ inventoryType: "extraService", itemId: extras[1]._id, date: new Date(2035, 0, day), total: 4, available: 4, isActive: true });
    }
    await Inventory.create({ inventoryType: "tripDeparture", itemId: departure._id, date: new Date(2035, 0, 2), total: 8, available: 8, isActive: true });
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "final-test", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "BANK_TRANSFER", nameAr: "تحويل", nameEn: "Bank transfer", type: "offline" });
    const bank = await BankAccount.create({ bankNameAr: "بنك", accountNameAr: "حساب", iban: "SA0380000000000000000000", currency: "SAR", isActive: true, isPublic: true });
    const config = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "BANK_TRANSFER", configurationType: "BANK_ACCOUNT", bankAccountIds: [bank._id], supportedCurrencies: ["SAR"], isActive: true });
    const roomItem = { type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-03", roomsCount: 1, adults: 1 } };
    const tripItem = { type: "TRIP_DEPARTURE", productId: departure._id, tripId: trip._id };
    const extraItems = extras.map((extra) => ({ type: "EXTRA_SERVICE", productId: extra._id }));
    const createDraft = async () => {
      const draft = await DraftBooking.create({ user: owner, status: "draft", customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
      const common = { draftId: draft._id, userId: owner, travelersCount: 1, startDate: "2035-01-01", endDate: "2035-01-03" };
      const cart = await updateDraftCartService({ ...common, expectedVersion: draft.__v, items: [roomItem, tripItem, ...extraItems] });
      await acceptDraftPriceChangeService({ draftId: draft._id, userId: owner, accepted: true, pricingFingerprint: cart.priceChangeConsent.pricingFingerprint });
      const accepted = await DraftBooking.findById(draft._id);
      const contract = await buildPublicPolicyContract(accepted);
      await acceptDraftTermsService({ draftId: draft._id, userId: owner, accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: await getApplicablePolicyVersions(accepted) });
      return { common, cart, options: { draftId: draft._id, userId: owner, configurationId: config._id, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "BANK_TRANSFER", selectedBankAccountId: bank._id } };
    };
    await t.test("bank transfer wins against cart modification", async (raceTest) => {
      const { common, cart, options } = await createDraft();
      const before = await DraftBooking.findById(common.draftId);
      const original = mongoose.Query.prototype.exec;
      let signal;
      let release;
      let intercepted = false;
      const paused = new Promise((resolve) => { signal = resolve; });
      const gate = new Promise((resolve) => { release = resolve; });
      raceTest.mock.method(mongoose.Query.prototype, "exec", async function (...args) {
        if (!intercepted && this.model === DraftBooking && this.op === "findOne" && this.getOptions().session && this.getFilter().user && String(this.getFilter()._id) === String(common.draftId)) {
          intercepted = true;
          signal();
          await gate;
        }
        return original.apply(this, args);
      });
      const edit = Promise.allSettled([updateDraftCartService({ ...common, expectedVersion: before.__v, items: [extraItems[0]] })]);
      await paused;
      let payment;
      try { payment = await initializePublicPaymentService(options); } finally { release(); }
      const [result] = await edit;
      raceTest.mock.restoreAll();
      assert.equal(result.status, "rejected");
      assert.ok(["DRAFT_CONCURRENT_UPDATE", "DRAFT_PAYMENT_IN_PROGRESS"].includes(result.reason.code), result.reason.code);
      const latest = await DraftBooking.findById(common.draftId);
      assert.equal(latest.pricing.total, cart.pricing.total);
      assert.deepEqual(latest.pricing.lines.map((line) => String(line.sourceId)), cart.pricing.lines.map((line) => String(line.sourceId)));
      await assert.rejects(updateDraftCartService({ ...common, expectedVersion: latest.__v, items: [extraItems[0]] }), ({ code }) => code === "DRAFT_PAYMENT_IN_PROGRESS");
      const retry = await initializePublicPaymentService(options);
      assert.equal(String(payment.paymentTransactionId), String(retry.paymentTransactionId));
      assert.equal(await PaymentTransaction.countDocuments({ draftBooking: common.draftId }), 1);
      assert.equal(await InventoryHold.countDocuments({ draftBooking: common.draftId, status: "held" }), 1);
      assert.equal(await Booking.countDocuments({ sourceDraft: common.draftId }), 0);
      const hold = await InventoryHold.findOne({ draftBooking: common.draftId, status: "held" });
      await releaseInventoryHoldService({ holdId: hold._id, reason: "test cleanup" });
    });
    await t.test("partial inventory failure releases earlier reservations and retry is safe", async (holdTest) => {
      const { common, options } = await createDraft();
      await Inventory.updateOne({ inventoryType: "extraService", itemId: extras[1]._id, date: new Date(2035, 0, 2) }, { $set: { total: 0, available: 0 } });
      const before = await Inventory.find({ itemId: { $in: [room._id, departure._id, extras[1]._id] } }).sort({ _id: 1 }).lean();
      await assert.rejects(initializePublicPaymentService(options), ({ code }) => code === "INVENTORY_UNAVAILABLE_ON_DATE");
      const holds = await InventoryHold.find({ draftBooking: common.draftId }).lean();
      const payments = await PaymentTransaction.find({ draftBooking: common.draftId }).lean();
      const after = await Inventory.find({ itemId: { $in: [room._id, departure._id, extras[1]._id] } }).sort({ _id: 1 }).lean();
      holdTest.diagnostic(JSON.stringify({ holds: holds.map((hold) => hold.status), payments: payments.map((payment) => payment.status), before: before.map((item) => item.reserved), after: after.map((item) => item.reserved) }));
      assert.equal(holds.length, 1);
      assert.equal(holds[0].status, "released");
      assert.equal(holds[0].isActive, false);
      assert.deepEqual(holds[0].inventoryReservations.map((item) => item.inventoryType), ["roomType", "tripDeparture", "extraService"]);
      assert.deepEqual(after.map((item) => item.reserved), before.map((item) => item.reserved));
      assert.deepEqual(after.map((item) => item.available), before.map((item) => item.available));
      assert.equal(payments.length, 1);
      assert.equal(payments[0].status, "failed");
      assert.equal(await Booking.countDocuments({ sourceDraft: common.draftId }), 0);
      await assert.rejects(initializePublicPaymentService(options));
      assert.equal(await InventoryHold.countDocuments({ draftBooking: common.draftId, status: "held" }), 0);
      assert.equal(await Booking.countDocuments({ sourceDraft: common.draftId }), 0);
      const retryPayments = await PaymentTransaction.find({ draftBooking: common.draftId }).lean();
      assert.ok(retryPayments.every((payment) => payment.status === "failed"));
      const retryInventory = await Inventory.find({ itemId: { $in: [room._id, departure._id, extras[1]._id] } }).sort({ _id: 1 }).lean();
      assert.deepEqual(retryInventory.map((item) => item.reserved), before.map((item) => item.reserved));
    });
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

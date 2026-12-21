import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Inventory from "../../models/inventory-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";
import { createInventoryHoldService } from "../../services/booking/inventory-hold-service.js";
import { createDraftPaymentCurrencyQuoteService, acceptDraftPaymentCurrencyQuoteService, convertDraftToBooking } from "../../services/draft-bookings/draft-booking-service.js";

test("FX conversion requires captured evidence and freezes the payment quote", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] });
  try {
    await mongoose.connect(repl.getUri(), { dbName: `tr_test_fx_booking_${Date.now()}_${process.pid}` });
    const userId = new mongoose.Types.ObjectId();
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", capacity: { maxAdults: 2, maxChildren: 0 }, totalRooms: 6, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const day = new Date(2030, 9, 2);
    await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: day, total: 6, reserved: 0, blocked: 0, available: 6, isActive: true });
    let draft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", user: userId, customer: { name: "Test", phone: "0500000000" }, travelers: [{ travelerId: "a", fullName: "Test", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: room._id, checkIn: day, checkOut: new Date(2030, 9, 3), nights: 1, roomsCount: 1, adults: 1 }, status: "draft" });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft }); await draft.save();
    await PaymentCurrencySettings.create({ _id: "global", enabledCurrencies: ["SAR", "USD"], defaultCurrency: "SAR", exchangeRates: [{ fromCurrency: "SAR", toCurrency: "USD", rate: mongoose.Types.Decimal128.fromString("0.25"), source: "MANUAL", sourceReference: "test", validFrom: new Date(Date.now() - 1000), validUntil: new Date(Date.now() + 600000), isActive: true }] });
    draft = await createDraftPaymentCurrencyQuoteService({ draftId: draft._id, userId, expectedVersion: draft.__v, paymentCurrency: "USD" });
    draft = await acceptDraftPaymentCurrencyQuoteService({ draftId: draft._id, userId, expectedVersion: draft.__v, fingerprint: draft.paymentCurrencyQuote.fingerprint, accepted: true });
    const snapshot = draft.paymentCurrencyQuote.toObject();
    draft = await DraftBooking.findOneAndUpdate({ _id: draft._id, __v: draft.__v }, { $inc: { __v: 1 } }, { new: true });
    const transaction = await PaymentTransaction.create({ draftBooking: draft._id, user: userId, methodCode: "MADA", amount: 25, currency: "USD", status: "captured", providerHandoffStartedAt: new Date(), metadata: { draftVersion: draft.__v, paymentCurrencyQuote: snapshot }, financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: 25, currency: "USD", occurredAt: new Date(new Date(snapshot.validUntil).getTime() + 1000), evidenceSource: "PROVIDER" }] });
    const hold = await createInventoryHoldService({ idempotencyKey: `fx:${draft._id}`, draftBooking: draft._id, paymentTransaction: transaction._id, inventoryReservations: [{ inventoryType: "roomType", reservationMode: "PERIOD", itemId: room._id, startDate: day, endDate: new Date(2030, 9, 3), quantity: 1 }] });
    const convert = () => convertDraftToBooking({ draftId: draft._id, userId, inventoryHoldId: hold._id, paymentData: { paymentTransactionId: transaction._id, paymentMethod: "MADA", paidAmount: 25, currency: "USD" } });
    const [result, concurrent] = await Promise.all([convert(), convert()]);
    assert.equal(String(concurrent.booking._id), String(result.booking._id));
    assert.equal(result.booking.pricing.currency, "SAR");
    assert.equal(result.booking.pricing.total, 100);
    assert.equal(result.booking.paymentCurrencyQuote.paymentCurrency, "USD");
    assert.equal(result.booking.paidAmount, 25);
    assert.equal(result.booking.remainingAmount, 0);
    assert.equal(result.booking.paymentStatus, "paid");
    assert.equal(String((await convert()).booking._id), String(result.booking._id));
    assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
  } finally { await mongoose.disconnect(); await repl.stop(); }
});

import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import { updateDraftCartService, acceptDraftPriceChangeService } from "../../services/draft-bookings/draft-booking-service.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";

test("replica set saves currency totals and consent while mixed payment pricing remains blocked", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_currency_${Date.now()}_${process.pid}` });
    const owner = new mongoose.Types.ObjectId();
    const products = await ExtraService.create(["SAR", "USD", "EGP"].map((currency, index) => ({
      nameAr: `خدمة ${index}`, nameEn: `Service ${index}`, isActive: true,
      isAlwaysAvailable: true, pricing: { basePrice: 100 * (index + 1), currency },
    })));
    const initial = await DraftBooking.create({ user: owner, status: "draft" });
    const saved = await updateDraftCartService({ draftId: initial._id, userId: owner,
      expectedVersion: initial.__v, travelersCount: 1,
      items: products.map(({ _id }) => ({ type: "EXTRA_SERVICE", productId: _id })) });
    const restored = await DraftBooking.findById(saved._id);
    assert.equal(restored.pricing.total, null);
    assert.equal(restored.pricing.currency, null);
    assert.deepEqual(restored.pricing.currencyTotals.map(({ currency, total }) => [currency, total]), [["SAR", 100], ["USD", 200], ["EGP", 300]]);
    assert.equal(restored.pricing.currencyTotals[1].lines[0].currency, "USD");
    await acceptDraftPriceChangeService({ draftId: restored._id, userId: owner, accepted: true, pricingFingerprint: restored.priceChangeConsent.pricingFingerprint });
    await assert.rejects(() => buildAuthoritativeDraftQuote({ draft: restored }), ({ code }) => code === "PRICING_CURRENCY_MISMATCH");
    const booking = await Booking.create({ bookingNumber: `CURRENCY-${Date.now()}`, user: owner, bookingContext: "CUSTOM_PACKAGE", pricing: restored.pricing });
    assert.deepEqual((await Booking.findById(booking._id).lean()).pricing.currencyTotals.map(({ currency }) => currency), ["SAR", "USD", "EGP"]);
    const legacy = await DraftBooking.create({ user: owner, status: "draft", pricing: { total: 100, currency: "SAR" } });
    const legacyRestored = await DraftBooking.findById(legacy._id).lean();
    assert.equal(legacyRestored.pricing.total, 100);
    assert.equal(legacyRestored.pricing.currency, "SAR");
    assert.equal(legacyRestored.pricing.currencyTotals, undefined);
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

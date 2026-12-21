import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import ExtraService from "../../models/extra-services/extra-service-model.js";
import Booking from "../../models/booking/booking-model.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";
import { createDraftInventoryHoldEnsurer } from "../../services/draft-bookings/draft-inventory-hold-service.js";
import {
  buildBookingItemsFromDraft,
  buildBookingPricingFromDraft,
  resolveAuthoritativeBookingExtraServiceSnapshots,
} from "../../services/draft-bookings/draft-booking-service.js";
import { extractBookedServices } from "../../services/reports/report-service.js";

const serviceId = new mongoose.Types.ObjectId();
const dates = { startDate: "2026-11-01", endDate: "2026-11-04" };
const authoritativeService = (overrides = {}) => ({
  _id: serviceId,
  nameAr: "استقبال المطار",
  nameEn: "Airport welcome",
  pricing: { basePrice: 75, currency: "SAR" },
  pricingPolicy: {
    tax: { enabled: false, rate: 0, inclusive: false },
    discount: { enabled: false, type: "PERCENTAGE", value: 0 },
    couponEligible: false,
  },
  isAlwaysAvailable: false,
  isActive: true,
  isDeleted: false,
  ...overrides,
});

const draftWithSelection = (overrides = {}) => ({
  bookingContext: "SERVICE",
  serviceType: "EXTRA_SERVICE",
  travelers: [{}, {}, {}],
  program: { ...dates },
  data: {
    searchCriteria: { travelersCount: 3, ...dates },
    selectedProducts: [{
      type: "extraService",
      productId: serviceId,
      nameAr: "اسم مزيف",
      nameEn: "Fake name",
      price: 1,
      unitPrice: 1,
      subtotal: 1,
      quantity: 1,
      chargeType: "PER_BOOKING",
      pricingPolicy: { chargeType: "PER_UNIT" },
    }],
  },
  ...overrides,
});

const withMockedExtraService = async (value, callback) => {
  const original = ExtraService.findOne;
  let filter;
  ExtraService.findOne = (received) => {
    filter = received;
    return { lean: async () => value };
  };
  try {
    return await callback(() => filter);
  } finally {
    ExtraService.findOne = original;
  }
};

test("Extra Service pricing ignores client commercial fields and is PER_TRAVELER", async () => {
  await withMockedExtraService(authoritativeService(), async () => {
    const quote = await buildAuthoritativeDraftQuote({ draft: draftWithSelection() });
    const line = quote.lines[0];
    assert.equal(line.sourceId.toString(), serviceId.toString());
    assert.equal(line.chargeType, "PER_TRAVELER");
    assert.equal(line.quantity, 3);
    assert.equal(line.unitPrice, 75);
    assert.equal(line.subtotal, 225);
    assert.deepEqual(line.breakdown, {
      type: "EXTRA_SERVICE",
      isAlwaysAvailable: false,
    });
  });
});

test("Extra Service pricing requires active non-retired server record", async () => {
  await withMockedExtraService(null, async (getFilter) => {
    await assert.rejects(
      buildAuthoritativeDraftQuote({ draft: draftWithSelection() }),
      (error) => error.code === "PRICING_PRODUCT_UNAVAILABLE",
    );
    assert.equal(getFilter().isActive, true);
    assert.deepEqual(getFilter().isDeleted, { $ne: true });
  });
});

const extraLine = (overrides = {}) => ({
  sourceType: "EXTRA_SERVICE",
  sourceId: serviceId,
  chargeType: "PER_TRAVELER",
  quantity: 3,
  unitPrice: 75,
  subtotal: 225,
  breakdown: { type: "EXTRA_SERVICE", isAlwaysAvailable: false },
  ...overrides,
});

test("always-available Extra Service creates no inventory requirement", () => {
  const draft = draftWithSelection({
    pricing: { lines: [extraLine({ breakdown: { type: "EXTRA_SERVICE", isAlwaysAvailable: true } })] },
  });
  const result = buildInventoryRequirementsFromDraft({ draft });
  assert.equal(result.inventoryReservations.length, 0);
});

test("limited Extra Service creates authoritative period requirement", () => {
  const draft = draftWithSelection({ pricing: { lines: [extraLine()] } });
  const result = buildInventoryRequirementsFromDraft({ draft });
  assert.deepEqual(result.inventoryReservations, [{
    inventoryType: "extraService",
    reservationMode: "PERIOD",
    itemId: serviceId,
    startDate: dates.startDate,
    endDate: dates.endDate,
    quantity: 3,
    defaultTotal: 0,
  }]);
});

test("limited Extra Service rejects a missing or invalid period", () => {
  const draft = draftWithSelection({
    program: null,
    pricing: { lines: [extraLine()] },
    data: { selectedProducts: [], searchCriteria: {} },
  });
  assert.throws(
    () => buildInventoryRequirementsFromDraft({ draft }),
    (error) => error.code === "EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED",
  );
});

test("unverified legacy Extra Service line cannot bypass inventory", () => {
  const draft = draftWithSelection({ pricing: { lines: [extraLine({ breakdown: undefined })] } });
  assert.throws(
    () => buildInventoryRequirementsFromDraft({ draft }),
    (error) => error.code === "EXTRA_SERVICE_INVENTORY_POLICY_REQUIRED",
  );
});

test("Extra Service requirement is forwarded to the existing Hold architecture", async () => {
  const draft = { _id: "draft-1", ...draftWithSelection({ pricing: { lines: [extraLine()] } }) };
  let holdInput;
  const ensureHold = createDraftInventoryHoldEnsurer({
    assertVisaInventory: async () => null,
    createHold: async (input) => {
      holdInput = input;
      return { _id: "hold-1", ...input };
    },
  });
  await ensureHold({ draft, idempotencyKey: "extra-service:draft-1" });
  assert.equal(holdInput.inventoryReservations[0].quantity, 3);
  assert.equal(holdInput.inventoryReservations[0].inventoryType, "extraService");
});

test("insufficient inventory rejection from InventoryHold is not swallowed", async () => {
  const draft = { _id: "draft-2", ...draftWithSelection({ pricing: { lines: [extraLine()] } }) };
  const ensureHold = createDraftInventoryHoldEnsurer({
    assertVisaInventory: async () => null,
    createHold: async () => {
      const error = new Error("INVENTORY_NOT_AVAILABLE");
      error.statusCode = 409;
      throw error;
    },
  });
  await assert.rejects(
    ensureHold({ draft, idempotencyKey: "extra-service:draft-2" }),
    (error) => error.statusCode === 409,
  );
});

test("authoritative Booking snapshot ignores client names, price and quantity", async () => {
  const draft = draftWithSelection({ pricing: { lines: [extraLine()] } });
  const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({
    draft,
    dependencies: { findExtraService: async () => authoritativeService() },
  });
  assert.deepEqual(snapshots, [{
    extraServiceId: serviceId,
    nameAr: "استقبال المطار",
    nameEn: "Airport welcome",
    quantity: 3,
    chargeType: "PER_TRAVELER",
    unitPrice: 75,
    price: 225,
  }]);
});

test("Booking stores all authoritative Extra Service snapshots", () => {
  const snapshots = [{
    extraServiceId: serviceId,
    nameAr: "استقبال المطار",
    nameEn: "Airport welcome",
    quantity: 3,
    chargeType: "PER_TRAVELER",
    unitPrice: 75,
    price: 225,
  }];
  const items = buildBookingItemsFromDraft(draftWithSelection(), null, null, snapshots);
  assert.deepEqual(items.extraServices, snapshots);
  const booking = new Booking({ bookingItems: items });
  assert.equal(booking.bookingItems.extraServices.length, 1);
  assert.equal(booking.bookingItems.extraServices[0].price, 225);
});

test("distinct extra services retain separate inventory and booking snapshots", async () => {
  const secondId = new mongoose.Types.ObjectId();
  const draft = draftWithSelection({ pricing: { lines: [extraLine(), extraLine({ sourceId: secondId, unitPrice: 50, subtotal: 150 })] } });
  const requirements = buildInventoryRequirementsFromDraft({ draft });
  assert.deepEqual(requirements.inventoryReservations.map((item) => String(item.itemId)), [String(serviceId), String(secondId)]);
  const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({ draft, dependencies: { findExtraService: async ({ _id }) => authoritativeService({ _id }) } });
  const booking = new Booking({ bookingItems: buildBookingItemsFromDraft(draft, null, null, snapshots) });
  assert.deepEqual(booking.bookingItems.extraServices.map((item) => String(item.extraServiceId)), [String(serviceId), String(secondId)]);
  assert.deepEqual(booking.bookingItems.extraServices.map((item) => item.price), [225, 150]);
});

test("historical Extra Service snapshot is independent of later product mutation", async () => {
  const product = authoritativeService();
  const snapshots = await resolveAuthoritativeBookingExtraServiceSnapshots({
    draft: draftWithSelection({ pricing: { lines: [extraLine()] } }),
    dependencies: { findExtraService: async () => product },
  });
  product.nameEn = "Changed later";
  product.pricing.basePrice = 999;
  assert.equal(snapshots[0].nameEn, "Airport welcome");
  assert.equal(snapshots[0].unitPrice, 75);
});

test("snapshot construction does not alter Booking pricing totals", () => {
  const draft = draftWithSelection({
    pricing: {
      version: 2,
      currency: "SAR",
      lines: [extraLine()],
      subtotal: 225,
      adminDiscountAmount: 0,
      couponDiscountAmount: 0,
      taxableAmount: 225,
      taxAmount: 0,
      total: 225,
    },
  });
  const before = JSON.stringify(draft.pricing);
  const result = buildBookingPricingFromDraft(draft);
  assert.equal(result.total, 225);
  assert.equal(JSON.stringify(draft.pricing), before);
});

test("Reports continue counting Extra Service once through selectedProducts", () => {
  const services = extractBookedServices({
    bookingItems: { extraServices: [{ extraServiceId: serviceId }] },
    data: { selectedProducts: [{ type: "extraService", productId: serviceId }] },
  });
  assert.equal(services.filter(({ type }) => type === "EXTRA_SERVICE").length, 1);
});

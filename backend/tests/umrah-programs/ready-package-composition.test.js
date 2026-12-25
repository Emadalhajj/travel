import assert from "node:assert/strict";
import test from "node:test";

import {
  READY_PACKAGE_COMPONENT_TYPES,
  resolveReadyPackagePricing,
  resolveReadyPackageComposition,
  resolveReadyPackageDraftContract,
  validateReadyPackageCompositionForPublication,
} from "../../services/umrah-programs/ready-package-composition-service.js";
import {
  applyAuthoritativeReadyPackageContract,
  buildBookingItemsFromDraft,
  resolveAuthoritativeBookingExtraServiceSnapshots,
} from "../../services/draft-bookings/draft-booking-service.js";
import { createUmrahProgram } from "../../services/umrah-programs/umrah-program-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";
import { serializeBookedServices } from "../../services/operations/booking-operations-service.js";

const IDS = {
  program: "507f1f77bcf86cd799439001",
  room: "507f1f77bcf86cd799439002",
  hotel: "507f1f77bcf86cd799439003",
  departure: "507f1f77bcf86cd799439004",
  trip: "507f1f77bcf86cd799439005",
  transport: "507f1f77bcf86cd799439006",
  visa: "507f1f77bcf86cd799439007",
  extra: "507f1f77bcf86cd799439008",
  rental: "507f1f77bcf86cd799439009",
  fake: "507f1f77bcf86cd799439010",
};

const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
const end = new Date(future.getTime() + 10 * 24 * 60 * 60 * 1000);

const program = (items) => ({
  _id: IDS.program,
  nameAr: "برنامج موثوق",
  nameEn: "Trusted Program",
  startDate: future,
  endDate: end,
  status: "active",
  isActive: true,
  isDeleted: false,
  capacity: { totalSeats: 50 },
  pricing: { totalPrice: 1000, currency: "SAR" },
  items: items.map((item) => ({
    refundAllocationWeight: 100 / items.length,
    ...item,
  })),
});

const dependencies = (programDocument) => ({
  findProgram: async () => structuredClone(programDocument),
  findRoomType: async () => ({
    _id: IDS.room,
    nameAr: "غرفة رباعية",
    nameEn: "Quad room",
    capacity: { maxOccupancy: 4 },
    pricing: { basePrice: 100, pricingPeriods: [] },
    mealPlan: "breakfast",
    hotel: { _id: IDS.hotel, nameAr: "فندق", nameEn: "Hotel" },
  }),
  findTripDeparture: async () => ({
    _id: IDS.departure,
    departureAt: future,
    arrivalAt: end,
    source: "MANUAL",
    tripId: {
      _id: IDS.trip,
      nameAr: "رحلة",
      nameEn: "Trip",
      type: "LAND",
      scope: "DOMESTIC",
      subtype: "TRANSPORT",
    },
  }),
  findTransport: async () => ({
    _id: IDS.transport,
    nameAr: "حافلة",
    nameEn: "Bus",
    isAlwaysAvailable: false,
  }),
  findVisa: async () => ({
    _id: IDS.visa,
    name: { ar: "تأشيرة", en: "Visa" },
    description: { ar: "", en: "" },
    isAlwaysAvailable: true,
  }),
  findExtraService: async () => ({
    _id: IDS.extra,
    nameAr: "شريحة اتصال",
    nameEn: "SIM card",
    isAlwaysAvailable: false,
  }),
  findVehicleRental: async () => ({
    _id: IDS.rental,
    nameAr: "تأجير حافلة",
    nameEn: "Bus rental",
    rentalType: "daily",
    isAlwaysAvailable: false,
    transport: { _id: IDS.transport, capacity: 40 },
  }),
});

test("READY_PACKAGE reloads composition from programId and ignores client package composition", async () => {
  const stored = program([
    { productId: IDS.visa, category: "visas", quantity: 999, productSnapshot: { secret: "x" } },
  ]);
  const source = {
    bookingContext: "READY_PACKAGE",
    program: { programId: IDS.program, nameEn: "Fake" },
    travelers: [{}, {}, {}],
    data: {
      packageType: "READY_PACKAGE",
      selectedPackage: {
        _id: IDS.fake,
        items: [{ productId: IDS.fake, quantity: 1, productSnapshot: { admin: true } }],
      },
      selectedProducts: [{ productId: IDS.fake, type: "visa", quantity: 1 }],
    },
  };

  await applyAuthoritativeReadyPackageContract(source, dependencies(stored));

  assert.equal(String(source.program.programId), IDS.program);
  assert.equal(source.program.nameEn, "Trusted Program");
  assert.equal(source.readyPackageComposition.length, 1);
  assert.equal(String(source.readyPackageComposition[0].visaId), IDS.visa);
  assert.equal(source.readyPackageComposition[0].quantity, 3);
  assert.equal(source.data.selectedProducts.length, 1);
  assert.equal(String(source.data.selectedProducts[0].productId), IDS.visa);
  assert.equal(Object.hasOwn(source.data.selectedProducts[0], "productSnapshot"), false);
});

test("resolver supports the actual admin categories with server-derived quantities", async () => {
  const stored = program([
    { productId: IDS.room, category: "roomTypes" },
    { productId: IDS.departure, category: "trips" },
    { productId: IDS.transport, category: "transports" },
    { productId: IDS.visa, category: "visas" },
    { productId: IDS.extra, category: "extraServices" },
    { productId: IDS.rental, category: "vehicleRentals" },
  ]);
  const snapshots = await resolveReadyPackageComposition({
    program: stored,
    travelersCount: 5,
    dependencies: dependencies(stored),
  });

  assert.deepEqual(snapshots.map(({ componentType }) => componentType), [
    READY_PACKAGE_COMPONENT_TYPES.ROOM_TYPE,
    READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
    READY_PACKAGE_COMPONENT_TYPES.TRANSPORT,
    READY_PACKAGE_COMPONENT_TYPES.VISA,
    READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE,
    READY_PACKAGE_COMPONENT_TYPES.VEHICLE_RENTAL,
  ]);
  assert.equal(snapshots[0].quantity, 2);
  assert.equal(snapshots[1].quantity, 5);
  assert.equal(snapshots[2].quantity, 5);
  assert.equal(snapshots[3].quantity, 5);
  assert.equal(snapshots[4].quantity, 5);
  assert.equal(snapshots[5].quantity, 1);
  snapshots.forEach((snapshot) => {
    assert.equal(Object.hasOwn(snapshot, "productSnapshot"), false);
    assert.equal(Object.hasOwn(snapshot, "createdBy"), false);
    assert.equal(Object.hasOwn(snapshot, "deletedBy"), false);
  });
});

test("package AUTO and MARKUP prices use server product prices and allocate refunds proportionally", async () => {
  const stored = program([
    { productId: IDS.visa, category: "visas" },
    { productId: IDS.extra, category: "extraServices" },
  ]);
  stored.capacity.totalSeats = 4;
  stored.pricing = {
    mode: "AUTO",
    basePrice: 0,
    totalPrice: 0,
    currency: "SAR",
    discountType: "percentage",
    discountPercentage: 10,
  };
  stored.pricingPolicy = {
    tax: { enabled: true, rate: 15, inclusive: false },
    couponEligible: true,
  };
  const deps = dependencies(stored);
  deps.findVisa = async () => ({
    _id: IDS.visa,
    name: { ar: "تأشيرة", en: "Visa" },
    description: { ar: "", en: "" },
    price: 100,
    isAlwaysAvailable: true,
  });
  deps.findExtraService = async () => ({
    _id: IDS.extra,
    nameAr: "خدمة إضافية",
    nameEn: "Extra",
    pricing: { basePrice: 50, currency: "SAR" },
    isAlwaysAvailable: true,
  });

  const automatic = await resolveReadyPackagePricing({
    program: stored,
    dependencies: deps,
  });
  assert.equal(automatic.pricing.basePrice, 150);
  assert.equal(automatic.pricing.totalPrice, 155.25);
  assert.deepEqual(
    automatic.items.map(({ refundAllocationWeight }) => refundAllocationWeight),
    [66.67, 33.33],
  );
  assert.equal(
    automatic.items.reduce((sum, item) => sum + item.refundAllocationWeight, 0),
    100,
  );

  stored.pricing.mode = "MARKUP";
  stored.pricing.markup = { type: "PERCENTAGE", value: 10 };
  const markedUp = await resolveReadyPackagePricing({
    program: stored,
    dependencies: deps,
  });
  assert.equal(markedUp.pricing.basePrice, 165);

  stored.pricing.mode = "FIXED";
  stored.pricing.basePrice = 300;
  const fixed = await resolveReadyPackagePricing({
    program: stored,
    dependencies: deps,
  });
  assert.equal(fixed.pricing.basePrice, 300);
});

test("create stores the authoritative automatic service price and refund weights", async () => {
  const source = program([
    { productId: IDS.visa, category: "visas" },
    { productId: IDS.extra, category: "extraServices" },
  ]);
  source.capacity.totalSeats = 4;
  source.pricing = {
    mode: "AUTO",
    basePrice: 0,
    totalPrice: 0,
    currency: "SAR",
  };
  const deps = dependencies(source);
  deps.findVisa = async () => ({
    _id: IDS.visa,
    name: { ar: "تأشيرة", en: "Visa" },
    description: { ar: "", en: "" },
    price: 100,
  });
  deps.findExtraService = async () => ({
    _id: IDS.extra,
    nameAr: "خدمة إضافية",
    nameEn: "Extra",
    pricing: { basePrice: 50, currency: "SAR" },
  });
  deps.createProgram = async (value) => value;
  deps.createAudit = async () => undefined;

  const created = await createUmrahProgram({
    data: {
      nameAr: "برنامج تجريبي",
      nameEn: "Test package",
      startDate: future,
      endDate: end,
      durationDays: 10,
      capacity: { totalSeats: 4 },
      pricing: source.pricing,
      pricingPolicy: { tax: { enabled: false, rate: 0, inclusive: false } },
      items: source.items,
    },
    dependencies: deps,
  });

  assert.equal(created.pricing.mode, "AUTO");
  assert.equal(created.pricing.basePrice, 150);
  assert.deepEqual(
    created.items.map(({ refundAllocationWeight }) => refundAllocationWeight),
    [66.67, 33.33],
  );
});

test("automatic rental pricing uses passenger capacity, duration, and seasonal rates", async () => {
  const stored = program([{ productId: IDS.rental, category: "vehicleRentals" }]);
  stored.capacity.totalSeats = 5;
  stored.pricing = { mode: "AUTO", currency: "SAR", basePrice: 0 };
  const deps = dependencies(stored);
  const firstRateEnd = new Date(future);
  firstRateEnd.setUTCDate(firstRateEnd.getUTCDate() + 1);
  deps.findVehicleRental = async () => ({
    _id: IDS.rental,
    nameAr: "تأجير حافلة",
    nameEn: "Bus rental",
    rentalType: "daily",
    pricing: {
      basePrice: 100,
      currency: "SAR",
      pricingPeriods: [{
        periodType: "seasonal",
        startDate: future,
        endDate: firstRateEnd,
        price: 200,
        isActive: true,
      }],
    },
    transport: { _id: IDS.transport, capacity: 2 },
  });

  const result = await resolveReadyPackagePricing({
    program: stored,
    dependencies: deps,
  });

  assert.equal(result.items[0].quantity, 3);
  assert.equal(result.summary.itemsReferenceTotal, 3300);
  assert.equal(result.pricing.basePrice, 660);
});

test("automatic pricing rejects mixed service currencies instead of silently combining them", async () => {
  const stored = program([
    { productId: IDS.visa, category: "visas" },
    { productId: IDS.extra, category: "extraServices" },
  ]);
  stored.pricing = { mode: "AUTO", currency: "SAR", basePrice: 0 };
  const deps = dependencies(stored);
  deps.findVisa = async () => ({
    _id: IDS.visa,
    name: { ar: "تأشيرة", en: "Visa" },
    price: 100,
  });
  deps.findExtraService = async () => ({
    _id: IDS.extra,
    nameAr: "خدمة إضافية",
    nameEn: "Extra",
    pricing: { basePrice: 100, currency: "USD" },
  });

  await assert.rejects(
    resolveReadyPackagePricing({ program: stored, dependencies: deps }),
    ({ code }) => code === "PRICING_CURRENCY_MISMATCH",
  );
});

test("ziyarat ready-package alias reuses TripDeparture and preserves classification", async () => {
  const stored = program([{ productId: IDS.departure, category: "ziyarats" }]);
  const deps = dependencies(stored);
  deps.findTripDeparture = async () => ({
    _id: IDS.departure,
    departureAt: future,
    arrivalAt: end,
    source: "MANUAL",
    tripId: {
      _id: IDS.trip,
      nameAr: "زيارة",
      nameEn: "Ziyarat",
      type: "LAND",
      scope: "DOMESTIC",
      subtype: "TOUR",
    },
  });
  const snapshots = await resolveReadyPackageComposition({
    program: stored,
    travelersCount: 4,
    dependencies: deps,
  });

  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].componentType, READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE);
  assert.equal(snapshots[0].category, "ziyarats");
  assert.equal(String(snapshots[0].departureId), IDS.departure);
  assert.equal(snapshots[0].type, "trip");
  assert.equal(snapshots[0].quantity, 4);
});

test("unsupported, malformed, missing and non-sellable composition fail controlled", async () => {
  await assert.rejects(
    resolveReadyPackageComposition({
      program: program([{ productId: IDS.visa, category: "unknown-component" }]),
      dependencies: dependencies(program([])),
    }),
    (error) => error.code === "UMRAH_PROGRAM_COMPONENT_UNSUPPORTED",
  );
  await assert.rejects(
    resolveReadyPackageComposition({
      program: program([{ productId: "bad-id", category: "visas" }]),
      dependencies: dependencies(program([])),
    }),
    (error) => error.code === "INVALID_LOOKUP_ID",
  );
  await assert.rejects(
    resolveReadyPackageComposition({
      program: program([{ productId: IDS.visa, category: "visas" }]),
      dependencies: { ...dependencies(program([])), findVisa: async () => null },
    }),
    (error) => error.code === "PRICING_PRODUCT_UNAVAILABLE",
  );
  await assert.rejects(
    resolveReadyPackageDraftContract({
      source: {
        bookingContext: "READY_PACKAGE",
        program: { programId: IDS.program },
      },
      dependencies: { ...dependencies(program([])), findProgram: async () => null },
    }),
    (error) => error.code === "PROGRAM_NOT_BOOKABLE",
  );
});

test("publication validation applies the same authoritative relationship gate", async () => {
  const publicationDependencies = dependencies(program([]));
  publicationDependencies.findTripDeparture = async () => ({
    _id: IDS.departure,
    departureAt: future,
    source: "MANUAL",
    tripId: { _id: IDS.trip, type: "LAND", subtype: "ACTIVITY" },
  });
  await validateReadyPackageCompositionForPublication({
    program: program([{ productId: IDS.departure, category: "ziyarats" }]),
    dependencies: publicationDependencies,
  });

  await assert.rejects(
    validateReadyPackageCompositionForPublication({
      program: program([{ productId: IDS.extra, category: "extraServices" }]),
      dependencies: {
        ...dependencies(program([])),
        findExtraService: async () => null,
      },
    }),
    (error) => error.code === "PRICING_PRODUCT_UNAVAILABLE",
  );
});

test("authoritative package components feed booking snapshots and inventory requirements", async () => {
  const stored = program([
    { productId: IDS.transport, category: "transports" },
    { productId: IDS.visa, category: "visas" },
    { productId: IDS.extra, category: "extraServices" },
  ]);
  const source = {
    bookingContext: "READY_PACKAGE",
    program: { programId: IDS.program },
    travelers: [{}, {}, {}],
    data: { packageType: "READY_PACKAGE", selectedProducts: [] },
    pricing: { lines: [] },
  };
  await applyAuthoritativeReadyPackageContract(source, dependencies(stored));

  const bookingItems = buildBookingItemsFromDraft(source);
  assert.equal(String(bookingItems.transport.transportId), IDS.transport);
  assert.equal(String(bookingItems.visa.visaId), IDS.visa);
  const extraServices = await resolveAuthoritativeBookingExtraServiceSnapshots({
    draft: source,
    dependencies: dependencies(stored),
  });
  assert.deepEqual(extraServices.map(({ extraServiceId, quantity, price }) => ({
    extraServiceId: String(extraServiceId), quantity, price,
  })), [{ extraServiceId: IDS.extra, quantity: 3, price: 0 }]);

  const requirements = buildInventoryRequirementsFromDraft({ draft: source });
  assert.deepEqual(requirements.programReservation, { programId: IDS.program, seats: 3 });
  assert.deepEqual(requirements.inventoryReservations.map((item) => ({
    type: item.inventoryType,
    id: String(item.itemId),
    quantity: item.quantity,
  })), [
    { type: "transport", id: IDS.transport, quantity: 3 },
    { type: "extraService", id: IDS.extra, quantity: 3 },
  ]);
});

test("operations serializes authoritative component identities and names exactly once", () => {
  const services = serializeBookedServices({
    room: { roomTypeId: IDS.room, roomNameAr: "غرفة", roomNameEn: "Room", quantity: 2 },
    trip: { departureId: IDS.departure, tripNameAr: "رحلة", tripNameEn: "Trip", quantity: 3 },
    transport: { transportId: IDS.transport, nameAr: "حافلة", nameEn: "Bus", quantity: 3 },
    vehicleRental: { vehicleRentalId: IDS.rental, nameAr: "تأجير", nameEn: "Rental", quantity: 1 },
    extraServices: [{ extraServiceId: IDS.extra, nameAr: "شريحة", nameEn: "SIM", quantity: 3 }],
  });
  assert.deepEqual(services.map(({ type, id: value }) => [type, String(value)]), [
    ["room", IDS.room],
    ["trip", IDS.departure],
    ["transport", IDS.transport],
    ["vehicleRental", IDS.rental],
    ["extraService", IDS.extra],
  ]);
});

test("matching included and separately-selected inventory requirements are merged", () => {
  const draft = {
    bookingContext: "READY_PACKAGE",
    program: { programId: IDS.program, startDate: future, endDate: end },
    travelers: [{}, {}, {}],
    readyPackageComposition: [{
      componentType: "EXTRA_SERVICE",
      extraServiceId: IDS.extra,
      startDate: future,
      endDate: end,
      quantity: 3,
      isAlwaysAvailable: false,
    }],
    pricing: {
      lines: [{
        sourceType: "EXTRA_SERVICE",
        sourceId: IDS.extra,
        quantity: 2,
        breakdown: { type: "EXTRA_SERVICE", isAlwaysAvailable: false },
      }],
    },
  };

  const requirements = buildInventoryRequirementsFromDraft({ draft });
  assert.equal(requirements.inventoryReservations.length, 1);
  assert.equal(requirements.inventoryReservations[0].quantity, 5);
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  evaluateRoomCapacity,
  assertAccommodationSelectionAvailable,
  buildAccommodationCandidateSort,
  buildAccommodationFilterOptions,
  buildHotelFilter,
  buildAccommodationRoomFilter,
  mapPublicAccommodationResult,
  normalizeAccommodationSearchInput,
  searchPublicAccommodations,
} from "../../services/availability/accommodation-availability-service.js";
import {
  getDatesBetween,
  getInventoryAvailabilityByProduct,
} from "../../services/availability/inventory-availability-service.js";
import AvailabilityRoute from "../../routes/availability/availability-route.js";
import { projectPublicAvailabilityProducts } from "../../controllers/availability/availability-controller.js";
import { previewRoomTypeBookingPrice } from "../../services/hotels/room-type-preview-service.js";

test("accommodation dates use the Riyadh calendar and reject past or invalid stays", async () => {
  const now = new Date("2030-01-01T21:30:00Z");
  assert.equal(normalizeAccommodationSearchInput({ checkIn: "2030-01-02", checkOut: "2030-01-03" }, now).nights, 1);
  for (const dates of [
    { checkIn: "2030-01-01", checkOut: "2030-01-03" },
    { checkIn: "2030-01-02", checkOut: "2030-01-02" },
    { checkIn: "2030-02-30", checkOut: "2030-03-03" },
    { checkIn: "2030-01-02" },
  ]) assert.throws(() => normalizeAccommodationSearchInput(dates, now), ({ code }) => code === "ACCOMMODATION_INVALID_DATES");
  let queried = false;
  await assert.rejects(() => previewRoomTypeBookingPrice({ roomTypeId: "room", checkIn: "2000-01-01", checkOut: "2000-01-02", dependencies: { findRoomType: () => { queried = true; } } }), ({ code }) => code === "ACCOMMODATION_INVALID_DATES");
  await assert.rejects(() => searchPublicAccommodations({ checkIn: "2000-01-01", checkOut: "2000-01-02" }), ({ code }) => code === "ACCOMMODATION_INVALID_DATES");
  await assert.rejects(() => assertAccommodationSelectionAvailable({ roomTypeId: "room", checkIn: "2000-01-01", checkOut: "2000-01-02" }), ({ code }) => code === "ACCOMMODATION_INVALID_DATES");
  assert.equal(queried, false);
});

test("stay dates are check-in inclusive and check-out exclusive", () => {
  const dates = getDatesBetween("2026-10-01", "2026-10-06");
  assert.equal(dates.length, 5);
  assert.deepEqual(
    [dates[0].getFullYear(), dates[0].getMonth() + 1, dates[0].getDate()],
    [2026, 10, 1],
  );
  assert.deepEqual(
    [dates[4].getFullYear(), dates[4].getMonth() + 1, dates[4].getDate()],
    [2026, 10, 5],
  );
  assert.throws(() =>
    normalizeAccommodationSearchInput({
      checkIn: "2026-10-01",
      checkOut: "2026-10-01",
    }),
  );
  assert.throws(() => normalizeAccommodationSearchInput({ checkIn: "2026-02-30", checkOut: "2026-03-05" }));
  assert.throws(() =>
    normalizeAccommodationSearchInput({
      checkIn: "2026-10-02",
      checkOut: "2026-10-01",
    }),
  );
});

test("capacity respects adult, child and total limits across requested rooms", () => {
  const capacity = { maxAdults: 2, maxChildren: 0 };
  assert.equal(
    evaluateRoomCapacity({ capacity, roomsCount: 1, adults: 2, children: 0 })
      .fits,
    true,
  );
  assert.equal(
    evaluateRoomCapacity({ capacity, roomsCount: 1, adults: 3, children: 0 })
      .fits,
    false,
  );
  assert.equal(
    evaluateRoomCapacity({ capacity, roomsCount: 2, adults: 4, children: 0 })
      .fits,
    true,
  );
  assert.equal(
    evaluateRoomCapacity({ capacity, roomsCount: 2, adults: 5, children: 0 })
      .fits,
    false,
  );
  assert.equal(
    evaluateRoomCapacity({ capacity, roomsCount: 2, adults: 3, children: 1 })
      .fits,
    false,
  );
});

test("public search pushes safe capacity filters and candidate sorting into Mongo", () => {
  const input = normalizeAccommodationSearchInput({
    roomsCount: 2,
    adults: 3,
    children: 1,
    bedType: "king",
    mealPlan: "breakfast",
  });
  const filter = buildAccommodationRoomFilter({ input, hotelIds: ["hotel-1"] });
  assert.deepEqual(filter.hotel, { $in: ["hotel-1"] });
  assert.deepEqual(filter["capacity.maxAdults"], { $gte: 2 });
  assert.deepEqual(filter["capacity.maxChildren"], { $gte: 1 });
  assert.deepEqual(filter.bedType, { $in: ["king"] });
  assert.deepEqual(filter.mealPlan, { $in: ["breakfast"] });
  assert.deepEqual(buildAccommodationCandidateSort("price_desc"), {
    "pricing.basePrice": -1,
    _id: 1,
  });
});

test("multiple accommodation filters use OR within each field and AND between fields", () => {
  const input = normalizeAccommodationSearchInput({
    stars: '["3","5"]',
    hotelType: '["hotel","villa"]',
    bedType: '["king","queen"]',
    mealPlan: '["breakfast","all_inclusive"]',
    facilities: '["واي فاي","مسبح"]',
    area: '["العزيزية","الششة"]',
    distanceFromHaram: '["500|m","1|km"]',
  });
  const hotelFilter = buildHotelFilter(input);
  const roomFilter = buildAccommodationRoomFilter({
    input,
    hotelIds: ["hotel-1"],
  });

  assert.deepEqual(hotelFilter.stars, { $in: [3, 5] });
  assert.deepEqual(hotelFilter.hotelType, { $in: ["hotel", "villa"] });
  assert.deepEqual(roomFilter.bedType, { $in: ["king", "queen"] });
  assert.deepEqual(roomFilter.mealPlan, {
    $in: ["breakfast", "all_inclusive"],
  });
  assert.ok(
    hotelFilter.$and.some(
      (condition) => condition.$or?.length === 6,
    ),
  );
  assert.ok(
    hotelFilter.$and.some(
      (condition) =>
        condition.$or?.length === 2 &&
        condition.$or[0]["location.area"]?.$in?.length === 2 &&
        condition.$or[1]["location.areaEn"]?.$in?.length === 2,
    ),
  );
  assert.ok(
    hotelFilter.$and.some(
      (condition) => condition.$or?.length === 3 &&
        condition.$or[0]["distanceFromHaram.value"] === 500,
    ),
  );
  assert.equal(hotelFilter.$and.length, 3);
});

test("accommodation filter choices are derived from current hotel and room data", () => {
  const options = buildAccommodationFilterOptions({
    hotels: [
      {
        stars: 4,
        hotelType: "villa",
        location: { area: "العزيزية", areaEn: "Al Aziziyah" },
        distanceFromHaram: { value: 500, unit: "m" },
        facilities: [
          "wifi",
          { nameAr: "مسبح", nameEn: "Pool" },
        ],
      },
    ],
    bedTypes: ["king"],
    mealPlans: ["breakfast"],
  });

  assert.deepEqual(options.stars.map(({ value }) => value), ["4"]);
  assert.deepEqual(options.hotelType.map(({ value }) => value), ["villa"]);
  assert.deepEqual(options.bedType.map(({ value }) => value), ["king"]);
  assert.deepEqual(options.mealPlan.map(({ value }) => value), ["breakfast"]);
  assert.deepEqual(
    options.facilities.map(({ value }) => value).sort(),
    ["wifi", "مسبح"],
  );
  assert.deepEqual(options.distanceFromHaram.map(({ value }) => value), [
    "500|m",
  ]);
  assert.deepEqual(
    options.area.map(({ value }) => value).sort(),
    ["Al Aziziyah", "العزيزية"],
  );
});

test("public search refills bounded batches without hiding later valid results", async () => {
  const rooms = Array.from({ length: 105 }, (_value, index) => ({
    _id: `room-${String(index).padStart(3, "0")}`,
    hotel: "hotel-1",
    nameAr: `غرفة ${index}`,
    nameEn: `Room ${String(index).padStart(3, "0")}`,
    capacity: { maxAdults: 2, maxChildren: 0 },
    pricing: { basePrice: index < 100 ? 10 : 1000, currency: "SAR" },
  }));
  let roomFindCalls = 0;
  const query = (resolve) => {
    const state = { skip: 0, limit: Infinity };
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip(value) {
        state.skip = value;
        return this;
      },
      limit(value) {
        state.limit = value;
        return this;
      },
      lean: async () => resolve(state),
    };
  };
  const HotelModel = {
    find: () =>
      query(() => [
        { _id: "hotel-1", nameAr: "فندق", nameEn: "Hotel", stars: 5 },
      ]),
  };
  const RoomTypeModel = {
    distinct: async () => [],
    find: () => {
      roomFindCalls += 1;
      return query(({ skip, limit }) => rooms.slice(skip, skip + limit));
    },
  };

  const result = await searchPublicAccommodations(
    { page: 1, limit: 2, adults: 1, children: 0, minPrice: 1000 },
    { HotelModel, RoomTypeModel },
  );
  assert.equal(roomFindCalls, 2);
  assert.equal(result.pagination.total, 5);
  assert.equal(result.pagination.totalPages, 3);
  assert.deepEqual(
    result.data.map(({ _id }) => _id),
    ["room-100", "room-101"],
  );
});

test("public accommodation search returns a RoomType only when its inventory covers every stay night", async () => {
  const selectedFields = [];
  const query = (rows) => ({
    select(fields) {
      selectedFields.push(fields);
      return this;
    },
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    lean: async () => rows,
  });
  const hotel = {
    _id: "hotel-available",
    nameAr: "فندق المخزون",
    nameEn: "Inventory Hotel",
    stars: 4,
    hotelType: "hotel",
    images: ["/uploads/hotels/inventory.jpg"],
    facilities: ["Wi-Fi", "Pool"],
    location: { area: "العزيزية", coordinates: { lat: 21.4, lng: 39.8 } },
    distanceFromHaram: { value: 500, unit: "m" },
  };
  const room = {
    _id: "507f1f77bcf86cd799439011",
    hotel: hotel._id,
    nameAr: "غرفة متاحة",
    nameEn: "Available Room",
    images: ["/uploads/room-types/available.jpg"],
    bedType: "king",
    mealPlan: "breakfast",
    capacity: { maxAdults: 2, maxChildren: 1 },
    pricing: { basePrice: 300, currency: "SAR", pricingPeriods: [{ periodType: "weekend", days: ["friday"], isActive: true, price: 500, priority: 1 }] },
    pricingPolicy: { discount: { enabled: true, type: "PERCENTAGE", value: 10 }, tax: { enabled: true, rate: 15, inclusive: false } },
  };
  const InventoryModel = {
    find(filter) {
      assert.equal(filter.inventoryType, "roomType");
      assert.deepEqual(filter.itemId.$in, [room._id]);
      return {
        select: () => ({
          lean: async () => [
            { itemId: room._id, date: new Date(2037, 9, 1), available: 3 },
            { itemId: room._id, date: new Date(2037, 9, 2), available: 2 },
          ],
        }),
      };
    },
  };

  const result = await searchPublicAccommodations(
    {
      checkIn: "2037-10-01",
      checkOut: "2037-10-03",
      adults: 2,
      children: 0,
      roomsCount: 2,
    },
    {
      HotelModel: { find: () => query([hotel]) },
      RoomTypeModel: {
        distinct: async (field) => [room[field]],
        find: () => query([room]),
      },
      InventoryModel,
    },
  );

  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].hotelId, hotel._id);
  assert.ok(selectedFields.some((fields) => fields.includes("location.coordinates")));
  assert.deepEqual(result.data[0].hotel.location.coordinates, { lat: 21.4, lng: 39.8 });
  assert.equal(result.data[0].roomTypeId, room._id);
  assert.equal(result.data[0].availableCount, 2);
  assert.equal(result.data[0].availability.available, true);
  assert.deepEqual(result.filterOptions.stars.map(({ value }) => value), ["4"]);
  assert.deepEqual(result.filterOptions.bedType.map(({ value }) => value), ["king"]);
  assert.deepEqual(result.filterOptions.area.map(({ value }) => value), ["العزيزية"]);
  const quote = result.data[0].stayPricing;
  assert.deepEqual(quote.lines[0].breakdown.nightlyRates.map((night) => night.rate), [300, 500]);
  assert.equal(quote.subtotal, 1600);
  assert.equal(quote.productDiscountAmount, 160);
  assert.equal(quote.taxAmount, 216);
  assert.equal(quote.total, 1656);
});

test("bulk inventory uses requested rooms and minimum availability across the stay", async () => {
  let capturedFilter;
  const Inventory = {
    find(filter) {
      capturedFilter = filter;
      return {
        select() {
          return {
            lean: async () =>
              [5, 3, 4, 2, 4].map((available, index) => ({
                itemId: "room-1",
                date: new Date(Date.UTC(2026, 9, index + 1)),
                available,
                total: available,
                reserved: 0,
                blocked: 0,
              })),
          };
        },
      };
    },
  };
  const result = await getInventoryAvailabilityByProduct({
    products: [{ _id: "room-1" }],
    Inventory,
    inventoryType: "roomType",
    startDate: "2026-10-01",
    endDate: "2026-10-06",
    requestedQuantity: 2,
  });
  assert.equal(capturedFilter.itemId.$in.length, 1);
  assert.equal(result.get("room-1").isAvailable, true);
  assert.equal(result.get("room-1").minAvailable, 2);
});

test("one night below requested rooms makes the whole stay unavailable", async () => {
  const Inventory = {
    find: () => ({
      select: () => ({
        lean: async () =>
          [3, 1, 3, 3, 3].map((available) => ({ itemId: "room-1", available })),
      }),
    }),
  };
  const result = await getInventoryAvailabilityByProduct({
    products: [{ _id: "room-1" }],
    Inventory,
    inventoryType: "roomType",
    startDate: "2026-10-01",
    endDate: "2026-10-06",
    requestedQuantity: 2,
  });
  assert.equal(result.get("room-1").isAvailable, false);
  assert.equal(result.get("room-1").minAvailable, 1);
});

test("public projection excludes private hotel and pricing fields", () => {
  const result = mapPublicAccommodationResult({
    roomType: {
      _id: "room-1",
      nameAr: "غرفة",
      nameEn: "Room",
      capacity: { maxAdults: 2 },
      pricing: { basePrice: 100, currency: "SAR", internal: "secret" },
      hotel: {
        _id: "hotel-1",
        nameAr: "فندق",
        nameEn: "Hotel",
        stars: 5,
        contact: { email: "private@example.com" },
        attachments: [{ url: "contract.pdf" }],
      },
    },
    availability: { isAvailable: true, minAvailable: 2 },
    input: {
      checkIn: "2026-10-01",
      checkOut: "2026-10-06",
      nights: 5,
      roomsCount: 1,
    },
  });
  assert.equal(result.hotel.contact, undefined);
  assert.equal(result.hotel.attachments, undefined);
  assert.deepEqual(Object.keys(result.pricing).sort(), [
    "basePrice",
    "currency",
    "semantics",
  ]);
});

test("public search route is registered before protected package availability", () => {
  const layers = AvailabilityRoute.stack;
  const publicIndex = layers.findIndex(
    (layer) => layer.route?.path === "/public/accommodations/search",
  );
  const publicProductsIndex = layers.findIndex(
    (layer) => layer.route?.path === "/availability/public/products",
  );
  const protectedIndex = layers.findIndex(
    (layer) => layer.route?.path === "/availability/products",
  );
  assert.ok(
    publicIndex >= 0 &&
      publicProductsIndex >= 0 &&
      publicProductsIndex < protectedIndex,
  );
  assert.equal(layers[publicIndex].route.stack.length, 1);
  assert.equal(layers[publicProductsIndex].route.stack.length, 1);
  assert.ok(layers[protectedIndex].route.stack.length > 1);
});

test("public product projection returns allowlisted categories and omits internal fields", () => {
  const result = projectPublicAvailabilityProducts({
    extraServices: [
      {
        _id: "extra-1",
        nameEn: "Airport service",
        isActive: true,
        createdBy: "private-user",
        pricing: { basePrice: 20, currency: "SAR", internalCost: 5 },
      },
    ],
    vehicleRentals: [
      {
        _id: "rental-1",
        transport: {
          _id: "transport-1",
          nameEn: "Public bus",
          createdBy: "private-user",
        },
        providerAccount: "private-provider",
      },
    ],
    roomTypes: [{ _id: "use-public-accommodation-search" }],
  });
  assert.equal(result.extraServices[0].nameEn, "Airport service");
  assert.equal(result.extraServices[0].createdBy, undefined);
  assert.equal(result.extraServices[0].isActive, undefined);
  assert.equal(result.extraServices[0].pricing.internalCost, undefined);
  assert.equal(result.vehicleRentals[0].transport.nameEn, "Public bus");
  assert.equal(result.vehicleRentals[0].transport.createdBy, undefined);
  assert.equal(result.vehicleRentals[0].providerAccount, undefined);
  assert.equal(result.roomTypes, undefined);
});

const roomTypeModel = (roomType) => ({
  findOne: () => ({
    populate: () => ({
      select: () => ({ lean: async () => roomType }),
    }),
  }),
});

const inventoryModel = (availableValues) => ({
  find: () => ({
    select: () => ({
      lean: async () =>
        availableValues.map((available) => ({ itemId: "room-1", available })),
    }),
  }),
});

const selection = {
  roomTypeId: "room-1",
  checkIn: "2037-10-01",
  checkOut: "2037-10-06",
  roomsCount: 2,
  adults: 4,
  children: 0,
};

test("draft guard rejects capacity changed after search", async () => {
  await assert.rejects(
    () =>
      assertAccommodationSelectionAvailable({
        ...selection,
        dependencies: {
          RoomTypeModel: roomTypeModel({
            _id: "room-1",
            hotel: { _id: "hotel-1" },
            capacity: { maxAdults: 1, maxChildren: 0 },
            availability: {
              availablePeriods: [
                {
                  startDate: "2037-01-01",
                  endDate: "2037-12-31",
                  isActive: true,
                },
              ],
            },
          }),
          InventoryModel: inventoryModel([5, 5, 5, 5, 5]),
        },
      }),
    ({ message }) => message === "ACCOMMODATION_CAPACITY_EXCEEDED",
  );
});

test("draft guard rejects inventory changed after search and accepts a valid selection", async () => {
  const RoomTypeModel = roomTypeModel({
    _id: "room-1",
    hotel: { _id: "hotel-1" },
    capacity: { maxAdults: 2, maxChildren: 0 },
    availability: {
      availablePeriods: [
        { startDate: "2037-01-01", endDate: "2037-12-31", isActive: true },
      ],
    },
  });
  await assert.rejects(
    () =>
      assertAccommodationSelectionAvailable({
        ...selection,
        dependencies: {
          RoomTypeModel,
          InventoryModel: inventoryModel([3, 1, 3, 3, 3]),
        },
      }),
    ({ message }) => message === "ACCOMMODATION_NOT_AVAILABLE",
  );
  const available = await assertAccommodationSelectionAvailable({
    ...selection,
    dependencies: {
      RoomTypeModel,
      InventoryModel: inventoryModel([3, 2, 4, 3, 3]),
    },
  });
  assert.equal(available.isAvailable, true);
  assert.equal(available.minAvailable, 2);
});

test("draft guard accepts legacy rooms without a sales-window policy when every night has inventory", async () => {
  for (const roomType of [
    {
      _id: "room-1",
      hotel: { _id: "hotel-1" },
      capacity: { maxAdults: 2, maxChildren: 0 },
    },
    {
      _id: "room-1",
      hotel: { _id: "hotel-1" },
      capacity: { maxAdults: 2, maxChildren: 0 },
      availability: { availablePeriods: [] },
    },
  ]) {
    const result = await assertAccommodationSelectionAvailable({
      ...selection,
      dependencies: {
        RoomTypeModel: roomTypeModel(roomType),
        InventoryModel: inventoryModel([3, 2, 4, 3, 3]),
      },
    });
    assert.equal(result.isAvailable, true);
  }
});

test("draft guard respects an explicitly configured non-matching sales window", async () => {
  await assert.rejects(
    () =>
      assertAccommodationSelectionAvailable({
        ...selection,
        dependencies: {
          RoomTypeModel: roomTypeModel({
            _id: "room-1",
            hotel: { _id: "hotel-1" },
            capacity: { maxAdults: 2, maxChildren: 0 },
            availability: {
              availablePeriods: [
                {
                  startDate: "2037-10-03",
                  endDate: "2037-12-31",
                  isActive: true,
                },
              ],
            },
          }),
          InventoryModel: inventoryModel([5, 5, 5, 5, 5]),
        },
      }),
    ({ message }) => message === "ACCOMMODATION_NOT_AVAILABLE",
  );
});

test("inventory remains mandatory when no sales-window policy is configured", async () => {
  const RoomTypeModel = roomTypeModel({
    _id: "room-1",
    hotel: { _id: "hotel-1" },
    capacity: { maxAdults: 2, maxChildren: 0 },
  });

  await assert.rejects(
    () =>
      assertAccommodationSelectionAvailable({
        ...selection,
        dependencies: {
          RoomTypeModel,
          InventoryModel: inventoryModel([5, 5, 5, 5]),
        },
      }),
    ({ message }) => message === "ACCOMMODATION_NOT_AVAILABLE",
  );

  await assert.rejects(
    () =>
      assertAccommodationSelectionAvailable({
        ...selection,
        roomsCount: 4,
        adults: 4,
        dependencies: {
          RoomTypeModel,
          InventoryModel: inventoryModel([3, 3, 3, 3, 3]),
        },
      }),
    ({ message }) => message === "ACCOMMODATION_NOT_AVAILABLE",
  );
});

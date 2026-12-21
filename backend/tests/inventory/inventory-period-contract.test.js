import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Inventory from "../../models/inventory-model.js";
import { getInventoryPeriods } from "../../controllers/inventory/inventory-controller.js";

import {
  buildContiguousInventoryPeriods,
  getDatesBetween,
  findInventoryProductMatches,
  softDeleteAdminInventoryPeriod,
} from "../../services/booking/inventory-service.js";

test("inventory search resolves bilingual product names and keeps types separate", async () => {
  let filter;
  const model = { find: (query) => { filter = query; return { select: () => ({ lean: async () => [{ _id: "matched-room" }] }) }; } };
  const hotelModel = { find: () => ({ select: () => ({ lean: async () => [] }) }) };
  const result = await findInventoryProductMatches("غرفة.*", "roomType", { "room-types": { model } }, undefined, hotelModel);
  assert.equal(result[0].inventoryType, "roomType");
  assert.deepEqual(result[0].itemId.$in, ["matched-room"]);
  assert.ok(filter.$or[0].nameAr.test("غرفة.*"));
  assert.equal(filter.$or[1].nameEn.test("غرفة123"), false);
  await findInventoryProductMatches("DELUXE", "roomType", { "room-types": { model } }, undefined, hotelModel);
  assert.ok(filter.$or[1].nameEn.test("deluxe room"));
});

test("inventory search includes rooms of hotels matching Arabic or English names", async () => {
  const hotels = [{ _id: "hotel-1", nameAr: "فندق النور", nameEn: "Al Noor Hotel" }];
  let roomQuery;
  const hotelModel = { find: (query) => ({ select: () => ({ lean: async () => hotels.filter((hotel) => query.$or.some((condition) => Object.entries(condition).some(([field, pattern]) => pattern.test(hotel[field])))) }) }) };
  const roomModel = { find: (query) => { roomQuery = query; return { select: () => ({ lean: async () => [{ _id: "room-1" }] }) }; } };
  for (const search of ["النور", "noor"]) {
    const result = await findInventoryProductMatches(search, "roomType", { "room-types": { model: roomModel } }, undefined, hotelModel);
    assert.deepEqual(roomQuery.$or[2].hotel.$in, ["hotel-1"]);
    assert.deepEqual(result, [{ inventoryType: "roomType", itemId: { $in: ["room-1"] } }]);
  }
});

test("hotel search combines with inventory type, item, dates and pagination", async () => {
  const originalHotelFind = Hotel.find;
  const originalRoomFind = RoomType.find;
  const originalInventoryFind = Inventory.find;
  let inventoryFilter;
  const chain = (rows) => ({ select() { return this; }, sort() { return this; }, populate() { return this; }, lean: async () => rows });
  try {
    Hotel.find = () => chain([{ _id: "hotel-1" }]);
    RoomType.find = (query) => chain(query.$or ? [{ _id: "room-1" }] : []);
    Inventory.find = (filter) => { inventoryFilter = filter; return chain([]); };
    const response = await new Promise((resolve, reject) => {
      getInventoryPeriods({ query: { search: "hotel", inventoryType: "roomType", itemId: "room-1", startDate: "2026-01-01", endDate: "2026-01-05", page: "2", limit: "1" } }, { status() { return this; }, json: resolve }, reject);
    });
    assert.equal(inventoryFilter.inventoryType, "roomType");
    assert.equal(inventoryFilter.itemId, "room-1");
    assert.deepEqual(inventoryFilter.$or, [{ inventoryType: "roomType", itemId: { $in: ["room-1"] } }]);
    assert.equal(dateKey(inventoryFilter.date.$gte), "2026-1-1");
    assert.equal(dateKey(inventoryFilter.date.$lt), "2026-1-5");
    assert.equal(response.page, 2);
    assert.equal(response.limit, 1);
  } finally {
    Hotel.find = originalHotelFind;
    RoomType.find = originalRoomFind;
    Inventory.find = originalInventoryFind;
  }
});

const localDate = (day) => new Date(2026, 0, day);
const dateKey = (value) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};
const row = (day, overrides = {}) => ({
  _id: `inventory-${day}`,
  inventoryType: "roomType",
  itemId: "room-1",
  date: localDate(day),
  total: 10,
  reserved: 0,
  blocked: 0,
  available: 10,
  notes: "",
  isActive: true,
  ...overrides,
});

test("period round-trip preserves exactly the stored [startDate, endDate) days", () => {
  const storedDates = getDatesBetween({
    startDate: localDate(1),
    endDate: localDate(5),
  });
  const [period] = buildContiguousInventoryPeriods(
    storedDates.map((date, index) => row(index + 1, { date })),
  );
  const roundTripDates = getDatesBetween(period);

  assert.equal(dateKey(period.startDate), dateKey(localDate(1)));
  assert.equal(dateKey(period.endDate), dateKey(localDate(5)));
  assert.deepEqual(roundTripDates.map(dateKey), storedDates.map(dateKey));
});

test("non-contiguous inventory days produce separate periods", () => {
  const periods = buildContiguousInventoryPeriods([
    row(1), row(2), row(4), row(5),
  ]);

  assert.equal(periods.length, 2);
  assert.deepEqual(
    periods.map(({ startDate, endDate, daysCount }) => ({
      startDate: dateKey(startDate),
      endDate: dateKey(endDate),
      daysCount,
    })),
    [
      { startDate: dateKey(localDate(1)), endDate: dateKey(localDate(3)), daysCount: 2 },
      { startDate: dateKey(localDate(4)), endDate: dateKey(localDate(6)), daysCount: 2 },
    ],
  );
});

test("adjacent periods with identical quantities keep separate identities", () => {
  const periods = buildContiguousInventoryPeriods([
    row(1, { periodId: "first" }), row(2, { periodId: "first" }),
    row(3, { periodId: "second" }), row(4, { periodId: "second" }),
  ]);
  assert.deepEqual(periods.map((period) => period.daysCount), [2, 2]);
});

test("period synthetic keys remain unique when resource identifiers contain separators", () => {
  const periods = buildContiguousInventoryPeriods([
    row(1, { inventoryType: "room-Type", itemId: "a-b" }),
    row(1, { inventoryType: "room", itemId: "Type-a-b" }),
  ]);
  assert.equal(new Set(periods.map(({ rowKey }) => rowKey)).size, 2);
});

const createDeleteModel = (records) => {
  let updateFilter = null;
  let update = null;
  return {
    model: {
      find: () => ({
        select() { return this; },
        lean: async () => records,
      }),
      updateMany: async (filter, nextUpdate) => {
        updateFilter = filter;
        update = nextUpdate;
        return { modifiedCount: records.length };
      },
    },
    captured: () => ({ updateFilter, update }),
  };
};

test("period delete soft deletes by the domain contract instead of a synthetic id", async () => {
  const store = createDeleteModel([row(1), row(2)]);
  const result = await softDeleteAdminInventoryPeriod({
    inventoryType: "roomType",
    itemId: "room-1",
    startDate: localDate(1),
    endDate: localDate(3),
    userId: "admin-1",
    InventoryModel: store.model,
    startSession: null,
  });

  assert.equal(result.count, 2);
  assert.deepEqual(store.captured().updateFilter._id.$in, ["inventory-1", "inventory-2"]);
  assert.equal(store.captured().update.$set.isDeleted, true);
  assert.equal(store.captured().update.$set.isActive, false);
});

test("reserved inventory on any day rejects the complete period delete", async () => {
  const store = createDeleteModel([row(1), row(2, { reserved: 1, available: 9 })]);

  await assert.rejects(
    () => softDeleteAdminInventoryPeriod({
      inventoryType: "roomType",
      itemId: "room-1",
      startDate: localDate(1),
      endDate: localDate(3),
      InventoryModel: store.model,
      startSession: null,
    }),
    ({ code, statusCode }) =>
      code === "INVENTORY_DELETE_HAS_RESERVATIONS" && statusCode === 409,
  );
  assert.equal(store.captured().update, null);
});

test("the duplicate legacy RoomType period route and service are removed", () => {
  const routes = fs.readFileSync(
    new URL("../../routes/inventory/inventory-route.js", import.meta.url),
    "utf8",
  );
  const service = fs.readFileSync(
    new URL("../../services/booking/inventory-service.js", import.meta.url),
    "utf8",
  );

  assert.equal(routes.includes("/inventory/room-types"), false);
  assert.equal(service.includes("createRoomTypeInventoryForPeriod"), false);
});

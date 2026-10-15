import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  buildContiguousInventoryPeriods,
  getDatesBetween,
  softDeleteAdminInventoryPeriod,
} from "../../services/booking/inventory-service.js";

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

import assert from "node:assert/strict";
import test from "node:test";

import {
  softDeleteAdminInventory,
  updateAdminInventory,
  upsertAdminInventoryPeriod,
} from "../../services/booking/inventory-service.js";

const dateKey = (value) => {
  const date = new Date(value);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
};
const clone = (value) => structuredClone(value);

const createStore = (initialRows = []) => {
  const rows = initialRows.map((row, index) => ({
    _id: row._id || `inventory-${index + 1}`,
    inventoryType: "roomType",
    itemId: "room-1",
    isActive: true,
    isDeleted: false,
    reserved: 0,
    blocked: 0,
    ...clone(row),
  }));

  const findRow = (filter = {}) => rows.find((row) => {
    if (filter._id && row._id !== filter._id) return false;
    if (filter.inventoryType && row.inventoryType !== filter.inventoryType) return false;
    if (filter.itemId && row.itemId !== filter.itemId) return false;
    if (filter.date && dateKey(row.date) !== dateKey(filter.date)) return false;
    if (filter.isDeleted?.$ne === true && row.isDeleted === true) return false;
    return true;
  });

  const InventoryModel = {
    findOneAndUpdate: async (filter, update) => {
      const row = findRow(filter);
      if (!row) return null;

      if (filter.reserved?.$lte !== undefined && row.reserved > filter.reserved.$lte) {
        return null;
      }

      if (filter.$expr) {
        const fields = update[0].$set;
        if (row.reserved + fields.blocked > fields.total) return null;
        row.date = fields.date ?? row.date;
        row.total = fields.total;
        row.blocked = fields.blocked;
        row.available = row.total - row.reserved - row.blocked;
        row.notes = fields.notes;
        row.isActive = fields.isActive;
        row.isDeleted = false;
        row.deletedAt = null;
        row.deletedBy = null;
      } else {
        Object.assign(row, clone(update.$set || {}));
      }
      return clone(row);
    },
    findOne: (filter) => ({
      lean: async () => clone(findRow(filter) || null),
    }),
    findById: (id) => ({
      lean: async () => clone(rows.find((row) => row._id === id) || null),
    }),
    create: async (data) => {
      const row = { _id: `inventory-${rows.length + 1}`, ...clone(data) };
      rows.push(row);
      return clone(row);
    },
  };

  return {
    InventoryModel,
    row: (id) => clone(rows.find((row) => row._id === id)),
    rows: () => clone(rows),
  };
};

test("admin period upsert preserves reserved and derives available", async () => {
  const store = createStore([{
    _id: "existing",
    date: "2026-09-01",
    total: 10,
    reserved: 3,
    blocked: 1,
    available: 6,
  }]);

  await upsertAdminInventoryPeriod({
    inventoryType: "roomType",
    itemId: "room-1",
    startDate: "2026-09-01",
    endDate: "2026-09-02",
    total: 12,
    blocked: 2,
    reserved: 0,
    available: 12,
    InventoryModel: store.InventoryModel,
  });

  assert.equal(store.row("existing").reserved, 3);
  assert.equal(store.row("existing").available, 7);
});

test("admin period upsert rejects capacity below reserved plus blocked", async () => {
  const store = createStore([{
    date: "2026-09-01",
    total: 10,
    reserved: 3,
    blocked: 1,
    available: 6,
  }]);

  await assert.rejects(
    () => upsertAdminInventoryPeriod({
      inventoryType: "roomType",
      itemId: "room-1",
      startDate: "2026-09-01",
      endDate: "2026-09-02",
      total: 4,
      blocked: 2,
      InventoryModel: store.InventoryModel,
    }),
    ({ code, statusCode }) =>
      code === "INVENTORY_CAPACITY_BELOW_CONSUMED" && statusCode === 409,
  );
});

test("admin period upsert creates new inventory with system-owned reserved", async () => {
  const store = createStore();

  await upsertAdminInventoryPeriod({
    inventoryType: "roomType",
    itemId: "room-1",
    startDate: "2026-09-01",
    endDate: "2026-09-02",
    total: 8,
    blocked: 2,
    reserved: 7,
    available: 1,
    InventoryModel: store.InventoryModel,
  });

  assert.equal(store.rows()[0].reserved, 0);
  assert.equal(store.rows()[0].available, 6);
});

test("admin period upsert rejects TripDeparture inventory", async () => {
  const store = createStore();

  await assert.rejects(
    () => upsertAdminInventoryPeriod({
      inventoryType: "tripDeparture",
      itemId: "departure-1",
      startDate: "2026-09-01",
      endDate: "2026-09-02",
      total: 8,
      InventoryModel: store.InventoryModel,
    }),
    ({ code, field, statusCode }) =>
      code === "INVENTORY_PERIOD_TYPE_UNSUPPORTED" &&
      field === "inventoryType" &&
      statusCode === 400,
  );
});

test("admin single update ignores reserved and enforces the capacity invariant", async () => {
  const store = createStore([{
    _id: "existing",
    date: "2026-09-01",
    total: 8,
    reserved: 3,
    blocked: 1,
    available: 4,
  }]);

  await updateAdminInventory({
    inventoryId: "existing",
    data: { total: 9, blocked: 2, reserved: 0, available: 9 },
    InventoryModel: store.InventoryModel,
  });
  assert.equal(store.row("existing").reserved, 3);
  assert.equal(store.row("existing").available, 4);

  await assert.rejects(
    () => updateAdminInventory({
      inventoryId: "existing",
      data: { total: 4, blocked: 2 },
      InventoryModel: store.InventoryModel,
    }),
    ({ code }) => code === "INVENTORY_CAPACITY_BELOW_CONSUMED",
  );
});

test("TripDeparture inventory update accepts only operational fields", async () => {
  const store = createStore([{
    _id: "departure-inventory",
    inventoryType: "tripDeparture",
    itemId: "departure-1",
    date: "2026-09-01",
    total: 8,
    reserved: 3,
    blocked: 1,
    available: 4,
  }]);
  const canonicalDepartureAt = new Date(2026, 8, 5, 14, 30);
  const TripDepartureModel = {
    findOne: () => ({
      lean: async () => ({
        _id: "departure-1",
        departureAt: canonicalDepartureAt,
        capacity: { totalSeats: 10 },
      }),
    }),
  };

  await updateAdminInventory({
    inventoryId: "departure-inventory",
    data: {
      blocked: 2,
      notes: "Gate closed",
      total: 100,
      reserved: 0,
      available: 100,
      date: "2030-01-01",
      itemId: "other-departure",
      inventoryType: "roomType",
      isActive: false,
    },
    InventoryModel: store.InventoryModel,
    TripDepartureModel,
  });

  const updated = store.row("departure-inventory");
  assert.equal(updated.inventoryType, "tripDeparture");
  assert.equal(updated.itemId, "departure-1");
  assert.equal(dateKey(updated.date), dateKey(canonicalDepartureAt));
  assert.equal(updated.total, 10);
  assert.equal(updated.reserved, 3);
  assert.equal(updated.blocked, 2);
  assert.equal(updated.available, 5);
  assert.equal(updated.notes, "Gate closed");
  assert.equal(updated.isActive, true);
});

test("admin delete rejects consumed inventory and soft deletes unused inventory", async () => {
  const store = createStore([
    { _id: "consumed", date: "2026-09-01", total: 5, reserved: 1 },
    { _id: "unused", date: "2026-09-02", total: 5, reserved: 0 },
  ]);

  await assert.rejects(
    () => softDeleteAdminInventory({
      inventoryId: "consumed",
      InventoryModel: store.InventoryModel,
    }),
    ({ code, statusCode }) =>
      code === "INVENTORY_DELETE_HAS_RESERVATIONS" && statusCode === 409,
  );

  await softDeleteAdminInventory({
    inventoryId: "unused",
    userId: "admin-1",
    InventoryModel: store.InventoryModel,
  });
  assert.equal(store.row("unused").isDeleted, true);
  assert.equal(store.row("unused").isActive, false);
  assert.equal(store.row("unused").deletedBy, "admin-1");
});

import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Visa from "../../models/visa-model.js";
import Inventory from "../../models/inventory-model.js";

import { assertDraftVisaInventoryContract } from "../../services/visas/visa-inventory-contract-service.js";
import { createDraftInventoryHoldEnsurer } from "../../services/draft-bookings/draft-inventory-hold-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";

const draftWithVisa = (overrides = {}) => ({
  _id: "draft-1",
  travelers: [{}, {}],
  program: null,
  data: {
    selectedProducts: [{ type: "visa", productId: "visa-1" }],
    searchCriteria: { travelersCount: 2 },
  },
  ...overrides,
});

test("always-available Visa does not require an inventory period", async () => {
  let availabilityCalls = 0;
  const result = await assertDraftVisaInventoryContract({
    draft: draftWithVisa(),
    dependencies: {
      findVisa: async () => ({ _id: "visa-1", isAlwaysAvailable: true }),
      checkAvailability: async () => { availabilityCalls += 1; },
    },
  });

  assert.equal(result.isAlwaysAvailable, true);
  assert.equal(result.quantity, 2);
  assert.equal(availabilityCalls, 0);
});

test("limited Visa rejects a crafted selection without a valid period", async () => {
  await assert.rejects(
    assertDraftVisaInventoryContract({
      draft: draftWithVisa(),
      dependencies: {
        findVisa: async () => ({ _id: "visa-1", isAlwaysAvailable: false }),
      },
    }),
    (error) =>
      error.statusCode === 400 && error.message === "VISA_INVENTORY_PERIOD_REQUIRED",
  );
});

test("limited Visa uses Visa identity, [startDate,endDate), and traveler quantity", async () => {
  let input;
  const result = await assertDraftVisaInventoryContract({
    draft: draftWithVisa({
      program: { startDate: "2030-01-10", endDate: "2030-01-13" },
      travelers: [{}, {}, {}],
    }),
    dependencies: {
      findVisa: async () => ({ _id: "visa-1", isAlwaysAvailable: false }),
      checkAvailability: async (value) => {
        input = value;
        return { isAvailable: true, minAvailable: 4, reason: "AVAILABLE" };
      },
      InventoryModel: {},
    },
  });

  assert.equal(input.inventoryType, "visa");
  assert.equal(input.itemId, "visa-1");
  assert.equal(input.startDate, "2030-01-10");
  assert.equal(input.endDate, "2030-01-13");
  assert.equal(input.requestedQuantity, 3);
  assert.equal(result.quantity, 3);
});

test("limited Visa rejects insufficient inventory", async () => {
  await assert.rejects(
    assertDraftVisaInventoryContract({
      draft: draftWithVisa({
        program: { startDate: "2030-01-10", endDate: "2030-01-13" },
      }),
      dependencies: {
        findVisa: async () => ({ _id: "visa-1", isAlwaysAvailable: false }),
        checkAvailability: async () => ({ isAvailable: false, reason: "NOT_ENOUGH" }),
      },
    }),
    (error) =>
      error.statusCode === 409 && error.message === "VISA_INVENTORY_UNAVAILABLE",
  );
});

test("retired or inactive Visa remains rejected", async () => {
  await assert.rejects(
    assertDraftVisaInventoryContract({
      draft: draftWithVisa(),
      dependencies: { findVisa: async () => null },
    }),
    (error) => error.statusCode === 409,
  );
});

test("hold orchestration validates Visa before building or creating a hold", async () => {
  const calls = [];
  const ensureHold = createDraftInventoryHoldEnsurer({
    assertVisaInventory: async ({ draft }) => calls.push(`assert:${draft._id}`),
    buildRequirements: () => {
      calls.push("build");
      return {
        programReservation: null,
        inventoryReservations: [{ inventoryType: "visa", quantity: 2 }],
      };
    },
    createHold: async () => {
      calls.push("hold");
      return { _id: "hold-1" };
    },
  });

  await ensureHold({ draft: draftWithVisa(), idempotencyKey: "visa:draft-1" });
  assert.deepEqual(calls, ["assert:draft-1", "build", "hold"]);
});

test("hold orchestration passes its transaction session to visa validation", async () => {
  const session = {};
  let observedSession;
  const ensureHold = createDraftInventoryHoldEnsurer({
    assertVisaInventory: async (input) => { observedSession = input.session; return null; },
    buildRequirements: () => ({ programReservation: null, inventoryReservations: [] }),
  });
  await ensureHold({ draft: draftWithVisa(), idempotencyKey: "visa:draft-1", session });
  assert.equal(observedSession, session);
});

test("visa hold requirements use the validated availability period and quantity", () => {
  const draft = draftWithVisa({
    data: { selectedProducts: [{ type: "visa", productId: "507f1f77bcf86cd799439011" }], searchCriteria: { travelersCount: 2, startDate: "2030-01-10", endDate: "2030-01-13" } },
  });
  const visaInventory = { isAlwaysAvailable: false, startDate: "2030-01-10", endDate: "2030-01-13", quantity: 2 };
  const reservations = buildInventoryRequirementsFromDraft({ draft, visaInventory }).inventoryReservations;
  assert.equal(reservations.length, 1);
  assert.equal(reservations[0].inventoryType, "visa");
  assert.equal(reservations[0].quantity, 2);
  assert.equal(reservations[0].startDate, visaInventory.startDate);
  assert.equal(reservations[0].endDate, visaInventory.endDate);
  assert.equal(buildInventoryRequirementsFromDraft({ draft, visaInventory: { isAlwaysAvailable: true } }).inventoryReservations.length, 0);
});

test("replica set: visa and inventory reads use the transaction snapshot", { timeout: 120000 }, async (context) => {
  if (!process.env.TEST_MONGOD_BINARY) return context.skip("Set TEST_MONGOD_BINARY for the isolated replica set");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  let session;
  try {
    await mongoose.connect(replica.getUri(), { dbName: `visa_snapshot_${Date.now()}_${process.pid}` });
    await Promise.all([Visa.init(), Inventory.init()]);
    const visa = await Visa.create({ name: { ar: "تأشيرة", en: "Visa" }, description: { ar: "اختبار", en: "Test" }, duration: "30", validity: "30", price: 100, visaType: new mongoose.Types.ObjectId(), createdBy: new mongoose.Types.ObjectId(), isAlwaysAvailable: false });
    await Inventory.create({ inventoryType: "visa", itemId: visa._id, date: new Date("2035-01-10T00:00:00.000Z"), total: 2, available: 2, isActive: true });
    const draft = draftWithVisa({ data: { selectedProducts: [{ type: "visa", productId: visa._id }], searchCriteria: { startDate: "2035-01-10", endDate: "2035-01-11", travelersCount: 2 } } });
    session = await mongoose.startSession();
    session.startTransaction();
    const before = await assertDraftVisaInventoryContract({ draft, session });
    assert.equal(before.isAlwaysAvailable, false);
    await Visa.updateOne({ _id: visa._id }, { $set: { isActive: false } });
    await Inventory.updateOne({ inventoryType: "visa", itemId: visa._id }, { $set: { available: 0, reserved: 2 } });
    const during = await assertDraftVisaInventoryContract({ draft, session });
    assert.equal(during.availability.isAvailable, true);
    await assert.rejects(() => assertDraftVisaInventoryContract({ draft }), (error) => error.message === "PRICING_PRODUCT_UNAVAILABLE");
    await session.abortTransaction();
  } finally {
    if (session) await session.endSession();
    await mongoose.disconnect();
    await replica.stop();
  }
});


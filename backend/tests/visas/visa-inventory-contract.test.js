import assert from "node:assert/strict";
import test from "node:test";

import { assertDraftVisaInventoryContract } from "../../services/visas/visa-inventory-contract-service.js";
import { createDraftInventoryHoldEnsurer } from "../../services/draft-bookings/draft-inventory-hold-service.js";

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


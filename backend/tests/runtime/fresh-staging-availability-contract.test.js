import assert from "node:assert/strict";
import test from "node:test";

import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { buildFreshStagingAvailability } from "../../scripts/operations/fresh-staging-availability-contract.js";
import { getDatesBetween } from "../../services/availability/inventory-availability-service.js";
import { normalizeInventoryDate } from "../../services/booking/inventory-service.js";

test("fresh staging availability keeps departure inside the program and covers every stay date", () => {
  const programStart = new Date("2027-01-13T10:00:00.000Z");
  const programEnd = new Date("2027-01-20T10:00:00.000Z");
  const contract = buildFreshStagingAvailability({ programStart, programEnd });

  assert.ok(contract.departureAt >= programStart);
  assert.ok(contract.departureAt < programEnd);
  assert.ok(contract.arrivalAt <= programEnd);
  assert.deepEqual(contract.roomInventoryDates, getDatesBetween(programStart, programEnd));
  assert.equal(contract.roomInventoryDates.length, 7);
  assert.equal(contract.roomInventoryType, INVENTORY_TYPES.ROOM_TYPE);
  assert.equal(contract.tripInventoryType, INVENTORY_TYPES.TRIP_DEPARTURE);
  assert.deepEqual(contract.tripInventoryDate, normalizeInventoryDate(contract.departureAt));
});

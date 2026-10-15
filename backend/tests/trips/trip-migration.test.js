import assert from "node:assert/strict";
import test from "node:test";

import {
  buildLegacyMigrationPlan,
  classifyLegacyTrip,
  migrateLegacyTrips,
  migrationKeyForTrip,
  verifyTripMigration,
} from "../../scripts/migrations/trips/trip-migration-lib.js";

const trip = (overrides = {}) => ({
  _id: "64b000000000000000000001",
  tripType: "transport",
  startDate: "2030-01-01T08:00:00.000Z",
  duration: { days: 1 },
  capacity: { totalSeats: 10 },
  pricing: { basePrice: 100, currency: "SAR" },
  isActive: true,
  ...overrides,
});

const createMigrationDb = ({
  trips = [], departures = [], legacyInventories = [], departureInventories = [],
  drafts = [], bookings = [], holds = [],
} = {}) => {
  let writes = 0;
  const collection = (name) => ({
    find: (query = {}) => ({
      toArray: async () => {
        if (name === "trips") return trips;
        if (name === "tripdepartures") return departures;
        if (name === "draftbookings") return drafts;
        if (name === "bookings") return bookings;
        if (name === "inventoryholds") return holds;
        if (name === "inventories") {
          if (query.inventoryType === "trip") return legacyInventories;
          return departureInventories.filter((row) =>
            String(row.itemId) === String(query.itemId)
            && new Date(row.date).getTime() === new Date(query.date).getTime()
            && row.isDeleted !== true,
          );
        }
        return [];
      },
    }),
    findOne: async (query) =>
      name === "trips"
        ? trips.find(({ _id }) => String(_id) === String(query._id)) || null
        : null,
    findOneAndUpdate: async () => { writes += 1; throw new Error("unexpected write"); },
    updateOne: async () => { writes += 1; throw new Error("unexpected write"); },
  });

  return { collection, getWrites: () => writes };
};

test("legacy trip classification maps safe types and never guesses package", () => {
  assert.deepEqual(classifyLegacyTrip(trip()).mapping, {
    type: "LAND",
    subtype: "TRANSPORT",
  });
  assert.equal(classifyLegacyTrip(trip({ tripType: "tour" })).mapping.subtype, "TOUR");
  assert.equal(classifyLegacyTrip(trip({ tripType: "activity" })).mapping.subtype, "ACTIVITY");
  assert.equal(classifyLegacyTrip(trip({ tripType: "package" })).status, "MANUAL_REVIEW");
});

test("migration requires reliable date and capacity", () => {
  assert.equal(classifyLegacyTrip(trip({ startDate: null })).status, "MANUAL_REVIEW");
  assert.equal(classifyLegacyTrip(trip({ capacity: { totalSeats: 0 } })).status, "MANUAL_REVIEW");
});

test("migration plan recomputes available and has a deterministic key", () => {
  const plan = buildLegacyMigrationPlan({
    trip: trip(),
    inventoryRows: [{ total: 10, reserved: 3, blocked: 2 }],
    now: new Date("2029-01-01T00:00:00.000Z"),
  });

  assert.equal(plan.departure.migration.key, migrationKeyForTrip(trip()._id));
  assert.equal(plan.inventory.available, 5);
  assert.equal(plan.departure.status, "SCHEDULED");
});

test("migration reports inconsistent or ambiguous inventory for review", () => {
  assert.equal(buildLegacyMigrationPlan({
    trip: trip(),
    inventoryRows: [{ total: 2, reserved: 3, blocked: 0 }],
  }).classification.status, "INVENTORY_INCONSISTENT");

  assert.equal(buildLegacyMigrationPlan({
    trip: trip(),
    inventoryRows: [{ total: 10 }, { total: 10 }],
  }).classification.status, "MANUAL_REVIEW");
});

test("trip migration verify passes only when no legacy dependency remains", async () => {
  const db = createMigrationDb();
  const report = await verifyTripMigration(db);

  assert.equal(report.ok, true);
  assert.deepEqual(report.gate, {
    manualReview: 0,
    unmappable: 0,
    inconsistentInventory: 0,
    legacyTripInventories: 0,
    draftsMissingDepartureId: 0,
    bookingsMissingTripDeparture: 0,
    requiredTripsWithoutDeparture: 0,
    invalidMigratedDepartureInventories: 0,
    activeLegacyHolds: 0,
  });
  assert.deepEqual(report.issues, []);
  assert.equal(db.getWrites(), 0);
});

test("trip migration verify reports every blocking legacy dependency with ids", async () => {
  const migratedTrip = trip({ _id: "migrated" });
  const departureAt = new Date(migratedTrip.startDate);
  const db = createMigrationDb({
    trips: [
      trip({ _id: "manual", tripType: "package" }),
      trip({ _id: "unmappable", tripType: "unknown" }),
      trip({ _id: "required" }),
      trip({ _id: "inconsistent" }),
      migratedTrip,
    ],
    departures: [{
      _id: "departure-invalid-inventory",
      tripId: migratedTrip._id,
      departureAt,
      migration: { key: migrationKeyForTrip(migratedTrip._id), legacyTripId: migratedTrip._id },
    }],
    legacyInventories: [{
      _id: "legacy-inventory",
      itemId: "inconsistent",
      total: 1,
      reserved: 2,
      blocked: 0,
    }],
    departureInventories: [{
      _id: "invalid-new-inventory",
      itemId: "departure-invalid-inventory",
      date: departureAt,
      total: 10,
      reserved: 2,
      blocked: 1,
      available: 10,
    }],
    drafts: [{ _id: "legacy-draft" }],
    bookings: [{ _id: "legacy-booking" }],
    holds: [{ _id: "legacy-hold" }],
  });

  const report = await verifyTripMigration(db);
  const issueByCode = new Map(report.issues.map((issue) => [issue.code, issue]));

  assert.equal(report.ok, false);
  assert.deepEqual(report.gate, {
    manualReview: 1,
    unmappable: 1,
    inconsistentInventory: 1,
    legacyTripInventories: 1,
    draftsMissingDepartureId: 1,
    bookingsMissingTripDeparture: 1,
    requiredTripsWithoutDeparture: 1,
    invalidMigratedDepartureInventories: 1,
    activeLegacyHolds: 1,
  });
  assert.deepEqual(issueByCode.get("MANUAL_REVIEW_REMAINING").tripIds, ["manual"]);
  assert.deepEqual(issueByCode.get("UNMAPPABLE_REMAINING").tripIds, ["unmappable"]);
  assert.deepEqual(issueByCode.get("INCONSISTENT_INVENTORY_REMAINING").tripIds, ["inconsistent"]);
  assert.deepEqual(issueByCode.get("REQUIRED_TRIP_WITHOUT_DEPARTURE").tripIds, ["required"]);
  assert.deepEqual(issueByCode.get("LEGACY_TRIP_INVENTORY_REMAINING").inventoryIds, ["legacy-inventory"]);
  assert.deepEqual(issueByCode.get("DRAFTS_WITHOUT_TRIP_DEPARTURE").draftIds, ["legacy-draft"]);
  assert.deepEqual(issueByCode.get("BOOKINGS_WITHOUT_TRIP_DEPARTURE").bookingIds, ["legacy-booking"]);
  assert.deepEqual(issueByCode.get("ACTIVE_LEGACY_HOLDS").holdIds, ["legacy-hold"]);
  assert.equal(issueByCode.has("INVENTORY_COUNTER_MISMATCH"), true);
  assert.equal(db.getWrites(), 0);
});

test("trip migration dry-run builds its plan without invoking database writes", async () => {
  const db = createMigrationDb({ trips: [trip()] });
  const report = await migrateLegacyTrips(db, { execute: false });

  assert.equal(report.execute, false);
  assert.equal(report.migrated, 1);
  assert.equal(db.getWrites(), 0);
});

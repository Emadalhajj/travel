import test from "node:test";
import assert from "node:assert/strict";

import Trip from "../../models/transportition/trip-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import {
  getPublicTripDeparturesService,
} from "../../services/trips/trip-departure-service.js";
import {
  getPublicTripsService,
} from "../../services/trips/trip-service.js";
import tripRoutes, {
  adminTripRoutes,
} from "../../routes/trips/trip-routers.js";

const departureId = "64b000000000000000000002";
const tripId = "64b000000000000000000001";

const routeStack = (router, method, path) => router.stack.find(
  (layer) => layer.route?.path === path && layer.route?.methods?.[method],
)?.route.stack;

test("trip reads expose separate public and protected admin contracts", () => {
  assert.equal(routeStack(tripRoutes, "get", "/").length, 1);
  assert.equal(routeStack(tripRoutes, "get", "/:id").length, 1);

  for (const path of ["/", "/:id"]) {
    const stack = routeStack(adminTripRoutes, "get", path);
    assert.equal(stack[0].name, "protect");
    assert.equal(stack.length, 3);
  }
});

test("public departure list enforces sellable records and a safe projection", async (t) => {
  const originals = {
    tripFind: Trip.find,
    departureFind: TripDeparture.find,
    count: TripDeparture.countDocuments,
  };
  t.after(() => {
    Trip.find = originals.tripFind;
    TripDeparture.find = originals.departureFind;
    TripDeparture.countDocuments = originals.count;
  });

  let filter;
  let projection;
  Trip.find = () => ({ distinct: async () => [tripId] });
  TripDeparture.find = (value) => {
    filter = value;
    const query = {
      select(value) { projection = value; return query; },
      populate() { return query; },
      sort() { return query; },
      skip() { return query; },
      limit() { return query; },
      lean: async () => [{
        _id: departureId,
        tripId: { _id: tripId, isActive: true },
        source: "MANUAL",
        inventory: { available: 7 },
      }],
    };
    return query;
  };
  TripDeparture.countDocuments = async () => 1;

  const result = await getPublicTripDeparturesService({ query: {} });

  assert.equal(filter.status, "SCHEDULED");
  assert.equal(filter.isActive, true);
  assert.equal(filter.isDeleted, false);
  assert.ok(filter.departureAt.$gt instanceof Date);
  assert.deepEqual(filter.tripId.$in, [tripId]);
  for (const field of [
    "providerId",
    "providerSnapshot",
    "createdBy",
    "updatedBy",
    "notesAr",
    "notesEn",
  ]) {
    assert.equal(projection.includes(field), false, field);
  }
  assert.equal(result.departures[0].available, 7);
  assert.equal("inventory" in result.departures[0], false);
});

test("public trip list always enforces active records and excludes admin fields", async (t) => {
  const originals = {
    find: Trip.find,
    count: Trip.countDocuments,
  };
  t.after(() => {
    Trip.find = originals.find;
    Trip.countDocuments = originals.count;
  });

  let filter;
  let projection;
  Trip.find = (value) => {
    filter = value;
    const query = {
      select(value) { projection = value; return query; },
      populate() { return query; },
      sort() { return query; },
      skip() { return query; },
      limit: async () => [{ _id: tripId, nameEn: "Trip" }],
    };
    return query;
  };
  Trip.countDocuments = async () => 1;

  const result = await getPublicTripsService({ query: { isActive: "false" } });

  assert.deepEqual(filter, { isActive: true, isDeleted: false });
  for (const field of [
    "createdBy",
    "updatedBy",
    "capacity",
    "startDate",
    "departuresCount",
  ]) {
    assert.equal(projection.includes(field), false, field);
  }
  assert.equal(result.trips.length, 1);
});

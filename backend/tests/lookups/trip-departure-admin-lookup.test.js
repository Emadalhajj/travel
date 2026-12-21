import assert from "node:assert/strict";
import test from "node:test";

import {
  ADMIN_LOOKUP_DEFINITIONS,
  getAdminLookupService,
} from "../../services/lookups/admin-lookup-service.js";

test("TripDeparture admin lookup returns only the field contract", async () => {
  const captured = {};
  const departureAt = new Date(Date.now() + 86_400_000);
  const rows = [{
    _id: "departure-1",
    tripId: { nameAr: "رحلة مكة", nameEn: "Makkah Trip" },
    departureAt,
    serviceNumber: "TR-10",
    capacity: { totalSeats: 40 },
    providerSnapshot: { secret: "not-for-lookup" },
  }];
  const query = {
    select(value) { captured.fields = value; return this; },
    sort(value) { captured.sort = value; return this; },
    limit(value) { captured.limit = value; return this; },
    populate(value) { captured.populate = value; return this; },
    async lean() { return rows; },
  };
  const model = {
    find(filter) { captured.filter = filter; return query; },
  };
  const result = await getAdminLookupService({
    type: "trip-departures",
    definitionsMap: {
      "trip-departures": {
        ...ADMIN_LOOKUP_DEFINITIONS["trip-departures"],
        model,
      },
    },
  });

  assert.equal(captured.filter.status, "SCHEDULED");
  assert.equal(captured.filter.source, "MANUAL");
  assert.equal(captured.filter.isActive, true);
  assert.equal(captured.filter.isDeleted.$ne, true);
  assert.ok(captured.filter.departureAt.$gt instanceof Date);
  assert.deepEqual(captured.populate, { path: "tripId", select: "nameAr nameEn" });
  assert.deepEqual(result, [{
      value: "departure-1",
      _id: "departure-1",
      couponEligible: false,
    labelAr: `رحلة مكة — TR-10 — ${departureAt.toISOString()}`,
    labelEn: `Makkah Trip — TR-10 — ${departureAt.toISOString()}`,
    date: departureAt.toISOString(),
    total: 40,
  }]);
});

test("Transport lookup applies the trip-compatible vehicle filter", async () => {
  const captured = {};
  const query = {
    select() { return this; },
    sort() { return this; },
    limit() { return this; },
    async lean() { return []; },
  };
  const model = { find(filter) { captured.filter = filter; return query; } };

  await getAdminLookupService({
    type: "transports",
    tripType: "AIR",
    definitionsMap: { transports: { ...ADMIN_LOOKUP_DEFINITIONS.transports, model } },
  });

  assert.deepEqual(captured.filter.vehicleType, { $in: ["plane"] });
});

test("Transport admin lookup includes capacity for departure scheduling", async () => {
  const captured = {};
  const query = {
    select(value) { captured.fields = value; return this; },
    sort() { return this; },
    limit() { return this; },
    async lean() {
      return [{ _id: "transport-1", nameAr: "طائرة", nameEn: "Aircraft", capacity: 350, vehicleType: "plane" }];
    },
  };
  const model = { find() { return query; } };

  const result = await getAdminLookupService({
    type: "transports",
    definitionsMap: {
      transports: { ...ADMIN_LOOKUP_DEFINITIONS.transports, model },
    },
  });

  assert.match(captured.fields, /\bcapacity\b/);
  assert.deepEqual(result, [{
    _id: "transport-1",
    nameAr: "طائرة",
    nameEn: "Aircraft",
    capacity: 350,
    vehicleType: "plane",
  }]);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  assertDepartureTransportCapacity,
  assertTripTransportCompatible,
  getCompatibleTransportTypesForTrip,
  assertTransportCapacity,
  assertTransportCompatibleWithTrip,
  assertTransportCapacityCanBeReduced,
} from "../../services/transports/transport-capacity-service.js";

test("transport capacity accepts an equal passenger count and rejects overflow", () => {
  assert.doesNotThrow(() => assertTransportCapacity({
    passengersCount: 40,
    transport: { capacity: 40 },
  }));
  assert.throws(
    () => assertTransportCapacity({ passengersCount: 45, transport: { capacity: 40 } }),
    (error) => error.code === "TRIP_TRANSPORT_CAPACITY_EXCEEDED" &&
      error.field === "capacity.totalSeats" &&
      error.params.transportCapacity === 40,
  );
});

test("air departures accept planes only and enforce the rule server-side", async () => {
  assert.deepEqual(getCompatibleTransportTypesForTrip("AIR"), ["plane"]);
  assert.deepEqual(getCompatibleTransportTypesForTrip("SEA"), ["ship"]);
  assert.deepEqual(getCompatibleTransportTypesForTrip("LAND"), ["bus", "van", "car", "train", "other"]);
  assert.doesNotThrow(() => assertTransportCompatibleWithTrip({
    tripType: "AIR",
    transport: { vehicleType: "plane" },
  }));
  assert.throws(
    () => assertTransportCompatibleWithTrip({
      tripType: "AIR",
      transport: { vehicleType: "bus" },
    }),
    (error) => error.code === "TRIP_TRANSPORT_TYPE_INCOMPATIBLE" &&
      error.field === "segments.transportId",
  );

  const TransportModel = {
    find: () => ({
      select: async () => [{ _id: "bus-1", vehicleType: "bus", capacity: 500 }],
    }),
  };
  await assert.rejects(
    assertDepartureTransportCapacity({
      trip: { type: "AIR" },
      departure: {
        source: "MANUAL",
        capacity: { totalSeats: 250 },
        segments: [{ transportId: "bus-1" }],
      },
      TransportModel,
    }),
    (error) => error.code === "TRIP_TRANSPORT_TYPE_INCOMPATIBLE",
  );
});

test("trip definitions reject a selected transport from another travel mode", async () => {
  const plane = { _id: "plane-1", vehicleType: "plane", isActive: true };
  const TransportModel = {
    findOne: () => ({
      select: async () => plane,
    }),
  };

  await assertTripTransportCompatible({
    tripType: "AIR",
    transportId: "plane-1",
    TransportModel,
  });

  await assert.rejects(
    assertTripTransportCompatible({
      tripType: "SEA",
      transportId: "plane-1",
      TransportModel,
    }),
    (error) => error.code === "TRIP_TRANSPORT_TYPE_INCOMPATIBLE" &&
      error.field === "transportId",
  );
});

test("transport capacity cannot be reduced below a linked future departure", async () => {
  const TripModel = {
    find: () => ({ select: () => ({ lean: async () => [{ _id: "trip-1" }] }) }),
  };
  const TripDepartureModel = {
    findOne: () => ({
      select: () => ({ lean: async () => ({ capacity: { totalSeats: 45 } }) }),
    }),
  };
  await assert.rejects(
    assertTransportCapacityCanBeReduced({
      transportId: "transport-1",
      nextCapacity: 30,
      TripModel,
      TripDepartureModel,
    }),
    (error) => error.code === "TRANSPORT_CAPACITY_BELOW_FUTURE_TRIPS" &&
      error.field === "capacity",
  );
});

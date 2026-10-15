import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import Transport from "../../models/transportition/transport-model.js";
import Inventory from "../../models/inventory-model.js";
import {
  calculateRequiredVehicles,
  resolveRentalDurationUnits,
} from "../../services/vehicle-rentals/vehicle-rental-contract.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";
import {
  buildBookingItemsFromDraft,
  resolveVehicleRentalSnapshot,
} from "../../services/draft-bookings/draft-booking-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";
import { createDraftInventoryHoldEnsurer } from "../../services/draft-bookings/draft-inventory-hold-service.js";
import { getAvailableVehicleRentals } from "../../services/availability/package-availability-service.js";
import { retireVehicleRentalService } from "../../services/vehicle-rentals/vehicle-rental-service.js";
import { createVehicleRentalSchema } from "../../services/validators/vehicle-rental-validation.js";
import { extractBookedServices } from "../../services/reports/report-service.js";

for (const [pilgrimsCount, expected] of [[1, 1], [40, 1], [50, 1], [51, 2], [80, 2], [100, 2], [101, 3]]) {
  test(`capacity 50 and ${pilgrimsCount} passengers requires ${expected} vehicle units`, () => {
    assert.equal(calculateRequiredVehicles({ pilgrimsCount, capacity: 50 }), expected);
  });
}

test("invalid capacity cannot produce a reservation quantity", () => {
  assert.throws(
    () => calculateRequiredVehicles({ pilgrimsCount: 10, capacity: 0 }),
    ({ code }) => code === "VEHICLE_RENTAL_INVALID_TRANSPORT_CAPACITY",
  );
});

test("duration uses exact [startDate,endDate) units without approximating calendar periods", () => {
  assert.equal(resolveRentalDurationUnits({
    rentalType: "daily", startDate: "2030-10-10", endDate: "2030-10-13",
  }), 3);
  assert.equal(resolveRentalDurationUnits({
    rentalType: "monthly", startDate: "2030-01-15T00:00:00.000Z", endDate: "2030-04-15T00:00:00.000Z",
  }), 3);
  assert.throws(
    () => resolveRentalDurationUnits({
      rentalType: "monthly", startDate: "2030-01-15", endDate: "2030-02-14",
    }),
    ({ code }) => code === "VEHICLE_RENTAL_DURATION_NOT_DETERMINISTIC",
  );
});

const withPricingModels = async ({ rentalType = "daily", basePrice = 500, pricingPeriods = [] }, run) => {
  const rentalId = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  const originalRentalFind = VehicleRental.findOne;
  const originalTransportFind = Transport.findOne;
  VehicleRental.findOne = () => ({ lean: async () => ({
    _id: rentalId,
    transport: transportId,
    rentalType,
    pricing: { basePrice, currency: "SAR", pricingPeriods },
    pricingPolicy: { tax: { enabled: false, rate: 0, inclusive: false } },
  }) });
  Transport.findOne = () => ({ lean: async () => ({
    _id: transportId, capacity: 50, isActive: true, isDeleted: false,
  }) });
  try {
    await run({ rentalId, transportId });
  } finally {
    VehicleRental.findOne = originalRentalFind;
    Transport.findOne = originalTransportFind;
  }
};

test("daily pricing is authoritative per duration and required vehicle unit", async () => {
  await withPricingModels({ rentalType: "daily", basePrice: 500 }, async ({ rentalId }) => {
    const quote = await buildAuthoritativeDraftQuote({
      draft: {
        bookingContext: "CUSTOM_PACKAGE",
        travelers: Array.from({ length: 80 }, () => ({})),
        program: { startDate: "2030-10-10", endDate: "2030-10-13" },
        data: { selectedProducts: [{ type: "VEHICLE_RENTAL", productId: rentalId, price: 1 }] },
      },
    });
    assert.equal(quote.lines[0].sourceType, "VEHICLE_RENTAL");
    assert.equal(quote.lines[0].unitPrice, 1500);
    assert.equal(quote.lines[0].quantity, 2);
    assert.equal(quote.total, 3000);
  });
});

test("trip pricing is base price times required vehicle units", async () => {
  await withPricingModels({ rentalType: "trip", basePrice: 1000 }, async ({ rentalId }) => {
    const quote = await buildAuthoritativeDraftQuote({
      draft: {
        bookingContext: "CUSTOM_PACKAGE",
        travelers: Array.from({ length: 101 }, () => ({})),
        data: { selectedProducts: [{ type: "vehicleRental", productId: rentalId, price: 999999 }] },
      },
    });
    assert.equal(quote.lines[0].quantity, 3);
    assert.equal(quote.total, 3000);
  });
});

test("daily pricing applies authoritative pricing-period rates for each rental day", async () => {
  await withPricingModels({
    rentalType: "daily",
    basePrice: 500,
    pricingPeriods: [{
      periodType: "custom",
      startDate: new Date("2030-10-11"),
      endDate: new Date("2030-10-12"),
      price: 700,
      priority: 1,
      isActive: true,
    }],
  }, async ({ rentalId }) => {
    const quote = await buildAuthoritativeDraftQuote({ draft: {
      bookingContext: "CUSTOM_PACKAGE",
      travelers: [{}],
      program: { startDate: "2030-10-10", endDate: "2030-10-13" },
      data: { selectedProducts: [{ type: "vehicleRental", productId: rentalId }] },
    } });
    assert.equal(quote.lines[0].unitPrice, 1700);
    assert.equal(quote.total, 1700);
  });
});

test("availability checks VehicleRental inventory in vehicle units and returns a safe Transport projection", async () => {
  const rentalId = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  const originalRentalFind = VehicleRental.find;
  const originalInventoryFind = Inventory.find;
  let inventoryTotal = 2;
  VehicleRental.find = () => ({
    populate: () => ({ lean: async () => [{
      _id: rentalId,
      nameAr: "حافلة",
      nameEn: "Bus rental",
      rentalType: "daily",
      pricing: { basePrice: 1000, currency: "SAR" },
      isActive: true,
      transport: {
        _id: transportId,
        nameAr: "حافلة VIP",
        nameEn: "VIP Bus",
        vehicleType: "bus",
        capacity: 50,
        specs: { color: "white" },
        features: { wifi: true },
        deletedBy: "must-not-leak",
      },
    }] }),
  });
  Inventory.find = () => ({
    select: () => ({ lean: async () => [
      { itemId: rentalId, total: inventoryTotal, reserved: 0, blocked: 0, date: new Date("2030-10-10") },
    ] }),
  });
  try {
    const available = await getAvailableVehicleRentals({
      startDate: "2030-10-10", endDate: "2030-10-11", pilgrimsCount: 80,
    });
    assert.equal(available.length, 1);
    assert.equal(available[0].requiredVehicles, 2);
    assert.equal(String(available[0]._id), String(rentalId));
    assert.equal(available[0].transport.capacity, 50);
    assert.equal(available[0].transport.deletedBy, undefined);
    inventoryTotal = 1;
    const insufficient = await getAvailableVehicleRentals({
      startDate: "2030-10-10", endDate: "2030-10-11", pilgrimsCount: 80,
    });
    assert.deepEqual(insufficient, []);
  } finally {
    VehicleRental.find = originalRentalFind;
    Inventory.find = originalInventoryFind;
  }
});

test("booking and Inventory requirements preserve commercial and resource identities separately", () => {
  const rentalId = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  const draft = {
    travelers: Array.from({ length: 80 }, () => ({})),
    vehicleRental: {
      vehicleRentalId: rentalId,
      transportId,
      nameAr: "تأجير حافلة",
      nameEn: "Bus Rental",
      rentalType: "daily",
      startDate: "2030-10-10",
      endDate: "2030-10-13",
      requiredVehicles: 2,
      passengerCapacityPerUnit: 50,
    },
    pricing: { lines: [{
      sourceType: "VEHICLE_RENTAL", sourceId: rentalId, unitPrice: 1500, subtotal: 3000,
    }] },
    data: { selectedProducts: [{ type: "VEHICLE_RENTAL", productId: rentalId }] },
  };
  const items = buildBookingItemsFromDraft(draft);
  assert.equal(items.transport, null);
  assert.equal(String(items.vehicleRental.vehicleRentalId), String(rentalId));
  assert.equal(String(items.vehicleRental.transportId), String(transportId));
  assert.equal(items.vehicleRental.quantity, 2);

  const requirements = buildInventoryRequirementsFromDraft({ draft });
  assert.deepEqual(requirements.inventoryReservations.map((item) => ({
    inventoryType: item.inventoryType,
    itemId: String(item.itemId),
    quantity: item.quantity,
  })), [{ inventoryType: "vehicleRental", itemId: String(rentalId), quantity: 2 }]);
});

test("Draft snapshot derives capacity and required units from authoritative models", async () => {
  const rentalId = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  const originalRentalFind = VehicleRental.findOne;
  const originalTransportFind = Transport.findOne;
  VehicleRental.findOne = () => ({ lean: async () => ({
    _id: rentalId,
    transport: transportId,
    nameAr: "تأجير حافلة",
    nameEn: "Bus Rental",
    rentalType: "daily",
  }) });
  Transport.findOne = () => ({ lean: async () => ({ _id: transportId, capacity: 50 }) });
  try {
    const snapshot = await resolveVehicleRentalSnapshot({
      travelers: Array.from({ length: 80 }, () => ({})),
      program: { startDate: "2030-10-10", endDate: "2030-10-13" },
      data: { selectedProducts: [{
        type: "VEHICLE_RENTAL",
        productId: rentalId,
        requiredVehicles: 999,
        transport: { capacity: 1 },
      }] },
    });
    assert.equal(snapshot.requiredVehicles, 2);
    assert.equal(snapshot.passengerCapacityPerUnit, 50);
    assert.equal(String(snapshot.vehicleRentalId), String(rentalId));
    assert.equal(String(snapshot.transportId), String(transportId));
  } finally {
    VehicleRental.findOne = originalRentalFind;
    Transport.findOne = originalTransportFind;
  }
});

test("Draft hold receives the exact VehicleRental identity and unit quantity", async () => {
  const rentalId = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  let holdInput = null;
  const ensureHold = createDraftInventoryHoldEnsurer({
    createHold: async (input) => { holdInput = input; return { _id: "hold-1", ...input }; },
  });
  await ensureHold({
    draft: {
      _id: new mongoose.Types.ObjectId(),
      vehicleRental: {
        vehicleRentalId: rentalId,
        transportId,
        rentalType: "daily",
        startDate: "2030-10-10",
        endDate: "2030-10-13",
        requiredVehicles: 2,
        passengerCapacityPerUnit: 50,
      },
      data: { selectedProducts: [{ type: "VEHICLE_RENTAL", productId: rentalId }] },
    },
    idempotencyKey: "vehicle-rental-hold",
  });
  assert.equal(holdInput.inventoryReservations.length, 1);
  assert.equal(holdInput.inventoryReservations[0].inventoryType, "vehicleRental");
  assert.equal(String(holdInput.inventoryReservations[0].itemId), String(rentalId));
  assert.equal(holdInput.inventoryReservations[0].quantity, 2);
});

test("upstream booking representation does not classify underlying Transport as a second sale", () => {
  const rentalId = new mongoose.Types.ObjectId();
  const services = extractBookedServices({
    bookingItems: {
      transport: null,
      vehicleRental: { vehicleRentalId: rentalId, transportId: new mongoose.Types.ObjectId() },
    },
    data: { selectedProducts: [{ type: "VEHICLE_RENTAL", productId: rentalId }] },
  });
  assert.deepEqual(services.map(({ type }) => type), ["VEHICLE_RENTAL"]);
});

const retirementDependencies = (overrides = {}) => ({
  findRental: async () => ({ _id: new mongoose.Types.ObjectId(), isActive: true, async save() {} }),
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  hasReservedInventory: async () => false,
  hasActiveHold: async () => false,
  softDelete: async ({ document }) => { document.isDeleted = true; },
  ...overrides,
});

for (const dependency of ["hasActiveDraft", "hasActiveBooking", "hasReservedInventory", "hasActiveHold"]) {
  test(`retirement rejects ${dependency}`, async () => {
    await assert.rejects(
      retireVehicleRentalService({
        rentalId: new mongoose.Types.ObjectId(),
        dependencies: retirementDependencies({ [dependency]: async () => true }),
      }),
      ({ code, statusCode }) => code === "VEHICLE_RENTAL_HAS_ACTIVE_DEPENDENCIES" && statusCode === 409,
    );
  });
}

test("admin validation strips lifecycle-owned fields and rejects invalid commercial fields", () => {
  const valid = {
    transport: String(new mongoose.Types.ObjectId()),
    nameAr: "تأجير حافلة",
    nameEn: "Bus rental",
    rentalType: "daily",
    pricing: { basePrice: 100, currency: "SAR", pricingPeriods: [] },
    isDeleted: true,
    deletedBy: String(new mongoose.Types.ObjectId()),
  };
  const result = createVehicleRentalSchema.validate(valid, { stripUnknown: true });
  assert.equal(result.error, undefined);
  assert.equal(result.value.isDeleted, undefined);
  assert.equal(result.value.deletedBy, undefined);
  assert.ok(createVehicleRentalSchema.validate({ ...valid, rentalType: "invalid" }).error);
  assert.ok(createVehicleRentalSchema.validate({ ...valid, pricing: { basePrice: -1, currency: "SAR" } }).error);
});

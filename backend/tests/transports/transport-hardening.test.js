import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { readFileSync } from "node:fs";

import Transport from "../../models/transportition/transport-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import { buildAuthoritativeDraftQuote } from "../../services/pricing/draft-pricing-service.js";
import { retireTransportService } from "../../services/transports/transport-service.js";
import { createTransportSchema, updateTransportSchema } from "../../services/validators/transport-validation.js";

const transportDocument = () => ({
  _id: new mongoose.Types.ObjectId(),
  isActive: true,
  isDeleted: false,
  async save() {},
});

const retirementDependencies = (overrides = {}) => ({
  findTransport: async () => transportDocument(),
  hasActiveVehicleRental: async () => false,
  hasActiveTrip: async () => false,
  hasFutureDeparture: async () => false,
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  hasReservedInventory: async () => false,
  hasActiveHold: async () => false,
  softDelete: async ({ document }) => { document.isDeleted = true; },
  ...overrides,
});

test("direct SERVICE Transport draft is rejected with the domain error", async () => {
  await assert.rejects(
    buildAuthoritativeDraftQuote({
      draft: { bookingContext: "SERVICE", serviceType: "TRANSPORT" },
    }),
    ({ code, statusCode, field }) =>
      code === "TRANSPORT_RESOURCE_NOT_SELLABLE" &&
      statusCode === 400 && field === "serviceType",
  );
});

test("direct Transport in a mixed custom package cannot disappear from pricing", async () => {
  await assert.rejects(
    buildAuthoritativeDraftQuote({
      draft: {
        bookingContext: "CUSTOM_PACKAGE",
        data: { selectedProducts: [
          { type: "transport", productId: new mongoose.Types.ObjectId() },
          { type: "vehicleRental", productId: new mongoose.Types.ObjectId() },
        ] },
      },
    }),
    ({ code, field }) =>
      code === "TRANSPORT_RESOURCE_NOT_SELLABLE" &&
      field === "selectedProducts.type",
  );
});

test("VehicleRental remains a priced commercial product", async () => {
  const id = new mongoose.Types.ObjectId();
  const transportId = new mongoose.Types.ObjectId();
  const original = VehicleRental.findOne;
  const originalTransport = Transport.findOne;
  VehicleRental.findOne = () => ({ lean: async () => ({
    _id: id,
    transport: transportId,
    rentalType: "trip",
    pricing: { basePrice: 250, currency: "SAR" },
    pricingPolicy: { tax: { enabled: false, rate: 0, inclusive: false } },
  }) });
  Transport.findOne = () => ({ lean: async () => ({ _id: transportId, capacity: 50 }) });
  try {
    const quote = await buildAuthoritativeDraftQuote({
      draft: {
        bookingContext: "CUSTOM_PACKAGE",
        data: { selectedProducts: [{ type: "vehicleRental", productId: id }] },
      },
    });
    assert.equal(quote.lines[0].sourceType, "VEHICLE_RENTAL");
    assert.equal(quote.total, 250);
  } finally {
    VehicleRental.findOne = original;
    Transport.findOne = originalTransport;
  }
});

for (const [name, dependency] of [
  ["VehicleRental", "hasActiveVehicleRental"],
  ["Trip", "hasActiveTrip"],
  ["future TripDeparture", "hasFutureDeparture"],
  ["DraftBooking", "hasActiveDraft"],
  ["Booking", "hasActiveBooking"],
  ["reserved Inventory", "hasReservedInventory"],
  ["InventoryHold", "hasActiveHold"],
]) {
  test(`Transport retirement rejects active ${name} dependency`, async () => {
    await assert.rejects(
      retireTransportService({
        transportId: new mongoose.Types.ObjectId(),
        dependencies: retirementDependencies({ [dependency]: async () => true }),
      }),
      ({ code, statusCode }) =>
        code === "TRANSPORT_HAS_ACTIVE_DEPENDENCIES" && statusCode === 409,
    );
  });
}

test("Transport retirement soft deletes without media cleanup or cascade", async () => {
  const transport = await retireTransportService({
    transportId: new mongoose.Types.ObjectId(),
    dependencies: retirementDependencies(),
  });
  assert.equal(transport.isActive, false);
  assert.equal(transport.isDeleted, true);
});

const validTransport = {
  nameAr: "حافلة حديثة",
  nameEn: "Modern Bus",
  vehicleType: "bus",
  capacity: 40,
  isAlwaysAvailable: false,
};

test("Transport validation preserves isAlwaysAvailable true and false", () => {
  assert.equal(createTransportSchema.validate(validTransport).value.isAlwaysAvailable, false);
  assert.equal(
    updateTransportSchema.validate({ ...validTransport, isAlwaysAvailable: true }).value.isAlwaysAvailable,
    true,
  );
});

test("Transport capacity must be a positive integer", () => {
  assert.ok(createTransportSchema.validate({ ...validTransport, capacity: 1.5 }).error);
  assert.ok(createTransportSchema.validate({ ...validTransport, capacity: 0 }).error);
  assert.equal(createTransportSchema.validate({ ...validTransport, capacity: 1 }).error, undefined);
  assert.ok(Transport.schema.path("capacity").options.validate);
});

test("Transport accepts and stores manually entered localized features", () => {
  const customFeatures = [{ nameAr: "مقاعد جلدية", nameEn: "Leather seats" }];
  const result = createTransportSchema.validate({ ...validTransport, customFeatures });

  assert.equal(result.error, undefined);
  assert.deepEqual(result.value.customFeatures, customFeatures);
  assert.equal(
    updateTransportSchema.validate(validTransport).value.customFeatures,
    undefined,
  );
  assert.ok(Transport.schema.path("customFeatures"));
  assert.ok(
    createTransportSchema.validate({
      ...validTransport,
      customFeatures: [{ nameAr: "Leather seats", nameEn: "مقاعد جلدية" }],
    }).error,
  );
});

test("Transport controller persists before destructive old-media cleanup", () => {
  const source = readFileSync(
    new URL("../../controllers/transport-controller.js", import.meta.url),
    "utf8",
  );
  const save = source.indexOf("await transport.save();");
  const cleanup = source.indexOf("await deleteImagesFromDisk(imagesToDelete)");
  assert.ok(save >= 0 && cleanup > save);
  assert.equal(source.includes("findByIdAndDelete(id)"), false);
});

test("public Transport reads are active-only and use an explicit safe projection", () => {
  const source = readFileSync(
    new URL("../../controllers/transport-controller.js", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes("filter.isActive = true"));
  assert.ok(source.includes("PUBLIC_TRANSPORT_FIELDS"));
  assert.ok(source.includes('throw new AppError("TRANSPORT_NOT_FOUND", 404)'));
});

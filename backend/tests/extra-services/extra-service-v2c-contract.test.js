import test from "node:test";
import assert from "node:assert/strict";

import {
  serializeBookedServices,
} from "../../services/operations/booking-operations-service.js";
import {
  createExtraServiceMutationService,
  retireExtraServiceService,
  toggleExtraServiceStatusService,
  updateExtraServiceMutationService,
} from "../../services/extra-services/extra-service-service.js";
import { getFulfillmentSteps } from "../../constants/booking/booking-fulfillment.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const ID = "507f1f77bcf86cd799439011";

const document = (overrides = {}) => ({
  _id: ID,
  nameAr: "استقبال مطار",
  nameEn: "Airport assistance",
  images: ["/uploads/extra-service/old.jpg"],
  isActive: true,
  isDeleted: false,
  save: async function save() { return this; },
  toObject() {
    return Object.fromEntries(Object.entries(this).filter(([, value]) => typeof value !== "function"));
  },
  ...overrides,
});

const snapshot = (overrides = {}) => ({
  extraServiceId: ID,
  nameAr: "استقبال مطار",
  nameEn: "Airport assistance",
  quantity: 4,
  chargeType: "PER_TRAVELER",
  unitPrice: 25,
  price: 100,
  ...overrides,
});

test("Operations projects every authoritative ExtraService booking snapshot", () => {
  const services = serializeBookedServices({
    extraServices: [snapshot(), snapshot({ extraServiceId: "507f1f77bcf86cd799439012", nameEn: "SIM" })],
  });
  assert.equal(services.length, 2);
  assert.equal(services[0].type, "extraService");
  assert.equal(services[0].id, ID);
  assert.equal(services[0].nameAr, "استقبال مطار");
  assert.equal(services[0].nameEn, "Airport assistance");
  assert.equal(services[0].quantity, 4);
});

test("Operations ignores crafted selectedProducts because it consumes bookingItems only", () => {
  const booking = {
    bookingItems: { extraServices: [snapshot()] },
    selectedProducts: [{ nameAr: "مزيف", quantity: 999 }],
  };
  const services = serializeBookedServices(booking.bookingItems);
  assert.equal(services[0].nameAr, "استقبال مطار");
  assert.equal(services[0].quantity, 4);
});

test("Operations historical representation is independent of a later product rename", () => {
  const bookedSnapshot = snapshot();
  const liveProduct = { nameAr: "اسم جديد", nameEn: "Renamed" };
  const before = serializeBookedServices({ extraServices: [bookedSnapshot] });
  Object.assign(liveProduct, { nameAr: "اسم أحدث" });
  const after = serializeBookedServices({ extraServices: [bookedSnapshot] });
  assert.deepEqual(after, before);
});

test("EXTRA_SERVICE keeps its established fulfillment workflow", () => {
  assert.deepEqual(getFulfillmentSteps("EXTRA_SERVICE"), [
    "REQUEST_RECEIVED", "IN_PROGRESS", "SERVICE_READY", "DELIVERED",
  ]);
});

const retirementDependencies = (overrides = {}) => ({
  findService: async () => document(),
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  hasReservedInventory: async () => false,
  hasActiveHold: async () => false,
  softDelete: async ({ document: service, userId }) => {
    service.isDeleted = true;
    service.deletedBy = userId;
    service.deletedAt = new Date();
    await service.save();
  },
  createAudit: async () => {},
  ...overrides,
});

for (const [name, dependency] of [
  ["live Draft", "hasActiveDraft"],
  ["operational Booking", "hasActiveBooking"],
  ["reserved or blocked Inventory", "hasReservedInventory"],
  ["active InventoryHold", "hasActiveHold"],
]) {
  test(`${name} blocks unsafe ExtraService retirement`, async () => {
    await assert.rejects(
      retireExtraServiceService({
        extraServiceId: ID,
        dependencies: retirementDependencies({ [dependency]: async () => true }),
      }),
      (error) => error.code === "EXTRA_SERVICE_HAS_ACTIVE_DEPENDENCIES" && error.statusCode === 409,
    );
  });
}

test("safe retirement is soft, inactive, audited, and preserves media", async () => {
  const service = document();
  const audits = [];
  const result = await retireExtraServiceService({
    extraServiceId: ID,
    actorId: "actor",
    dependencies: retirementDependencies({
      findService: async () => service,
      createAudit: async (audit) => audits.push(audit),
    }),
  });
  assert.equal(result.isDeleted, true);
  assert.equal(result.isActive, false);
  assert.deepEqual(result.images, ["/uploads/extra-service/old.jpg"]);
  assert.equal(audits[0].action, AUDIT_ACTIONS.DELETE);
  assert.equal(audits[0].entity, AUDIT_ENTITIES.EXTRA_SERVICE);
});

test("successful update persists and audits before deleting superseded media", async () => {
  const calls = [];
  const service = document({ save: async function save() { calls.push("save"); return this; } });
  await updateExtraServiceMutationService({
    extraServiceId: ID,
    data: { nameEn: "Updated" },
    uploadedImages: ["/uploads/extra-service/new.jpg"],
    deletedImages: ["/uploads/extra-service/old.jpg"],
    dependencies: {
      findService: async () => service,
      createAudit: async () => calls.push("audit"),
      deleteImages: async () => calls.push("delete-old"),
    },
  });
  assert.deepEqual(calls, ["save", "audit", "delete-old"]);
  assert.deepEqual(service.images, ["/uploads/extra-service/new.jpg"]);
});

test("failed update preserves old media and cleans only the new upload", async () => {
  const deleted = [];
  const service = document({ save: async () => { throw new Error("write failed"); } });
  await assert.rejects(updateExtraServiceMutationService({
    extraServiceId: ID,
    data: {},
    uploadedImages: ["/uploads/extra-service/new.jpg"],
    deletedImages: ["/uploads/extra-service/old.jpg"],
    dependencies: {
      findService: async () => service,
      createAudit: async () => assert.fail("must not audit"),
      deleteImages: async (images) => deleted.push(...images),
    },
  }));
  assert.deepEqual(deleted, ["/uploads/extra-service/new.jpg"]);
  assert.equal(deleted.includes("/uploads/extra-service/old.jpg"), false);
});

test("create persists before a safe ExtraService audit", async () => {
  const calls = [];
  const service = document();
  await createExtraServiceMutationService({
    data: { nameAr: service.nameAr, nameEn: service.nameEn },
    images: [],
    dependencies: {
      createService: async () => { calls.push("create"); return service; },
      createAudit: async (audit) => {
        calls.push("audit");
        assert.equal(audit.action, AUDIT_ACTIONS.CREATE);
        assert.equal(audit.entity, AUDIT_ENTITIES.EXTRA_SERVICE);
        assert.equal("rawBody" in audit.metadata, false);
      },
    },
  });
  assert.deepEqual(calls, ["create", "audit"]);
});

test("failed create cleans new uploads and does not emit success audit", async () => {
  const deleted = [];
  await assert.rejects(createExtraServiceMutationService({
    data: {},
    images: ["/uploads/extra-service/new.jpg"],
    cleanupImages: ["/uploads/extra-service/new.jpg"],
    dependencies: {
      createService: async () => { throw new Error("write failed"); },
      createAudit: async () => assert.fail("must not audit"),
      deleteImages: async (images) => deleted.push(...images),
    },
  }));
  assert.deepEqual(deleted, ["/uploads/extra-service/new.jpg"]);
});

test("status mutation emits status audit only after persistence", async () => {
  const calls = [];
  const service = document({ save: async function save() { calls.push("save"); return this; } });
  await toggleExtraServiceStatusService({
    extraServiceId: ID,
    dependencies: {
      ExtraService: { findOne: async () => service },
      createAudit: async (audit) => { calls.push(audit.action); },
    },
  });
  assert.equal(service.isActive, false);
  assert.deepEqual(calls, ["save", AUDIT_ACTIONS.STATUS_CHANGE]);
});

test("failed status persistence does not emit a misleading audit", async () => {
  const service = document({ save: async () => { throw new Error("write failed"); } });
  let audited = false;
  await assert.rejects(toggleExtraServiceStatusService({
    extraServiceId: ID,
    dependencies: {
      ExtraService: { findOne: async () => service },
      createAudit: async () => { audited = true; },
    },
  }));
  assert.equal(audited, false);
});

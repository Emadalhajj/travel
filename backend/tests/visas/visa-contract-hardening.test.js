import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  PUBLIC_VISA_PROJECTION,
  getPublicVisaByIdService,
  getPublicVisasService,
  retireVisaService,
} from "../../services/visas/visa-service.js";
import {
  getPublicVisaTypesService,
  retireVisaTypeService,
} from "../../services/visas/visa-type-service.js";

const document = (overrides = {}) => ({
  _id: "visa-1",
  isActive: true,
  isDeleted: false,
  images: ["/uploads/visa/one.jpg"],
  toObject() { return { ...this }; },
  async save() { return this; },
  ...overrides,
});

test("public Visa list enforces active, non-retired records and an explicit projection", async () => {
  let capturedFilter;
  let capturedProjection;
  const query = {
    select(value) { capturedProjection = value; return this; },
    populate() { return this; },
    sort() { return this; },
    skip() { return this; },
    limit() { return this; },
    lean() { return Promise.resolve([{ _id: "visa-1" }]); },
  };
  const result = await getPublicVisasService({
    query: { isActive: "false", page: 1, limit: 10 },
    dependencies: {
      findActiveTypeIds: async () => ["type-1"],
      findVisas: (filter) => { capturedFilter = filter; return query; },
      countVisas: async () => 1,
    },
  });
  assert.equal(capturedFilter.isActive, true);
  assert.deepEqual(capturedFilter.isDeleted, { $ne: true });
  assert.equal(capturedProjection, PUBLIC_VISA_PROJECTION);
  assert.doesNotMatch(capturedProjection, /createdBy|updatedBy|deletedBy/);
  assert.equal(result.visas.length, 1);
});

test("public Visa detail treats inactive, retired, and inactive-type records as not found", async () => {
  let capturedFilter;
  await assert.rejects(
    getPublicVisaByIdService({
      visaId: "visa-1",
      dependencies: {
        findVisa: (filter) => {
          capturedFilter = filter;
          return Promise.resolve(null);
        },
      },
    }),
    (error) => error.statusCode === 404,
  );
  assert.equal(capturedFilter.isActive, true);
  assert.deepEqual(capturedFilter.isDeleted, { $ne: true });

  await assert.rejects(
    getPublicVisaByIdService({
      visaId: "visa-2",
      dependencies: { findVisa: async () => ({ _id: "visa-2", visaType: null }) },
    }),
    (error) => error.statusCode === 404,
  );
});

test("public Visa detail keeps an active Visa with an active type available", async () => {
  const visa = await getPublicVisaByIdService({
    visaId: "visa-1",
    dependencies: {
      findVisa: async () => ({
        _id: "visa-1",
        name: { en: "Visit visa" },
        visaType: { _id: "type-1", nameEn: "Visit" },
      }),
    },
  });
  assert.equal(visa._id, "visa-1");
});

test("public VisaType list exposes only active non-retired definitions", async () => {
  let capturedFilter;
  const result = await getPublicVisaTypesService({
    dependencies: {
      findVisaTypes: (filter) => {
        capturedFilter = filter;
        return Promise.resolve([{ _id: "type-1", nameEn: "Visit" }]);
      },
    },
  });
  assert.equal(capturedFilter.isActive, true);
  assert.deepEqual(capturedFilter.isDeleted, { $ne: true });
  assert.equal(result.length, 1);
});

test("Visa retirement rejects every active operational dependency", async () => {
  for (const dependency of [
    "hasActiveDraft",
    "hasActiveBooking",
    "hasReservedInventory",
    "hasActiveHold",
  ]) {
    const visa = document();
    await assert.rejects(
      retireVisaService({
        visaId: visa._id,
        actorId: "admin-1",
        dependencies: {
          findVisa: async () => visa,
          hasActiveDraft: async () => false,
          hasActiveBooking: async () => false,
          hasReservedInventory: async () => false,
          hasActiveHold: async () => false,
          [dependency]: async () => true,
          softDelete: async () => assert.fail("must not retire with an active dependency"),
          createAudit: async () => {},
        },
      }),
      (error) => error.statusCode === 409,
    );
  }
});

test("Visa retirement is soft, preserves media, and records the retirement audit", async () => {
  const visa = document();
  let audit;
  const result = await retireVisaService({
    visaId: visa._id,
    actorId: "admin-1",
    dependencies: {
      findVisa: async () => visa,
      hasActiveDraft: async () => false,
      hasActiveBooking: async () => false,
      hasReservedInventory: async () => false,
      hasActiveHold: async () => false,
      softDelete: async ({ document: target, userId }) => {
        target.isDeleted = true;
        target.deletedBy = userId;
        target.deletedAt = new Date();
      },
      createAudit: async (entry) => { audit = entry; },
    },
  });
  assert.equal(result.isActive, false);
  assert.equal(result.isDeleted, true);
  assert.deepEqual(result.images, ["/uploads/visa/one.jpg"]);
  assert.equal(audit.metadata.softDelete, true);
});

test("VisaType retirement rejects active Visa dependencies and never cascades", async () => {
  const visaType = document({ _id: "type-1" });
  let softDeleteCalled = false;
  await assert.rejects(
    retireVisaTypeService({
      visaTypeId: visaType._id,
      dependencies: {
        findVisaType: async () => visaType,
        hasActiveVisa: async () => true,
        softDelete: async () => { softDeleteCalled = true; },
        createAudit: async () => {},
      },
    }),
    (error) => error.statusCode === 409,
  );
  assert.equal(softDeleteCalled, false);
});

test("unused VisaType retirement is soft and audited without cascading", async () => {
  const visaType = document({ _id: "type-1" });
  let audit;
  await retireVisaTypeService({
    visaTypeId: visaType._id,
    actorId: "admin-1",
    dependencies: {
      findVisaType: async () => visaType,
      hasActiveVisa: async () => false,
      softDelete: async ({ document: target }) => {
        target.isDeleted = true;
        target.deletedAt = new Date();
      },
      createAudit: async (entry) => { audit = entry; },
    },
  });
  assert.equal(visaType.isActive, false);
  assert.equal(visaType.isDeleted, true);
  assert.equal(audit.metadata.softDelete, true);
});

test("Visa routes keep public reads separate from protected admin reads", async () => {
  const visaRoutes = await readFile(
    new URL("../../routes/visa/visa-routes.js", import.meta.url),
    "utf8",
  );
  const visaTypeRoutes = await readFile(
    new URL("../../routes/visa/visaType-routes.js", import.meta.url),
    "utf8",
  );
  const adminApi = await readFile(
    new URL("../../../frontend/src/services/api/admin/visas.js", import.meta.url),
    "utf8",
  );
  assert.match(visaRoutes, /"\/admin"[\s\S]*protect[\s\S]*getAdminVisas/);
  assert.match(visaRoutes, /"\/admin\/:id"[\s\S]*protect[\s\S]*getAdminVisaById/);
  assert.match(visaTypeRoutes, /"\/admin\/visa-types"[\s\S]*protect[\s\S]*getAdminVisaTypes/);
  assert.match(adminApi, /api\.get\("\/visa\/admin"/);
  assert.match(adminApi, /api\.get\("\/admin\/visa-types"/);
});

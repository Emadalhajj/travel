import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  EXTRA_SERVICE_MUTABLE_FIELDS,
  PUBLIC_EXTRA_SERVICE_FIELDS,
  assertExtraServiceId,
  getAdminExtraServicesService,
  getPublicExtraServiceByIdService,
  getPublicExtraServicesService,
  pickExtraServiceMutationFields,
  toggleExtraServiceStatusService,
} from "../../services/extra-services/extra-service-service.js";
import {
  createExtraServiceSchema,
  updateExtraServiceSchema,
} from "../../services/validators/extraService-validation.js";

const VALID_ID = "507f1f77bcf86cd799439011";
const ACTOR_ID = "507f191e810c19729de860ea";

const createQuery = (value) => ({
  sort() { return this; },
  skip() { return this; },
  limit() { return this; },
  select(fields) { this.selected = fields; return this; },
  populate() { return this; },
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});

const createListModel = ({ items = [], total = items.length } = {}) => {
  const calls = {};
  return {
    calls,
    find(filter) {
      calls.findFilter = filter;
      calls.query = createQuery(items);
      return calls.query;
    },
    countDocuments(filter) {
      calls.countFilter = filter;
      return Promise.resolve(total);
    },
  };
};

test("public list enforces active and non-retired predicates", async () => {
  const Model = createListModel({ items: [{ _id: VALID_ID, isActive: true }] });
  const result = await getPublicExtraServicesService({ dependencies: { ExtraService: Model } });
  assert.equal(result.data.length, 1);
  assert.equal(Model.calls.findFilter.isActive, true);
  assert.deepEqual(Model.calls.findFilter.isDeleted, { $ne: true });
});

test("public query cannot force inactive records", async () => {
  const Model = createListModel();
  await getPublicExtraServicesService({
    query: { isActive: "false", includeDeleted: "true" },
    dependencies: { ExtraService: Model },
  });
  assert.equal(Model.calls.findFilter.isActive, true);
  assert.deepEqual(Model.calls.findFilter.isDeleted, { $ne: true });
});

test("public list uses an explicit safe projection", async () => {
  const Model = createListModel();
  await getPublicExtraServicesService({ dependencies: { ExtraService: Model } });
  assert.equal(Model.calls.query.selected, PUBLIC_EXTRA_SERVICE_FIELDS);
  for (const field of ["createdBy", "updatedBy", "deletedBy", "deletedAt", "isDeleted"]) {
    assert.equal(PUBLIC_EXTRA_SERVICE_FIELDS.includes(field), false);
  }
});

test("public detail requires active non-retired record and safe projection", async () => {
  const calls = {};
  const Model = {
    findOne(filter) {
      calls.filter = filter;
      calls.query = createQuery({ _id: VALID_ID, isActive: true });
      return calls.query;
    },
  };
  await getPublicExtraServiceByIdService({
    extraServiceId: VALID_ID,
    dependencies: { ExtraService: Model },
  });
  assert.equal(calls.filter.isActive, true);
  assert.deepEqual(calls.filter.isDeleted, { $ne: true });
  assert.equal(calls.query.selected, PUBLIC_EXTRA_SERVICE_FIELDS);
});

for (const state of ["inactive", "retired"]) {
  test(`public detail rejects ${state} service`, async () => {
    const Model = { findOne: () => createQuery(null) };
    await assert.rejects(
      getPublicExtraServiceByIdService({
        extraServiceId: VALID_ID,
        dependencies: { ExtraService: Model },
      }),
      (error) => error.statusCode === 404 && error.message === "SERVICE_NOT_FOUND",
    );
  });
}

test("admin list can explicitly retrieve inactive services", async () => {
  const Model = createListModel({ items: [{ _id: VALID_ID, isActive: false }] });
  const result = await getAdminExtraServicesService({
    query: { isActive: "false" },
    dependencies: { ExtraService: Model },
  });
  assert.equal(result.data[0].isActive, false);
  assert.equal(Model.calls.findFilter.isActive, false);
});

test("admin list alone may explicitly include retired records", async () => {
  const Model = createListModel();
  await getAdminExtraServicesService({
    query: { includeDeleted: "true" },
    dependencies: { ExtraService: Model },
  });
  assert.equal(Object.hasOwn(Model.calls.findFilter, "isDeleted"), false);
});

test("routes place protected admin reads before public id route", () => {
  const source = fs.readFileSync(
    new URL("../../routes/extra-services/extra-service-route.js", import.meta.url),
    "utf8",
  );
  assert.ok(source.indexOf('"/admin"') < source.indexOf('"/:id"'));
  assert.match(source, /"\/admin"[\s\S]*?protect[\s\S]*?authorize\("admin", "superAdmin"\)/);
  assert.match(source, /"\/admin\/:id"[\s\S]*?protect[\s\S]*?authorize\("admin", "superAdmin"\)/);
});

const toggleWith = async (isActive) => {
  const document = {
    isActive,
    updatedBy: null,
    saved: false,
    async save() { this.saved = true; },
  };
  const Model = { findOne: async () => document };
  const result = await toggleExtraServiceStatusService({
    extraServiceId: VALID_ID,
    actorId: ACTOR_ID,
    dependencies: { ExtraService: Model, createAudit: async () => {} },
  });
  return result;
};

test("status mutation deactivates an active service", async () => {
  const result = await toggleWith(true);
  assert.equal(result.isActive, false);
  assert.equal(result.saved, true);
});

test("status mutation activates an inactive service", async () => {
  const result = await toggleWith(false);
  assert.equal(result.isActive, true);
  assert.equal(result.saved, true);
});

test("status mutation assigns updatedBy from authenticated actor", async () => {
  const result = await toggleWith(true);
  assert.equal(result.updatedBy, ACTOR_ID);
});

test("status mutation returns controlled not-found error", async () => {
  const Model = { findOne: async () => null };
  await assert.rejects(
    toggleExtraServiceStatusService({
      extraServiceId: VALID_ID,
      actorId: ACTOR_ID,
      dependencies: { ExtraService: Model },
    }),
    (error) => error.statusCode === 404 && error.message === "SERVICE_NOT_FOUND",
  );
});

test("malformed id returns controlled validation error", async () => {
  await assert.rejects(
    toggleExtraServiceStatusService({ extraServiceId: "bad-id" }),
    (error) => error.statusCode === 400 && error.message === "INVALID_LOOKUP_ID",
  );
});

test("shared ExtraService id guard protects mutation routes", () => {
  assert.throws(
    () => assertExtraServiceId("bad-id"),
    (error) => error.statusCode === 400 && error.message === "INVALID_LOOKUP_ID",
  );
  assert.doesNotThrow(() => assertExtraServiceId(VALID_ID));
});

test("retired service cannot be reactivated", async () => {
  let receivedFilter;
  const Model = {
    findOne: async (filter) => {
      receivedFilter = filter;
      return null;
    },
  };
  await assert.rejects(toggleExtraServiceStatusService({
    extraServiceId: VALID_ID,
    actorId: ACTOR_ID,
    dependencies: { ExtraService: Model },
  }), (error) => error.statusCode === 404);
  assert.deepEqual(receivedFilter.isDeleted, { $ne: true });
});

test("mutation whitelist excludes lifecycle ownership metadata", () => {
  const payload = pickExtraServiceMutationFields({
    nameAr: "خدمة اختبار",
    createdBy: "attacker",
    updatedBy: "attacker",
    deletedBy: "attacker",
    deletedAt: new Date(),
    isDeleted: true,
  });
  assert.deepEqual(payload, { nameAr: "خدمة اختبار" });
  for (const field of ["createdBy", "updatedBy", "deletedBy", "deletedAt", "isDeleted"]) {
    assert.equal(EXTRA_SERVICE_MUTABLE_FIELDS.includes(field), false);
  }
});

const validPayload = {
  nameAr: "خدمة اختبار",
  nameEn: "Test service",
  pricing: { basePrice: 10, currency: "SAR" },
};

for (const [label, schema] of [
  ["create", createExtraServiceSchema({ isArabic: false })],
  ["update", updateExtraServiceSchema({ isArabic: false })],
]) {
  test(`${label} validation strips server-owned lifecycle fields`, () => {
    const { error, value } = schema.validate({
      ...validPayload,
      createdBy: "attacker",
      updatedBy: "attacker",
      deletedBy: "attacker",
      deletedAt: new Date(),
      isDeleted: true,
    });
    assert.equal(error, undefined);
    for (const field of ["createdBy", "updatedBy", "deletedBy", "deletedAt", "isDeleted"]) {
      assert.equal(Object.hasOwn(value, field), false);
    }
  });
}

test("no uniqueness rule is present in the approved ExtraService model", () => {
  const source = fs.readFileSync(
    new URL("../../models/extra-services/extra-service-model.js", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /unique\s*:\s*true/);
});

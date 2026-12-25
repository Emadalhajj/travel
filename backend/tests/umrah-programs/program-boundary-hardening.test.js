import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import {
  PUBLIC_PROGRAM_DETAIL_PROJECTION,
  changeUmrahProgramStatus,
  getPublicUmrahProgramById,
  updateUmrahProgram,
} from "../../services/umrah-programs/umrah-program-service.js";
import {
  createUmrahProgramValidation,
  previewUmrahProgramPricingValidation,
  updateUmrahProgramStatusValidation,
  updateUmrahProgramValidation,
} from "../../services/validators/umrah-programs/umrah-program-validation.js";

const PROGRAM_ID = "507f1f77bcf86cd799439011";
const ACTOR_ID = "507f1f77bcf86cd799439012";
const FORGED_ID = "507f1f77bcf86cd799439013";

const clone = (value) => structuredClone(value);

const programDocument = (overrides = {}) => ({
  _id: PROGRAM_ID,
  nameAr: "برنامج موثوق",
  nameEn: "Trusted Program",
  status: "draft",
  isActive: false,
  isDeleted: false,
  createdBy: ACTOR_ID,
  updatedBy: null,
  deletedBy: null,
  deletedAt: null,
  capacity: { totalSeats: 20, bookedSeats: 4, availableSeats: 16 },
  ...clone(overrides),
  async save() {
    this.capacity.availableSeats = this.capacity.totalSeats - this.capacity.bookedSeats;
    return this;
  },
  toObject() {
    const { save, toObject, ...plain } = this;
    return clone(plain);
  },
});

const withAuditStub = async (run) => {
  const original = AuditLog.create;
  AuditLog.create = async () => ({});
  try {
    return await run();
  } finally {
    AuditLog.create = original;
  }
};

test("public detail uses the sellable predicate and an explicit nested-safe projection", async () => {
  const original = UmrahProgram.findOne;
  let receivedFilter;
  let receivedProjection;
  const publicProgram = {
    _id: PROGRAM_ID,
    nameAr: "برنامج عام",
    items: [{ nameAr: "فندق", productSnapshot: { internalCost: 1 } }],
  };

  UmrahProgram.findOne = (filter) => {
    receivedFilter = filter;
    return {
      select(projection) {
        receivedProjection = projection;
        return { lean: async () => publicProgram };
      },
    };
  };

  try {
    const result = await getPublicUmrahProgramById(PROGRAM_ID);
    assert.equal(result, publicProgram);
    assert.deepEqual(receivedFilter, {
      _id: PROGRAM_ID,
      isDeleted: false,
      isActive: true,
      status: "active",
    });
    assert.equal(receivedProjection, PUBLIC_PROGRAM_DETAIL_PROJECTION);
  } finally {
    UmrahProgram.findOne = original;
  }

  for (const field of ["createdBy", "updatedBy", "deletedBy", "deletedAt"]) {
    assert.equal(Object.hasOwn(PUBLIC_PROGRAM_DETAIL_PROJECTION, field), false);
  }
  assert.equal(Object.hasOwn(PUBLIC_PROGRAM_DETAIL_PROJECTION, "items.productSnapshot"), false);
  for (const field of [
    "items.productSnapshot.pricing.finalPrice",
    "items.productSnapshot.pricing.currency",
    "items.productSnapshot.nameAr",
  ]) {
    assert.equal(PUBLIC_PROGRAM_DETAIL_PROJECTION[field], 1);
  }
  assert.equal(
    Object.hasOwn(PUBLIC_PROGRAM_DETAIL_PROJECTION, "items.productSnapshot.credentials"),
    false,
  );
  for (const field of [
    "items.nameAr", "items.nameEn", "items.descriptionAr", "items.descriptionEn",
    "items.category", "items.priceAtTime", "items.currency",
  ]) {
    assert.equal(PUBLIC_PROGRAM_DETAIL_PROJECTION[field], 1);
  }
});

test("public detail rejects malformed IDs before querying MongoDB", async () => {
  await assert.rejects(
    getPublicUmrahProgramById("not-an-object-id"),
    (error) => error.code === "INVALID_PROGRAM_ID" && error.statusCode === 400,
  );
});

test("generic update preserves server-owned metadata and runtime capacity", async () => {
  const original = UmrahProgram.findOne;
  const program = programDocument();
  UmrahProgram.findOne = async () => program;

  try {
    await withAuditStub(() => updateUmrahProgram({
      programId: PROGRAM_ID,
      userId: ACTOR_ID,
      data: {
        nameEn: "Updated name",
        status: "active",
        isActive: true,
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: FORGED_ID,
        createdBy: FORGED_ID,
        updatedBy: FORGED_ID,
        capacity: { totalSeats: 25, bookedSeats: 0, availableSeats: 25 },
      },
    }));
  } finally {
    UmrahProgram.findOne = original;
  }

  assert.equal(program.nameEn, "Updated name");
  assert.equal(program.status, "draft");
  assert.equal(program.isActive, false);
  assert.equal(program.isDeleted, false);
  assert.equal(program.deletedAt, null);
  assert.equal(program.deletedBy, null);
  assert.equal(program.createdBy, ACTOR_ID);
  assert.equal(program.updatedBy, ACTOR_ID);
  assert.deepEqual(program.capacity, {
    totalSeats: 25,
    bookedSeats: 4,
    availableSeats: 21,
  });
});

test("generic update rejects total capacity below booked seats", async () => {
  const original = UmrahProgram.findOne;
  UmrahProgram.findOne = async () => programDocument();
  try {
    await assert.rejects(
      updateUmrahProgram({
        programId: PROGRAM_ID,
        userId: ACTOR_ID,
        data: { capacity: { totalSeats: 3 } },
      }),
      (error) => error.code === "PROGRAM_CAPACITY_BELOW_BOOKED" && error.statusCode === 409,
    );
  } finally {
    UmrahProgram.findOne = original;
  }
});

test("dedicated lifecycle mutation owns status and isActive together", async () => {
  const original = UmrahProgram.findOne;
  const program = programDocument();
  UmrahProgram.findOne = async () => program;
  try {
    await withAuditStub(() => changeUmrahProgramStatus({
      programId: PROGRAM_ID,
      status: "active",
      userId: ACTOR_ID,
      dependencies: { validateComposition: async () => true },
    }));
    assert.equal(program.status, "active");
    assert.equal(program.isActive, true);

    await withAuditStub(() => changeUmrahProgramStatus({
      programId: PROGRAM_ID,
      status: "inactive",
      userId: ACTOR_ID,
    }));
    assert.equal(program.status, "inactive");
    assert.equal(program.isActive, false);
  } finally {
    UmrahProgram.findOne = original;
  }
});

test("dedicated lifecycle mutation rejects system-owned and terminal transitions", async () => {
  assert.ok(updateUmrahProgramStatusValidation.validate({ status: "active" }).value);
  assert.ok(updateUmrahProgramStatusValidation.validate({ status: "inactive" }).value);
  assert.ok(updateUmrahProgramStatusValidation.validate({ status: "sold_out" }).error);
  assert.ok(updateUmrahProgramStatusValidation.validate({ status: "expired" }).error);

  const original = UmrahProgram.findOne;
  UmrahProgram.findOne = async () => programDocument({ status: "expired" });
  try {
    await assert.rejects(
      changeUmrahProgramStatus({
        programId: PROGRAM_ID,
        status: "active",
        userId: ACTOR_ID,
      }),
      (error) => error.code === "INVALID_UMRAH_PROGRAM_STATUS_TRANSITION",
    );
  } finally {
    UmrahProgram.findOne = original;
  }
});

test("Joi mutation schemas reject protected fields and runtime capacity counters", () => {
  const valid = {
    nameAr: "برنامج عمرة",
    nameEn: "Umrah Program",
    startDate: "2027-01-01",
    endDate: "2027-01-10",
    durationDays: 9,
    pricing: { basePrice: 100, totalPrice: 100 },
    capacity: { totalSeats: 10 },
  };
  assert.equal(createUmrahProgramValidation.validate(valid).error, undefined);
  assert.equal(createUmrahProgramValidation.validate({
    ...valid,
    pricing: { mode: "MARKUP", markup: { type: "PERCENTAGE", value: 10 }, basePrice: 0, totalPrice: 0 },
  }).error, undefined);
  assert.ok(createUmrahProgramValidation.validate({
    ...valid,
    pricing: { mode: "MARKUP", basePrice: 0, totalPrice: 0 },
  }).error);

  assert.equal(previewUmrahProgramPricingValidation.validate({
    startDate: "2027-01-01",
    endDate: "2027-01-10",
    capacity: { totalSeats: 2 },
    pricing: { mode: "AUTO", currency: "SAR" },
    items: [{ productId: PROGRAM_ID, category: "visas" }],
  }).error, undefined);

  for (const payload of [
    { status: "active" },
    { isActive: true },
    { createdBy: FORGED_ID },
    { isDeleted: true },
    { capacity: { totalSeats: 10, bookedSeats: 5 } },
    { capacity: { totalSeats: 10, availableSeats: 10 } },
  ]) {
    assert.ok(updateUmrahProgramValidation.validate(payload).error, JSON.stringify(payload));
  }
});

test("routes enforce existing validation and expose no direct seat accounting endpoints", async () => {
  const source = await readFile(
    new URL("../../routes/umrah-programs/umrah-program-route.js", import.meta.url),
    "utf8",
  );

  assert.match(source, /validate\(createUmrahProgramValidation\)/);
  assert.match(source, /validate\(updateUmrahProgramValidation\)/);
  assert.match(source, /validate\(updateUmrahProgramStatusValidation\)/);
  assert.doesNotMatch(source, /reserve-seats/);
  assert.doesNotMatch(source, /release-seats/);
});

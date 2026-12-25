import assert from "node:assert/strict";
import test from "node:test";

import {
  createUmrahProgram,
  sanitizeUmrahProgramAudit,
  softDeleteUmrahProgram,
  updateUmrahProgram,
} from "../../services/umrah-programs/umrah-program-service.js";

const PROGRAM_ID = "507f1f77bcf86cd799439001";

const makeProgram = (overrides = {}) => {
  const program = {
    _id: PROGRAM_ID,
    nameAr: "برنامج",
    nameEn: "Program",
    status: "active",
    isActive: true,
    isDeleted: false,
    images: [{ url: "/uploads/umrah-programs/old.jpg", publicId: "private" }],
    pricing: { totalPrice: 1000, currency: "SAR", internalCost: 500 },
    capacity: { totalSeats: 20, bookedSeats: 0, availableSeats: 20 },
    items: [{
      productId: "507f1f77bcf86cd799439002",
      category: "visas",
      quantity: 1,
      nameAr: "تأشيرة",
      productSnapshot: { token: "secret", nested: { raw: true } },
    }],
    toObject() { return structuredClone({ ...this, toObject: undefined, save: undefined }); },
    async save() { return this; },
    ...overrides,
  };
  return program;
};

const retirementDependencies = (program, overrides = {}) => ({
  findProgram: async () => program,
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  hasActiveHold: async () => false,
  softDelete: async ({ document, userId }) => {
    document.isDeleted = true;
    document.deletedBy = userId;
    await document.save();
    return document;
  },
  createAudit: async () => undefined,
  ...overrides,
});

test("retirement blocks each active Draft, Booking, Hold, and reserved-seat dependency", async () => {
  for (const dependency of ["hasActiveDraft", "hasActiveBooking", "hasActiveHold"]) {
    const program = makeProgram();
    await assert.rejects(
      softDeleteUmrahProgram({
        programId: PROGRAM_ID,
        dependencies: retirementDependencies(program, { [dependency]: async () => true }),
      }),
      (error) => error.code === "UMRAH_PROGRAM_HAS_ACTIVE_DEPENDENCIES",
    );
    assert.equal(program.isDeleted, false);
  }

  const reserved = makeProgram({ capacity: { totalSeats: 20, bookedSeats: 1, availableSeats: 19 } });
  await assert.rejects(
    softDeleteUmrahProgram({
      programId: PROGRAM_ID,
      dependencies: retirementDependencies(reserved),
    }),
    (error) => error.code === "UMRAH_PROGRAM_HAS_ACTIVE_DEPENDENCIES",
  );
});

test("safe retirement is soft, non-sellable, audited, and preserves media and snapshots", async () => {
  const program = makeProgram();
  const imagesBefore = structuredClone(program.images);
  const itemsBefore = structuredClone(program.items);
  let audit;

  const result = await softDeleteUmrahProgram({
    programId: PROGRAM_ID,
    userId: "actor-1",
    dependencies: retirementDependencies(program, {
      createAudit: async (entry) => { audit = entry; },
    }),
  });

  assert.equal(result.isDeleted, true);
  assert.equal(result.isActive, false);
  assert.equal(result.status, "inactive");
  assert.deepEqual(result.images, imagesBefore);
  assert.deepEqual(result.items, itemsBefore);
  assert.equal(audit.after.isDeleted, true);
  assert.equal(Object.hasOwn(audit.after.items[0], "productSnapshot"), false);
});

test("update persists then audits before deleting only superseded media", async () => {
  const order = [];
  const program = makeProgram({
    async save() { order.push("save"); return this; },
  });

  await updateUmrahProgram({
    programId: PROGRAM_ID,
    data: { images: [{ url: "/uploads/umrah-programs/new.jpg" }] },
    uploadedImages: ["/uploads/umrah-programs/new.jpg"],
    deletedImages: ["/uploads/umrah-programs/old.jpg", "/uploads/unrelated.jpg"],
    dependencies: {
      findProgram: async () => program,
      createAudit: async () => order.push("audit"),
      deleteImages: async (images) => order.push(["delete", ...images]),
    },
  });

  assert.deepEqual(order, ["save", "audit", ["delete", "/uploads/umrah-programs/old.jpg"]]);
});

test("failed update preserves old media and cleans only the new upload", async () => {
  const deleted = [];
  const program = makeProgram({
    async save() { throw new Error("db failed"); },
  });

  await assert.rejects(updateUmrahProgram({
    programId: PROGRAM_ID,
    data: { images: [{ url: "/uploads/umrah-programs/new.jpg" }] },
    uploadedImages: ["/uploads/umrah-programs/new.jpg"],
    deletedImages: ["/uploads/umrah-programs/old.jpg"],
    dependencies: {
      findProgram: async () => program,
      createAudit: async () => assert.fail("audit must not run"),
      deleteImages: async (images) => deleted.push(...images),
    },
  }), /db failed/);

  assert.deepEqual(deleted, ["/uploads/umrah-programs/new.jpg"]);
});

test("failed create cleans uploaded media and emits no successful audit", async () => {
  const deleted = [];
  await assert.rejects(createUmrahProgram({
    data: {
      capacity: { totalSeats: 10 },
      pricing: { mode: "FIXED", basePrice: 0, totalPrice: 0 },
    },
    uploadedImages: ["/uploads/umrah-programs/new.jpg"],
    dependencies: {
      createProgram: async () => { throw new Error("create failed"); },
      createAudit: async () => assert.fail("audit must not run"),
      deleteImages: async (images) => deleted.push(...images),
    },
  }), /create failed/);
  assert.deepEqual(deleted, ["/uploads/umrah-programs/new.jpg"]);
});

test("audit projection is bounded and excludes raw snapshots, uploads, and request data", () => {
  const projection = sanitizeUmrahProgramAudit({
    ...makeProgram(),
    req: { body: { password: "secret" } },
    files: [{ buffer: Buffer.from("secret") }],
    accessToken: "secret",
  });
  const serialized = JSON.stringify(projection);

  assert.equal(serialized.includes("productSnapshot"), false);
  assert.equal(serialized.includes("accessToken"), false);
  assert.equal(serialized.includes("password"), false);
  assert.equal(serialized.includes("buffer"), false);
  assert.deepEqual(Object.keys(projection.items[0]).sort(), [
    "category", "nameAr", "nameEn", "productId", "quantity",
  ]);
});

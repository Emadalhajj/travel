import assert from "node:assert/strict";
import test from "node:test";

import { serializeBookedServices } from "../../services/operations/booking-operations-service.js";
import { persistVisaUpdateWithMediaSafety } from "../../services/visas/visa-service.js";
import {
  createVisaTypeService,
  updateVisaTypeService,
} from "../../services/visas/visa-type-service.js";

test("Operations projects Visa identity and localized names from Booking snapshot", () => {
  const bookingSnapshot = {
    visaId: "visa-1",
    visaNameAr: "تأشيرة عمرة",
    visaNameEn: "Umrah Visa",
    quantity: 2,
  };
  const [service] = serializeBookedServices({ visa: bookingSnapshot });
  assert.equal(service.type, "visa");
  assert.equal(service.id, "visa-1");
  assert.equal(service.nameAr, "تأشيرة عمرة");
  assert.equal(service.nameEn, "Umrah Visa");
  bookingSnapshot.visaNameEn = "Mutated live name";
  assert.equal(service.nameEn, "Umrah Visa");
});

test("Visa media update persists and audits before deleting old media", async () => {
  const calls = [];
  await persistVisaUpdateWithMediaSafety({
    persist: async () => { calls.push("persist"); return { _id: "visa-1" }; },
    audit: async () => { calls.push("audit"); },
    deleteImages: async (images) => { calls.push(`delete:${images.join(",")}`); },
    oldImages: ["old.jpg"],
    newImages: ["new.jpg"],
  });
  assert.deepEqual(calls, ["persist", "audit", "delete:old.jpg"]);
});

test("failed Visa persistence preserves old media and cleans new uploads", async () => {
  const deleted = [];
  await assert.rejects(
    persistVisaUpdateWithMediaSafety({
      persist: async () => { throw new Error("db failed"); },
      audit: async () => assert.fail("failed mutation must not be audited"),
      deleteImages: async (images) => deleted.push(...images),
      oldImages: ["old.jpg"],
      newImages: ["new.jpg"],
    }),
    /db failed/,
  );
  assert.deepEqual(deleted, ["new.jpg"]);
});

test("VisaType create audit happens only after successful persistence", async () => {
  const calls = [];
  await createVisaTypeService({
    data: { nameEn: "Visit", nameAr: "زيارة" },
    dependencies: {
      findDuplicate: async () => null,
      createVisaType: async () => {
        calls.push("persist");
        return { _id: "type-1", toObject: () => ({ _id: "type-1" }) };
      },
      createAudit: async ({ action }) => calls.push(`audit:${action}`),
    },
  });
  assert.deepEqual(calls, ["persist", "audit:create"]);
});

test("VisaType update records update and status audits after save", async () => {
  const calls = [];
  const visaType = {
    _id: "type-1",
    nameEn: "Visit",
    nameAr: "زيارة",
    isActive: true,
    toObject() { return { _id: this._id, nameEn: this.nameEn, nameAr: this.nameAr, isActive: this.isActive }; },
    async save() { calls.push("save"); return this; },
  };
  await updateVisaTypeService({
    visaTypeId: "type-1",
    data: { nameEn: "Updated", isActive: false },
    dependencies: {
      findVisaType: async () => visaType,
      findDuplicate: async () => null,
      createAudit: async ({ action }) => calls.push(`audit:${action}`),
    },
  });
  assert.deepEqual(calls, ["save", "audit:update", "audit:status_change"]);
});

test("failed VisaType mutation emits no successful audit", async () => {
  let auditCalls = 0;
  await assert.rejects(
    createVisaTypeService({
      data: { nameEn: "Visit", nameAr: "زيارة" },
      dependencies: {
        findDuplicate: async () => null,
        createVisaType: async () => { throw new Error("save failed"); },
        createAudit: async () => { auditCalls += 1; },
      },
    }),
    /save failed/,
  );
  assert.equal(auditCalls, 0);
});

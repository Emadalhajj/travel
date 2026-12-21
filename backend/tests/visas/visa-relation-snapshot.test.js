import assert from "node:assert/strict";
import test from "node:test";

import { assertVisaTypeRelation } from "../../services/visas/visa-service.js";
import {
  createVisaTypeService,
  updateVisaTypeService,
} from "../../services/visas/visa-type-service.js";
import { resolveAuthoritativeBookingVisaSnapshot } from "../../services/draft-bookings/draft-booking-service.js";
import { buildBookingItemsFromDraft } from "../../services/draft-bookings/draft-booking-service.js";
import { buildInventoryRequirementsFromDraft } from "../../services/draft-bookings/draft-inventory-builder.js";
import {
  createVisaSchema,
  resolveVisaCountry,
  updateVisaSchema,
} from "../../services/validators/newVisa-Validation.js";
import Visa from "../../models/visa-model.js";

test("Visa relation accepts an existing active VisaType", async () => {
  const result = await assertVisaTypeRelation({
    visaTypeId: "type-1",
    dependencies: { findVisaType: async () => ({ _id: "type-1", isActive: true }) },
  });
  assert.equal(result._id, "type-1");
});

test("Visa relation rejects malformed, missing, retired, and inactive VisaTypes", async () => {
  assert.ok(createVisaSchema.validate({
    name: { ar: "تأشيرة", en: "Visa name" },
    description: { ar: "وصف التأشيرة", en: "Visa description" },
    visaType: "bad-id",
    price: 100,
    duration: "30 days",
    validity: "90 days",
    countryCode: "SA",
  }).error?.details.some(({ path }) => path[0] === "visaType"));
  assert.ok(updateVisaSchema.validate({ visaType: "bad-id" }).error);
  await assert.rejects(
    assertVisaTypeRelation({ visaTypeId: "bad-id" }),
    (error) => error.statusCode === 400,
  );
  for (const missing of [null, undefined]) {
    await assert.rejects(
      assertVisaTypeRelation({
        visaTypeId: "type-1",
        dependencies: { findVisaType: async () => missing },
      }),
      (error) => error.statusCode === 409,
    );
  }
});

test("Visa issuer-fee estimate is optional, non-negative, and never becomes a booking price", () => {
  const base = {
    name: { ar: "تأشيرة", en: "Visa name" }, description: { ar: "وصف التأشيرة", en: "Visa description" },
    visaType: "507f1f77bcf86cd799439011", price: 100, duration: "30 days", validity: "90 days",
    countryCode: "SA",
  };
  assert.equal(createVisaSchema.validate({ ...base, estimatedExternalFees: 0 }).error, undefined);
  assert.ok(createVisaSchema.validate({ ...base, estimatedExternalFees: -1 }).error);
  assert.equal(updateVisaSchema.validate({ estimatedExternalFees: 12.5 }).error, undefined);
});

test("Visa country is derived from a validated ISO code, not client-provided names", () => {
  const base = {
    name: { ar: "تأشيرة", en: "Visa name" },
    description: { ar: "وصف التأشيرة", en: "Visa description" },
    visaType: "507f1f77bcf86cd799439011",
    price: 100,
    duration: "30 days",
    validity: "90 days",
  };
  const result = createVisaSchema.validate({
    ...base,
    countryCode: "ae",
    country: { ar: "اسم مزيف", en: "Fake country" },
  });

  assert.equal(result.error, undefined);
  assert.equal(result.value.countryCode, "AE");
  assert.equal(result.value.country, undefined);
  assert.deepEqual(resolveVisaCountry("AE"), {
    code: "AE",
    ar: "الإمارات العربية المتحدة",
    en: "United Arab Emirates",
  });
  assert.ok(createVisaSchema.validate({ ...base, countryCode: "XX" }).error);
  assert.ok(updateVisaSchema.validate({ countryCode: "X" }).error);
  const updateResult = updateVisaSchema.validate({
    countryCode: "SA",
    country: { ar: "اسم غير موثوق", en: "Untrusted name" },
  });
  assert.equal(updateResult.error, undefined);
  assert.equal(updateResult.value.countryCode, "SA");
  assert.equal(updateResult.value.country, undefined);
  assert.equal(Visa.schema.path("countryCode").options.default, "SA");
});

test("trusted Visa pricing quantity drives both booking items and inventory requirements", () => {
  const draft = {
    travelers: [{}, {}, {}],
    program: { startDate: "2030-01-01", endDate: "2030-01-03" },
    data: {
      selectedProducts: [{
        type: "visa",
        productId: "visa-1",
        chargeType: "PER_UNIT",
        quantity: 1,
      }],
    },
    pricing: {
      lines: [{
        sourceType: "VISA",
        sourceId: "visa-1",
        chargeType: "PER_TRAVELER",
        quantity: 3,
        unitPrice: 100,
        subtotal: 300,
      }],
    },
  };
  const items = buildBookingItemsFromDraft(draft);
  const requirements = buildInventoryRequirementsFromDraft({ draft });
  const visaReservation = requirements.inventoryReservations.find(
    (item) => item.inventoryType === "visa",
  );
  assert.equal(items.visa.chargeType, "PER_TRAVELER");
  assert.equal(items.visa.quantity, 3);
  assert.equal(items.visa.unitPrice, 100);
  assert.equal(items.visa.price, 300);
  assert.equal(visaReservation.quantity, 3);
});

test("inactive Visa may retain an inactive non-retired classification", async () => {
  let filter;
  await assertVisaTypeRelation({
    visaTypeId: "type-1",
    requireActive: false,
    dependencies: {
      findVisaType: async (value) => { filter = value; return { _id: "type-1" }; },
    },
  });
  assert.equal(Object.hasOwn(filter, "isActive"), false);
  assert.deepEqual(filter.isDeleted, { $ne: true });
});

test("VisaType create and update enforce the same duplicate-name contract", async () => {
  await assert.rejects(
    createVisaTypeService({
      data: { nameEn: "Visit", nameAr: "زيارة" },
      dependencies: {
        findDuplicate: async () => ({ _id: "existing" }),
        createVisaType: async () => assert.fail("must not create duplicate"),
      },
    }),
    (error) => error.statusCode === 409,
  );

  const visaType = {
    _id: "type-1",
    nameEn: "Visit",
    nameAr: "زيارة",
    async save() { return this; },
  };
  await assert.rejects(
    updateVisaTypeService({
      visaTypeId: "type-1",
      data: { nameEn: "Work" },
      dependencies: {
        findVisaType: async () => visaType,
        findDuplicate: async () => ({ _id: "type-2" }),
      },
    }),
    (error) => error.statusCode === 409,
  );
});

test("Booking Visa snapshot ignores client identity, name, price, and quantity", async () => {
  const draft = {
    travelers: [{}, {}, {}],
    data: {
      selectedProducts: [{
        type: "visa",
        productId: "visa-1",
        nameAr: "مزيف",
        nameEn: "Fake",
        price: 1,
        quantity: 1,
      }],
    },
    pricing: {
      total: 300,
      lines: [{
        sourceType: "VISA",
        sourceId: "visa-1",
        chargeType: "PER_TRAVELER",
        unitPrice: 100,
        quantity: 3,
        subtotal: 300,
      }],
    },
  };
  const snapshot = await resolveAuthoritativeBookingVisaSnapshot({
    draft,
    dependencies: {
      findVisa: async () => ({
        _id: "visa-1",
        name: { ar: "عمرة", en: "Umrah" },
        price: 100,
        estimatedExternalFees: 99,
      }),
    },
  });
  assert.deepEqual(snapshot, {
    visaId: "visa-1",
    executionStatus: "pending",
    visaNameAr: "عمرة",
    visaNameEn: "Umrah",
    quantity: 3,
    chargeType: "PER_TRAVELER",
    unitPrice: 100,
    price: 300,
  });
  assert.equal(draft.pricing.total, 300);
  assert.equal(Object.hasOwn(snapshot, "estimatedExternalFees"), false);
});

test("Booking Visa snapshot is a value snapshot independent of later Visa mutation", async () => {
  const visa = { _id: "visa-1", name: { ar: "الأصل", en: "Original" } };
  const snapshot = await resolveAuthoritativeBookingVisaSnapshot({
    draft: {
      travelers: [{}],
      data: { selectedProducts: [{ type: "visa", productId: "visa-1" }] },
      pricing: { lines: [] },
    },
    dependencies: { findVisa: async () => visa },
  });
  visa.name.en = "Changed";
  assert.equal(snapshot.visaNameEn, "Original");
  assert.equal(snapshot.price, 0);
});

import assert from "node:assert/strict";
import test from "node:test";

import { couponValidation } from "../../services/validators/pricing/coupon-validation.js";
import { validateCouponTargets } from "../../services/pricing/coupon-admin-service.js";

const validId = "507f1f77bcf86cd799439011";
const otherId = "507f191e810c19729de860ea";

const payload = (overrides = {}) => ({
  code: "SAVE",
  discountType: "PERCENTAGE",
  value: 10,
  ...overrides,
});

test("fixed coupon currency is required and percentage currency is stripped", () => {
  const missing = couponValidation.validate(payload({ discountType: "FIXED", value: 20 }));
  assert.ok(missing.error);

  const fixed = couponValidation.validate(payload({
    discountType: "FIXED",
    value: 20,
    currency: "sar",
  }));
  assert.equal(fixed.error, undefined);
  assert.equal(fixed.value.currency, "SAR");

  const percentage = couponValidation.validate(payload({ currency: "USD" }));
  assert.equal(percentage.error, undefined);
  assert.equal(percentage.value.currency, undefined);
});

test("coupon target identifiers and service types are constrained", () => {
  assert.ok(couponValidation.validate(payload({
    applicableTo: { scope: "SELECTED", serviceTypes: ["TRANSPORT"], productIds: [] },
  })).error);
  assert.ok(couponValidation.validate(payload({
    applicableTo: { scope: "SELECTED", serviceTypes: ["VISA"], productIds: ["not-an-id"] },
  })).error);
  assert.ok(couponValidation.validate(payload({
    applicableTo: { scope: "SELECTED", serviceTypes: [], productIds: [validId] },
  })).error);
});

const targetModel = (ids) => ({
  find: ({ _id }) => ({
    select: () => ({
      lean: async () => _id.$in.filter((id) => ids.includes(String(id))).map((id) => ({ _id: id })),
    }),
  }),
});

test("selected coupon product targets must exist in a selected sellable domain", async () => {
  const data = payload({
    applicableTo: {
      scope: "SELECTED",
      serviceTypes: ["VISA"],
      productIds: [validId],
    },
  });
  await validateCouponTargets(data, { VISA: { model: targetModel([validId]) } });
  await assert.rejects(
    validateCouponTargets({
      ...data,
      applicableTo: { ...data.applicableTo, productIds: [otherId] },
    }, { VISA: { model: targetModel([validId]) } }),
    (error) => error.code === "COUPON_TARGET_INVALID",
  );
});

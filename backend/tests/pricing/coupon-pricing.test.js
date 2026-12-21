import assert from "node:assert/strict";
import test from "node:test";
import { calculatePricingQuote } from "../../services/pricing/pricing-calculator.js";

const line = (overrides = {}) => ({
  sourceType: "EXTRA_SERVICE",
  sourceId: overrides.sourceId || "a",
  chargeType: "PER_UNIT",
  unitPrice: 100,
  quantity: 1,
  currency: "SAR",
  adminDiscount: { enabled: false, value: 0 },
  tax: { enabled: false, rate: 0, inclusive: false },
  couponEligible: true,
  ...overrides,
});

test("eligible coupon can remain a candidate without being applied, and can win on recalculation", () => {
  const candidate = { couponId: "coupon-1", code: "SAVE10", discountType: "PERCENTAGE", value: 10 };
  const product = line({ adminDiscount: { enabled: true, type: "PERCENTAGE", value: 10 } });
  const notApplied = calculatePricingQuote([product], { couponCandidate: candidate });
  assert.equal(notApplied.coupon, null);
  assert.equal(notApplied.couponCandidate.code, "SAVE10");
  assert.equal(notApplied.adminDiscountAmount, 10);
  assert.equal(notApplied.couponDiscountAmount, 0);
  assert.equal(notApplied.total, 90);
  const applied = calculatePricingQuote([product], { coupon: candidate, couponCandidate: candidate });
  assert.equal(applied.coupon.couponId, "coupon-1");
  assert.equal(applied.couponCandidate.code, "SAVE10");
  assert.equal(applied.adminDiscountAmount, 10);
  assert.equal(applied.couponDiscountAmount, 9);
  assert.equal(applied.total, 81);
});

test("draft discount competes with the coupon after the product discount and before tax", () => {
  const product = line({ unitPrice: 200, adminDiscount: { enabled: true, type: "PERCENTAGE", value: 10 }, tax: { enabled: true, rate: 15, inclusive: false } });
  const coupon = { couponId: "c1", code: "SAVE", discountType: "FIXED", value: 30 };
  const options = { coupon, couponCandidate: coupon, draftAdminDiscount: { type: "FIXED", value: 50, reason: "test" } };
  const quote = calculatePricingQuote([product], options);
  assert.equal(quote.productDiscountAmount, 20);
  assert.equal(quote.draftAdminDiscountAmount, 50);
  assert.equal(quote.coupon, null);
  assert.equal(quote.couponCandidate.code, "SAVE");
  assert.equal(quote.taxAmount, 19.5);
  assert.equal(quote.total, 149.5);
  const couponWins = calculatePricingQuote([product], { ...options, draftAdminDiscount: { type: "PERCENTAGE", value: 10, reason: "test" } });
  assert.equal(couponWins.draftAdminDiscountAmount, 0);
  assert.equal(couponWins.couponDiscountAmount, 30);
  assert.equal(couponWins.total, 172.5);
  assert.equal(couponWins.coupon.code, "SAVE");
});

test("percentage coupon is applied after admin discount and before exclusive tax", () => {
  const quote = calculatePricingQuote([line({
    unitPrice: 1000,
    adminDiscount: { enabled: true, type: "PERCENTAGE", value: 10 },
    tax: { enabled: true, rate: 15, inclusive: false },
  })], { coupon: { code: "SAVE10", discountType: "PERCENTAGE", value: 10 } });
  assert.equal(quote.adminDiscountAmount, 100);
  assert.equal(quote.couponDiscountAmount, 90);
  assert.equal(quote.taxableAmount, 810);
  assert.equal(quote.taxAmount, 121.5);
  assert.equal(quote.total, 931.5);
});

test("coupon that would reduce the payable total to zero is rejected", () => {
  assert.throws(
    () => calculatePricingQuote([line()], {
      coupon: { code: "BIG", discountType: "FIXED", value: 500 },
    }),
    (error) => error.code === "COUPON_ZERO_TOTAL_NOT_SUPPORTED",
  );
});

test("coupon target identity includes source type as well as product id", () => {
  const quote = calculatePricingQuote([
    line({ sourceType: "EXTRA_SERVICE", sourceId: "same", unitPrice: 100 }),
    line({ sourceType: "VISA", sourceId: "same", unitPrice: 100 }),
  ], {
    coupon: {
      code: "EXTRAONLY",
      discountType: "PERCENTAGE",
      value: 50,
      eligibleProductTargets: [{ sourceType: "EXTRA_SERVICE", sourceId: "same" }],
    },
  });
  assert.deepEqual(quote.lines.map((item) => item.couponDiscountAmount), [50, 0]);
});

test("coupon ignores ineligible lines", () => {
  const quote = calculatePricingQuote([
    line({ sourceId: "eligible", unitPrice: 100 }),
    line({ sourceId: "blocked", unitPrice: 100, couponEligible: false }),
  ], { coupon: { code: "HALF", discountType: "PERCENTAGE", value: 50 } });
  assert.equal(quote.couponDiscountAmount, 50);
  assert.equal(quote.total, 150);
});

test("fixed coupon allocation is proportional and preserves rounding remainder", () => {
  const quote = calculatePricingQuote([
    line({ sourceId: "a", unitPrice: 600 }),
    line({ sourceId: "b", unitPrice: 400 }),
  ], { coupon: { code: "FIX100", discountType: "FIXED", value: 100 } });
  assert.deepEqual(quote.lines.map((item) => item.couponDiscountAmount), [60, 40]);
  assert.equal(quote.lines.reduce((sum, item) => sum + item.couponDiscountAmount, 0), 100);
});

test("rounding remainder is assigned deterministically to the last eligible line", () => {
  const quote = calculatePricingQuote([
    line({ sourceId: "a", unitPrice: 1 }),
    line({ sourceId: "b", unitPrice: 1 }),
    line({ sourceId: "c", unitPrice: 1 }),
  ], { coupon: { code: "ONE", discountType: "FIXED", value: 1 } });
  assert.deepEqual(quote.lines.map((item) => item.couponDiscountAmount), [0.33, 0.33, 0.34]);
});

test("mixed tax rates are recalculated per line after coupon allocation", () => {
  const quote = calculatePricingQuote([
    line({ sourceId: "a", tax: { enabled: true, rate: 5, inclusive: false } }),
    line({ sourceId: "b", tax: { enabled: true, rate: 15, inclusive: false } }),
  ], { coupon: { code: "FIX20", discountType: "FIXED", value: 20 } });
  assert.equal(quote.taxAmount, 18);
  assert.equal(quote.total, 198);
});

test("inclusive tax is extracted again after coupon without being added twice", () => {
  const quote = calculatePricingQuote([line({
    unitPrice: 115,
    tax: { enabled: true, rate: 15, inclusive: true },
  })], { coupon: { code: "FIX15", discountType: "FIXED", value: 15 } });
  assert.equal(quote.total, 100);
  assert.equal(quote.taxAmount, 13.04);
});

test("coupon product allowlist limits allocation", () => {
  const quote = calculatePricingQuote([
    line({ sourceId: "a", unitPrice: 100 }),
    line({ sourceId: "b", unitPrice: 100 }),
  ], { coupon: { code: "AONLY", discountType: "PERCENTAGE", value: 50, eligibleProductIds: ["a"] } });
  assert.deepEqual(quote.lines.map((item) => item.couponDiscountAmount), [50, 0]);
  assert.equal(quote.total, 150);
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyBookingReadiness,
  classifyCouponReadiness,
  classifyInventoryHoldReadiness,
  classifyInventoryReadiness,
  classifyUmrahProgram,
} from "../../scripts/operations/data-readiness-classifiers.js";

const id = (suffix) => `507f1f77bcf86cd7994390${suffix}`;
const terms = { accepted: true, acceptedAt: new Date(), evidenceHash: "hash" };
const policy = { serviceType: "HOTEL", deductions: { irreversibleSupplierCostsAllowed: false } };
const pricing = [{ sourceType: "ROOM_TYPE", sourceId: id("11"), serviceType: "HOTEL" }];

test("Umrah programs classify exact nonnegative 100 percent weights", () => {
  assert.equal(classifyUmrahProgram({ items: [
    { category: "hotel", productId: id("11"), refundAllocationWeight: 60 },
    { category: "visa", productId: id("12"), refundAllocationWeight: 40 },
  ] }).classification, "SAFE");
  assert.equal(classifyUmrahProgram({ items: [
    { category: "visa", productId: id("11"), refundAllocationWeight: 100 },
    { category: "transport", productId: id("12"), refundAllocationWeight: 0 },
  ] }).classification, "SAFE");
  assert.equal(classifyUmrahProgram({ items: [
    { category: "hotel", productId: id("11"), refundAllocationWeight: 60 },
    { category: "visa", productId: id("12"), refundAllocationWeight: null },
  ] }).classification, "ADMIN_REVIEW");
  assert.equal(classifyUmrahProgram({ items: [
    { category: "hotel", productId: id("11"), refundAllocationWeight: -1 },
    { category: "visa", productId: id("12"), refundAllocationWeight: 101 },
  ] }).classification, "INVALID");
  assert.equal(classifyUmrahProgram({ items: [
    { category: "hotel", productId: id("11"), refundAllocationWeight: 60 },
    { category: "visa", productId: id("12"), refundAllocationWeight: 30 },
  ] }).classification, "ADMIN_REVIEW");
});

test("booking backfill requires trusted provenance and refuses ambiguous history", () => {
  const sourceDraft = { _id: id("10"), cancellationPolicySnapshot: policy,
    componentCancellationPolicies: [], componentPricingSnapshots: pricing, termsAcceptance: terms };
  const candidate = { _id: id("20"), sourceDraft: id("10"), bookingStatus: "confirmed",
    bookingContext: "READY_PACKAGE", fulfillment: { status: "pending", startedAt: null } };
  const safe = classifyBookingReadiness({ booking: candidate, sourceDraft });
  assert.equal(safe.classification, "SAFE_TO_BACKFILL");
  assert.equal(safe.safePatch.__buildInitialComponentFulfillmentStates, true);
  assert.equal(classifyBookingReadiness({ booking: candidate, sourceDraft: null }).classification, "CANNOT_MIGRATE");
  assert.equal(classifyBookingReadiness({ booking: { ...candidate, bookingStatus: "completed" }, sourceDraft }).classification, "HISTORICAL_READ_ONLY");
  assert.equal(classifyBookingReadiness({ booking: {
    ...candidate, cancellationPolicySnapshot: { serviceType: "VISA" },
    componentPricingSnapshots: pricing, componentFulfillmentStates: [{}], termsAcceptance: terms,
  }, sourceDraft }).classification, "ADMIN_REVIEW");
});

test("coupon classifier checks ledger count, duplicates and state invariants", () => {
  const committed = { paymentTransaction: id("21"), booking: id("22"), state: "COMMITTED", committedAt: new Date() };
  assert.equal(classifyCouponReadiness({ coupon: { usageCount: 1, usageRecords: [committed] } }).classification, "SAFE");
  assert.equal(classifyCouponReadiness({ coupon: { usageCount: 0, usageRecords: [committed] } }).classification, "ADMIN_REVIEW");
  assert.equal(classifyCouponReadiness({ coupon: { usageCount: 2, usageRecords: [committed, committed] } }).classification, "INVALID");
  assert.equal(classifyCouponReadiness({ coupon: { usageCount: 0, usageRecords: [
    { paymentTransaction: id("23"), state: "CLAIMED" },
  ] }, terminalPaymentIds: [id("23")] }).classification, "ADMIN_REVIEW");
});

test("inventory and hold classifiers reject impossible and orphan states", () => {
  assert.equal(classifyInventoryReadiness({ inventory: { total: 10, reserved: 3, blocked: 2, available: 5 }, expectedReserved: 3 }).classification, "SAFE");
  assert.equal(classifyInventoryReadiness({ inventory: { total: 10, reserved: 9, blocked: 2, available: 0 } }).classification, "INVALID");
  assert.equal(classifyInventoryReadiness({ inventory: { total: 10, reserved: 3, blocked: 2, available: 5 }, expectedReserved: 2 }).classification, "INVALID");
  assert.equal(classifyInventoryHoldReadiness({ hold: { status: "held", isActive: true }, ownerExists: false }).classification, "INVALID");
  assert.equal(classifyInventoryHoldReadiness({ hold: { status: "released", isActive: false, releasedAt: new Date(), inventoryReservations: [] } }).classification, "SAFE");
  assert.equal(classifyInventoryHoldReadiness({ hold: { status: "released", isActive: true, releasedAt: new Date() } }).classification, "INVALID");
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  allocateMoneyByWeights,
  assertReadyPackageAllocationWeights,
  buildComponentPricingSnapshots,
} from "../../services/pricing/component-financial-allocation-service.js";
import { buildBookingPolicyFieldsFromDraft } from "../../services/policies/cancellation-policy-service.js";

const sum = (items, field) => Number(items.reduce(
  (total, item) => total + Number(item[field] || 0), 0,
).toFixed(2));

const quote = {
  currency: "SAR",
  subtotal: 1000,
  adminDiscountAmount: 100,
  couponDiscountAmount: 33.33,
  taxableAmount: 866.67,
  taxAmount: 130,
  total: 996.67,
  lines: [{ sourceType: "UMRAH_PROGRAM" }],
};

const composition = [
  {
    componentType: "ROOM_TYPE", productId: "room", category: "roomTypes",
    refundAllocationWeight: 33.33,
    pricingBasis: { nightlyRates: [
      { date: "2026-10-01", rooms: 2, subtotal: 300 },
      { date: "2026-10-02", rooms: 2, subtotal: 200 },
    ] },
  },
  { componentType: "TRIP_DEPARTURE", productId: "trip", category: "trips", refundAllocationWeight: 33.33 },
  { componentType: "VISA", productId: "visa", category: "visas", refundAllocationWeight: 33.34 },
];

test("ready package weights must be positive and total exactly 100%", () => {
  assert.deepEqual(assertReadyPackageAllocationWeights(composition), [33.33, 33.33, 33.34]);
  assert.throws(() => assertReadyPackageAllocationWeights([
    { refundAllocationWeight: 50 }, { refundAllocationWeight: 49.99 },
  ]), /PACKAGE_ALLOCATION_WEIGHTS_TOTAL_INVALID/);
  assert.throws(() => assertReadyPackageAllocationWeights([
    { refundAllocationWeight: 100 }, { refundAllocationWeight: 0 },
  ]), /PACKAGE_ALLOCATION_WEIGHT_INVALID/);
});

test("largest remainder allocation is deterministic and exact", () => {
  assert.deepEqual(allocateMoneyByWeights(0.05, [33.33, 33.33, 33.34]), [0.02, 0.01, 0.02]);
  assert.equal(sum(allocateMoneyByWeights(10.01, [10, 20, 70]).map((value) => ({ value })), "value"), 10.01);
});

test("ready package component snapshots reconcile every authoritative total", () => {
  const snapshots = buildComponentPricingSnapshots({
    draft: { bookingContext: "READY_PACKAGE", readyPackageComposition: composition }, quote,
  });
  assert.equal(sum(snapshots, "grossAllocated"), quote.subtotal);
  assert.equal(sum(snapshots, "adminDiscountAllocated"), quote.adminDiscountAmount);
  assert.equal(sum(snapshots, "couponDiscountAllocated"), quote.couponDiscountAmount);
  assert.equal(sum(snapshots, "netAllocated"), quote.taxableAmount);
  assert.equal(sum(snapshots, "taxAllocated"), quote.taxAmount);
  assert.equal(sum(snapshots, "finalAllocated"), quote.total);
  assert.deepEqual(snapshots.map(({ allocationWeight }) => allocationWeight), [33.33, 33.33, 33.34]);
});

test("hotel nightly allocation scales stored authoritative nightly weights", () => {
  const [hotel] = buildComponentPricingSnapshots({
    draft: { bookingContext: "READY_PACKAGE", readyPackageComposition: composition }, quote,
  });
  assert.equal(hotel.breakdown.nightlyAllocation.length, 2);
  assert.equal(sum(hotel.breakdown.nightlyAllocation, "allocatedAmount"), hotel.finalAllocated);
  assert.equal(hotel.breakdown.nightlyAllocation[0].weight, 60);
  assert.equal(hotel.breakdown.nightlyAllocation[0].rooms, 2);
});

test("custom package uses actual authoritative pricing lines without allocation weights", () => {
  const customQuote = {
    currency: "SAR", lines: [{
      sourceType: "VISA", sourceId: "visa", subtotal: 300,
      adminDiscount: { amount: 10 }, couponDiscountAmount: 20,
      taxableAmount: 270, tax: { amount: 40.5 }, total: 310.5, currency: "SAR",
    }],
  };
  const [snapshot] = buildComponentPricingSnapshots({
    draft: { bookingContext: "CUSTOM_PACKAGE" }, quote: customQuote,
  });
  assert.equal(snapshot.allocationWeight, null);
  assert.equal(snapshot.grossAllocated, 300);
  assert.equal(snapshot.finalAllocated, 310.5);
});

test("hotel component without authoritative nightly basis is rejected", () => {
  assert.throws(() => buildComponentPricingSnapshots({
    draft: {
      bookingContext: "READY_PACKAGE",
      readyPackageComposition: [
        { componentType: "ROOM_TYPE", productId: "room", refundAllocationWeight: 50 },
        { componentType: "VISA", productId: "visa", refundAllocationWeight: 50 },
      ],
    },
    quote,
  }), /PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED/);
});

test("booking receives an independent historical component pricing snapshot", () => {
  const source = buildComponentPricingSnapshots({
    draft: { bookingContext: "READY_PACKAGE", readyPackageComposition: composition }, quote,
  });
  const bookingFields = buildBookingPolicyFieldsFromDraft({ componentPricingSnapshots: source });
  source[0].finalAllocated = 0;
  source[0].breakdown.nightlyAllocation[0].allocatedAmount = 0;
  assert.notEqual(bookingFields.componentPricingSnapshots[0].finalAllocated, 0);
  assert.notEqual(
    bookingFields.componentPricingSnapshots[0].breakdown.nightlyAllocation[0].allocatedAmount,
    0,
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { readFile } from "node:fs/promises";

import {
  calculateCancellationEntitlement,
  calculateAndPersistCancellationDecisionService,
} from "../../services/booking/cancellation-entitlement-service.js";
import { CANCELLATION_POLICY_REGISTRY } from
  "../../constants/cancellation/cancellation-policy-registry.js";

const clone = (value) => structuredClone(value);
const BOOKING_ID = new mongoose.Types.ObjectId();
const at = new Date("2026-12-20T12:00:00.000Z");
const payment = (capture = 1000, refunds = []) => ({
  currency: "SAR",
  financialEvents: [
    { type: "CAPTURE", amount: capture, currency: "SAR" },
    ...refunds.map((amount) => ({ type: "REFUND", amount, currency: "SAR" })),
  ],
});

const component = ({ serviceType, sourceType = serviceType, sourceId = `${serviceType}-1`,
  amount = 1000, hours = 100, firstNight = 200 }) => {
  const code = serviceType === "HOTEL" ? "HOTEL_STANDARD" : `${serviceType}_STANDARD`;
  const policy = clone(CANCELLATION_POLICY_REGISTRY[code]);
  policy.anchorAt = ["VISA"].includes(serviceType) ? null
    : new Date(at.getTime() + hours * 3600000);
  return {
    pricing: {
      sourceType, sourceId, serviceType, finalAllocated: amount, currency: "SAR",
      breakdown: serviceType === "HOTEL" ? { nightlyAllocation: [
        { date: "2026-12-25", rooms: 1, weight: 20, allocatedAmount: firstNight, currency: "SAR" },
      ] } : {},
    },
    policy: { sourceType, sourceId, serviceType, policy },
  };
};

const bookingOf = (components, { context = "READY_PACKAGE", evidence = [], states = [] } = {}) => ({
  _id: BOOKING_ID,
  __v: 0,
  bookingContext: context,
  componentPricingSnapshots: components.map((item) => item.pricing),
  componentCancellationPolicies: components.map((item) => item.policy),
  componentFulfillmentStates: states,
  cancellationCostEvidence: evidence,
  fulfillment: context === "SERVICE" ? states[0] : undefined,
});

const calculate = (booking, options = {}) => calculateCancellationEntitlement({
  booking,
  paymentTransactions: options.payments || [payment(options.capture)],
  requestedAt: at,
  origin: options.origin || "CUSTOMER",
  noShow: options.noShow || false,
  approvedResolution: options.approvedResolution || "",
  calculatedAt: at,
});

test("Hotel exact boundaries and first-night penalty use historical allocation", () => {
  assert.equal(calculate(bookingOf([component({ serviceType: "HOTEL", hours: 72 })])).refundNow, 800);
  assert.equal(calculate(bookingOf([component({ serviceType: "HOTEL", hours: 24 })])).refundNow, 800);
  assert.equal(calculate(bookingOf([component({ serviceType: "HOTEL", hours: 23.999 })])).refundNow, 0);
  assert.equal(calculate(bookingOf([component({ serviceType: "HOTEL", hours: 72.001 })])).refundNow, 1000);
});

test("Trip and Ziyarat apply their distinct exact time boundaries", () => {
  assert.equal(calculate(bookingOf([component({ serviceType: "TRIP", hours: 72 })])).refundNow, 500);
  assert.equal(calculate(bookingOf([component({ serviceType: "TRIP", hours: 24 })])).refundNow, 500);
  assert.equal(calculate(bookingOf([component({ serviceType: "ZIYARAT", hours: 48 })])).refundNow, 500);
  assert.equal(calculate(bookingOf([component({ serviceType: "ZIYARAT", hours: 12 })])).refundNow, 500);
  assert.equal(calculate(bookingOf([component({ serviceType: "ZIYARAT", hours: 11.99 })])).refundNow, 0);
});

test("Visa blocks missing assessment, accepts confirmed zero, and prohibits issued state", () => {
  const visa = component({ serviceType: "VISA" });
  const state = { sourceType: "VISA", sourceId: "VISA-1", serviceType: "VISA",
    currentStep: "UNDER_PROCESSING", status: "in_progress", startedAt: at };
  const pending = bookingOf([visa], { states: [state], evidence: [{
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "PENDING",
    externalFees: 0, supplierCosts: 0, currency: "SAR",
  }] });
  assert.equal(calculate(pending).blockedReason, "COST_ASSESSMENT_REQUIRED");
  pending.cancellationCostEvidence[0].assessmentStatus = "CONFIRMED";
  assert.equal(calculate(pending).refundNow, 1000);
  pending.componentFulfillmentStates[0].currentStep = "VISA_ISSUED";
  const issued = calculate(pending);
  assert.equal(issued.refundNow, 0);
  assert.equal(issued.breakdown[0].blockedReason, "VISA_ALREADY_ISSUED");
});

test("Visa deducts confirmed external fees", () => {
  const visa = component({ serviceType: "VISA" });
  const booking = bookingOf([visa], { states: [{ sourceType: "VISA", sourceId: "VISA-1",
    currentStep: "APPLICATION_SUBMITTED", status: "in_progress" }], evidence: [{
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED",
    externalFees: 125.55, supplierCosts: 0, currency: "SAR",
  }] });
  assert.equal(calculate(booking).refundNow, 874.45);
});

test("new Visa snapshots apply independent percentages and deduct verified external fees only when enabled", () => {
  const visa = component({ serviceType: "VISA" });
  visa.policy.policy.beforeFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true };
  visa.policy.policy.atOrAfterFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 10, deductVerifiedExternalFees: false };
  const booking = bookingOf([visa], { states: [{ sourceType: "VISA", sourceId: "VISA-1", currentStep: "UNDER_PROCESSING", status: "in_progress" }], evidence: [{
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED", externalFees: 125, supplierCosts: 0, currency: "SAR",
  }] });
  const before = calculate(booking);
  assert.equal(before.breakdown[0].refundableBeforeDeductions, 500);
  assert.equal(before.breakdown[0].externalFees, 125);
  assert.equal(before.refundNow, 375);
  booking.componentFulfillmentStates[0].currentStep = "VISA_ISSUED";
  const after = calculate(booking);
  assert.equal(after.breakdown[0].externalFees, 0);
  assert.equal(after.refundNow, 100);
  visa.policy.policy.atOrAfterFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true };
  const afterWithFeeDeduction = calculate(booking);
  assert.equal(afterWithFeeDeduction.breakdown[0].externalFees, 125);
  assert.equal(afterWithFeeDeduction.refundNow, 375);
});

test("Visa deducts only confirmed booking fees once, including an explicit confirmed zero", () => {
  const visa = component({ serviceType: "VISA" });
  visa.policy.policy.beforeFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true };
  const state = { sourceType: "VISA", sourceId: "VISA-1", currentStep: "UNDER_PROCESSING", status: "in_progress" };
  const zeroFee = bookingOf([visa], { states: [state], evidence: [{
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 0, currency: "SAR",
  }] });
  assert.equal(calculate(zeroFee).refundNow, 500);
  zeroFee.cancellationCostEvidence = [{
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED", externalFees: 100, supplierCosts: 0, currency: "SAR",
  }, {
    sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED", externalFees: 100, supplierCosts: 0, currency: "SAR",
  }];
  const decision = calculate(zeroFee);
  assert.equal(decision.breakdown[0].externalFees, 100);
  assert.equal(decision.refundNow, 400);
});

test("new Visa snapshots support 0%, 10%, 50%, and 100% before and after issuance without an unauthorized refund", () => {
  const visa = component({ serviceType: "VISA" });
  const booking = bookingOf([visa], { states: [{ sourceType: "VISA", sourceId: "VISA-1", currentStep: "UNDER_PROCESSING", status: "in_progress" }] });
  visa.policy.policy.beforeFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 0, deductVerifiedExternalFees: false };
  visa.policy.policy.atOrAfterFulfillmentStep = { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 0, deductVerifiedExternalFees: false };
  for (const [percentage, expected] of [[0, 0], [10, 100], [50, 500], [100, 1000]]) {
    visa.policy.policy.beforeFulfillmentStep.refundValue = percentage;
    let decision = calculate(booking);
    assert.equal(decision.refundNow, expected);
    if (!expected) assert.equal(decision.blockedReason, "VISA_REFUND_NOT_ALLOWED");
    booking.componentFulfillmentStates[0].currentStep = "VISA_ISSUED";
    visa.policy.policy.atOrAfterFulfillmentStep.refundValue = percentage;
    decision = calculate(booking);
    assert.equal(decision.refundNow, expected);
    if (!expected) assert.equal(decision.blockedReason, "VISA_ALREADY_ISSUED");
    booking.componentFulfillmentStates[0].currentStep = "UNDER_PROCESSING";
  }
});

test("Visa at-or-after issuance percentage is taken from the frozen policy snapshot", () => {
  const visa = component({ serviceType: "VISA" });
  visa.policy.policy.atOrAfterFulfillmentStep.refundValue = 25;
  const booking = bookingOf([visa], { states: [{ sourceType: "VISA", sourceId: "VISA-1",
    currentStep: "VISA_ISSUED", status: "completed" }] });
  const decision = calculate(booking);
  assert.equal(decision.refundNow, 250);
  assert.equal(decision.breakdown[0].retainedAmount, 750);
});

test("Extra Service distinguishes not-started, started, supplier costs, and boundaries", () => {
  const extra = component({ serviceType: "EXTRA_SERVICE", hours: 24 });
  const evidence = [{ sourceType: "EXTRA_SERVICE", sourceId: "EXTRA_SERVICE-1",
    assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 100, currency: "SAR" }];
  const state = { sourceType: "EXTRA_SERVICE", sourceId: "EXTRA_SERVICE-1",
    currentStep: "REQUEST_RECEIVED", status: "pending", startedAt: null };
  const booking = bookingOf([extra], { states: [state], evidence });
  assert.equal(calculate(booking).refundNow, 400);
  booking.componentFulfillmentStates[0].startedAt = at;
  assert.equal(calculate(booking).refundNow, 0);
  booking.componentFulfillmentStates[0].startedAt = null;
  booking.cancellationCostEvidence[0].assessmentStatus = "PENDING";
  assert.equal(calculate(booking).blockedReason, "COST_ASSESSMENT_REQUIRED");
});

test("Extra Service honors fulfillment, no-show, and irreversible-cost policy rules", () => {
  const extra = component({ serviceType: "EXTRA_SERVICE", hours: 24 });
  extra.policy.policy.fulfillmentStarted.refundValue = 40;
  extra.policy.policy.noShow.refundValue = 25;
  extra.policy.policy.deductions.irreversibleSupplierCostsAllowed = false;
  const state = { sourceType: "EXTRA_SERVICE", sourceId: "EXTRA_SERVICE-1",
    currentStep: "REQUEST_RECEIVED", status: "pending", startedAt: at };
  const booking = bookingOf([extra], { states: [state] });
  assert.equal(calculate(booking).refundNow, 400);
  booking.componentFulfillmentStates[0].startedAt = null;
  assert.equal(calculate(booking, { noShow: true }).refundNow, 250);
  extra.policy.policy.deductions.irreversibleSupplierCostsAllowed = true;
  booking.cancellationCostEvidence = [{ sourceType: "EXTRA_SERVICE", sourceId: "EXTRA_SERVICE-1",
    assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 100, currency: "SAR" }];
  assert.equal(calculate(booking, { noShow: true }).refundNow, 150);
});

test("no-show applies its stored percentage and the default policy remains zero", () => {
  const decision = calculate(bookingOf([component({ serviceType: "TRIP", hours: 100 })]), { noShow: true });
  assert.equal(decision.refundNow, 0);
  assert.equal(decision.breakdown[0].blockedReason, "NO_SHOW");
  const trip = component({ serviceType: "TRIP", hours: 100 });
  trip.policy.policy.noShow.refundValue = 25;
  assert.equal(calculate(bookingOf([trip]), { noShow: true }).refundNow, 250);
});

test("company and supplier cancellation default to full refund unless alternative approved", () => {
  const booking = bookingOf([component({ serviceType: "TRIP", hours: -1 })]);
  assert.equal(calculate(booking, { origin: "COMPANY" }).refundNow, 1000);
  assert.equal(calculate(booking, { origin: "SUPPLIER" }).refundNow, 1000);
  const replacement = calculate(booking, { origin: "SUPPLIER", approvedResolution: "FREE_REPLACEMENT" });
  assert.equal(replacement.refundNow, 0);
  assert.equal(replacement.breakdown[0].blockedReason, "ALTERNATIVE_RESOLUTION_APPLIED");
});

test("package components calculate independently and aggregate", () => {
  const hotel = component({ serviceType: "HOTEL", amount: 600, hours: 50, firstNight: 150 });
  const trip = component({ serviceType: "TRIP", amount: 400, hours: 80 });
  const decision = calculate(bookingOf([hotel, trip]));
  assert.equal(decision.breakdown.length, 2);
  assert.equal(decision.refundNow, 850);
  assert.equal(decision.penalties, 150);
});

test("confirmed partial refunds cap refundNow at remaining lifetime entitlement", () => {
  const booking = bookingOf([component({ serviceType: "TRIP", hours: 100 })]);
  const decision = calculate(booking, { payments: [payment(1000, [300])] });
  assert.equal(decision.grossPaid, 1000);
  assert.equal(decision.alreadyRefunded, 300);
  assert.equal(decision.refundNow, 700);
  assert.equal(decision.retainedAmount, 0);
});

test("missing confirmed capture evidence blocks instead of assuming zero paid", () => {
  const booking = bookingOf([component({ serviceType: "TRIP", hours: 100 })]);
  const decision = calculate(booking, { payments: [] });
  assert.equal(decision.refundNow, 0);
  assert.equal(decision.blockedReason, "CONFIRMED_CAPTURE_EVIDENCE_REQUIRED");
});

test("currency mismatch rejects and minor-unit rounding is deterministic", () => {
  const booking = bookingOf([component({ serviceType: "TRIP", amount: 999.99, hours: 50 })]);
  assert.equal(calculate(booking, { capture: 999.99 }).refundNow, 500);
  assert.throws(() => calculateCancellationEntitlement({ booking,
    paymentTransactions: [{ currency: "USD", financialEvents: [
      { type: "CAPTURE", amount: 999.99, currency: "USD" },
    ] }], requestedAt: at, origin: "CUSTOMER" }),
  (error) => error.code === "CANCELLATION_CURRENCY_INCONSISTENT");
});

test("historical snapshot mutation is not replaced by current registry policy", () => {
  const trip = component({ serviceType: "TRIP", hours: 50 });
  trip.policy.policy.windows = [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 25 }];
  assert.equal(calculate(bookingOf([trip])).refundNow, 250);
});

test("standalone fulfillment contract remains the Visa source", () => {
  const visa = component({ serviceType: "VISA" });
  const booking = bookingOf([visa], { context: "SERVICE", states: [{
    serviceType: "VISA", currentStep: "UNDER_PROCESSING", status: "in_progress",
  }], evidence: [{ sourceType: "VISA", sourceId: "VISA-1", assessmentStatus: "CONFIRMED",
    externalFees: 0, supplierCosts: 0, currency: "SAR" }] });
  assert.equal(calculate(booking).refundNow, 1000);
});

test("decision persistence replaces idempotently and emits required audits only", async () => {
  const row = bookingOf([component({ serviceType: "TRIP", hours: 100 })]);
  row.__v = 0;
  const audits = [];
  const dependencies = {
    findBooking: async () => row,
    findPayments: async () => [payment()],
    saveDecision: async (filter, decision) => {
      if (filter.__v !== row.__v) return null;
      row.cancellationDecision = clone(decision);
      row.__v += 1;
      return row;
    },
    createAudit: async (entry) => { audits.push(entry); },
    now: () => at,
  };
  const input = { bookingId: BOOKING_ID, origin: "CUSTOMER", reason: "changed plans",
    noShow: true, requestedAt: at, dependencies };
  const first = await calculateAndPersistCancellationDecisionService(input);
  const second = await calculateAndPersistCancellationDecisionService(input);
  assert.deepEqual(second, first);
  assert.equal(row.bookingStatus, undefined);
  assert.deepEqual(audits.map((item) => item.action), [
    "cancellation_requested", "cancellation_policy_calculated", "no_show_recorded",
    "cancellation_requested", "cancellation_policy_calculated", "no_show_recorded",
  ]);
});

test("entitlement API is admin protected and does not forward time or financial amounts", async () => {
  const route = await readFile(new URL(
    "../../routes/operations/booking-operations-route.js", import.meta.url), "utf8");
  const controller = await readFile(new URL(
    "../../controllers/operations/booking-operations-controller.js", import.meta.url), "utf8");
  const offset = route.indexOf("/operations/bookings/:bookingId/cancellation-entitlement");
  assert.notEqual(offset, -1);
  assert.match(route.slice(offset, offset + 240), /protect[\s\S]*authorize\(OPERATIONS_READ_ROLES\)/);
  const handler = controller.slice(controller.indexOf("export const calculateCancellationEntitlement"),
    controller.indexOf("export const uploadBookingServiceDocuments"));
  assert.doesNotMatch(handler, /requestedAt|grossPaid|refundNow|externalFees|supplierCosts/);
});

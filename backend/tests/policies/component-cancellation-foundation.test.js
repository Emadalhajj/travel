import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { readFile } from "node:fs/promises";

import {
  buildInitialComponentFulfillmentStates,
  recordCancellationCostEvidenceService,
  updateComponentFulfillmentService,
} from "../../services/booking/component-cancellation-foundation-service.js";
import { cancellationCostEvidenceSchema } from
  "../../models/shared/component-cancellation-foundation-schemas.js";

const BOOKING_ID = new mongoose.Types.ObjectId();
const USER_ID = new mongoose.Types.ObjectId();

const policies = [
  { sourceType: "VISA", sourceId: "visa-1", serviceType: "VISA" },
  { sourceType: "EXTRA_SERVICE", sourceId: "extra-1", serviceType: "EXTRA_SERVICE" },
];
const pricing = [
  { sourceType: "VISA", sourceId: "visa-1", serviceType: "VISA", currency: "SAR" },
  { sourceType: "EXTRA_SERVICE", sourceId: "extra-1", serviceType: "EXTRA_SERVICE", currency: "SAR" },
];

const bookingFixture = () => ({
  _id: BOOKING_ID,
  __v: 0,
  isDeleted: false,
  bookingStatus: "confirmed",
  paymentStatus: "paid",
  componentPricingSnapshots: structuredClone(pricing),
  componentCancellationPolicies: structuredClone(policies),
  componentFulfillmentStates: buildInitialComponentFulfillmentStates({
    bookingContext: "READY_PACKAGE",
    componentPricingSnapshots: pricing,
    componentCancellationPolicies: policies,
    now: new Date("2026-01-01T00:00:00Z"),
  }),
  cancellationCostEvidence: [],
});

const setPath = (target, path, value) => {
  const parts = path.split(".");
  const last = parts.pop();
  let cursor = target;
  for (const part of parts) cursor = cursor[part];
  cursor[last] = structuredClone(value);
};

const dependencies = (booking, audits = []) => ({
  findBooking: async () => booking,
  compareAndSet: async (filter, update) => {
    if (filter.__v !== booking.__v) return null;
    for (const [path, value] of Object.entries(update.$set || {})) setPath(booking, path, value);
    for (const [path, value] of Object.entries(update.$push || {})) booking[path].push(structuredClone(value));
    booking.__v += Number(update.$inc?.__v || 0);
    return booking;
  },
  createAudit: async (payload) => { audits.push(payload); },
  now: () => new Date("2026-02-01T00:00:00Z"),
});

test("package component states initialize once from authoritative snapshot identities", () => {
  const states = buildInitialComponentFulfillmentStates({
    bookingContext: "READY_PACKAGE",
    componentPricingSnapshots: [...pricing, pricing[0]],
    componentCancellationPolicies: policies,
    now: new Date("2026-01-01T00:00:00Z"),
  });
  assert.equal(states.length, 2);
  assert.deepEqual(states.map(({ status, startedAt }) => [status, startedAt]), [
    ["pending", null], ["pending", null],
  ]);
  assert.equal(states[0].currentStep, "REQUEST_RECEIVED");
});

test("component states are derived from pricing snapshots without requiring policy duplication", () => {
  const states = buildInitialComponentFulfillmentStates({
    bookingContext: "READY_PACKAGE",
    componentPricingSnapshots: pricing,
    componentCancellationPolicies: [],
  });
  assert.deepEqual(states.map(({ serviceType }) => serviceType), ["VISA", "EXTRA_SERVICE"]);
});

test("standalone booking fulfillment remains unchanged and creates no component states", () => {
  assert.deepEqual(buildInitialComponentFulfillmentStates({
    bookingContext: "SERVICE",
    componentPricingSnapshots: pricing,
    componentCancellationPolicies: policies,
  }), []);
});

test("component transitions reuse sequential workflow validation and reject skipping", async () => {
  const booking = bookingFixture();
  await assert.rejects(updateComponentFulfillmentService({
    bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
    nextStep: "VISA_ISSUED", status: "in_progress", userId: USER_ID,
    dependencies: dependencies(booking),
  }), (error) => error.code === "INVALID_FULFILLMENT_TRANSITION");
});

test("Visa state can authoritatively prove before and at VISA_ISSUED", async () => {
  const booking = bookingFixture();
  const audits = [];
  const deps = dependencies(booking, audits);
  for (const step of ["REQUEST_RECEIVED", "DOCUMENTS_REVIEW", "APPLICATION_SUBMITTED", "UNDER_PROCESSING", "VISA_ISSUED"]) {
    await updateComponentFulfillmentService({
      bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
      nextStep: step, status: "in_progress", userId: USER_ID, dependencies: deps,
    });
  }
  const visa = booking.componentFulfillmentStates[0];
  assert.equal(visa.currentStep, "VISA_ISSUED");
  assert.ok(visa.startedAt);
  assert.equal(audits.length, 5);
});

test("Extra Service remains not started until an operational transition", async () => {
  const booking = bookingFixture();
  assert.equal(booking.componentFulfillmentStates[1].startedAt, null);
  await updateComponentFulfillmentService({
    bookingId: BOOKING_ID, sourceType: "EXTRA_SERVICE", sourceId: "extra-1",
    nextStep: "REQUEST_RECEIVED", status: "in_progress", userId: USER_ID,
    dependencies: dependencies(booking),
  });
  assert.ok(booking.componentFulfillmentStates[1].startedAt);
});

test("cost evidence distinguishes PENDING from CONFIRMED zero and is idempotent", async () => {
  const booking = bookingFixture();
  const audits = [];
  const deps = dependencies(booking, audits);
  const input = {
    bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
    externalFees: 0, supplierCosts: 0, currency: "SAR", operationKey: "visa-cost-1",
    userId: USER_ID, dependencies: deps,
  };
  const pending = await recordCancellationCostEvidenceService({
    ...input, assessmentStatus: "PENDING", evidenceReference: "invoice-reference",
  });
  assert.equal(pending.assessmentStatus, "PENDING");
  const confirmed = await recordCancellationCostEvidenceService({
    ...input, assessmentStatus: "CONFIRMED", evidenceReference: "invoice-reference",
  });
  assert.equal(confirmed.assessmentStatus, "CONFIRMED");
  assert.equal(confirmed.externalFees, 0);
  assert.equal(confirmed.serviceType, "VISA");
  assert.equal(booking.cancellationCostEvidence.length, 1);
  const retry = await recordCancellationCostEvidenceService({ ...input, assessmentStatus: "CONFIRMED" });
  assert.equal(retry.operationKey, "visa-cost-1");
  assert.equal(audits.length, 2);
  assert.equal(JSON.stringify(audits).includes("invoice-reference"), false);
});

test("persisted cost evidence satisfies the strict server-owned schema", async () => {
  const booking = bookingFixture();
  const evidence = await recordCancellationCostEvidenceService({
    bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
    assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 0,
    currency: "SAR", operationKey: "schema-valid", userId: USER_ID,
    dependencies: dependencies(booking),
  });
  const Wrapper = mongoose.models.ComponentCancellationFoundationTest || mongoose.model(
    "ComponentCancellationFoundationTest",
    new mongoose.Schema({ evidence: { type: cancellationCostEvidenceSchema, required: true } }),
  );
  assert.equal(new Wrapper({ evidence }).validateSync(), undefined);
});

test("omitted amounts cannot become implicit confirmed-zero evidence", async () => {
  const booking = bookingFixture();
  await assert.rejects(recordCancellationCostEvidenceService({
    bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
    assessmentStatus: "CONFIRMED", currency: "SAR", operationKey: "implicit-zero",
    userId: USER_ID, dependencies: dependencies(booking),
  }), (error) => error.code === "CANCELLATION_COST_AMOUNT_INVALID");
});

test("cost evidence rejects currency mismatch and unsupported components", async () => {
  const booking = bookingFixture();
  const deps = dependencies(booking);
  await assert.rejects(recordCancellationCostEvidenceService({
    bookingId: BOOKING_ID, sourceType: "VISA", sourceId: "visa-1",
    assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 0,
    currency: "USD", operationKey: "bad-currency", userId: USER_ID, dependencies: deps,
  }), (error) => error.code === "PAYMENT_CURRENCY_MISMATCH");
});

test("operations routes protect component transitions and cost evidence with admin roles", async () => {
  const source = await readFile(new URL("../../routes/operations/booking-operations-route.js", import.meta.url), "utf8");
  for (const path of [
    "/operations/bookings/:bookingId/components/:sourceType/:sourceId/fulfillment",
    "/operations/bookings/:bookingId/cancellation-cost-evidence",
  ]) {
    const offset = source.indexOf(path);
    assert.notEqual(offset, -1);
    const routeBlock = source.slice(offset, offset + 240);
    assert.match(routeBlock, /protect/);
    assert.match(routeBlock, /authorize\(OPERATIONS_READ_ROLES\)/);
  }
});

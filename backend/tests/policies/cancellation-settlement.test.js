import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { readFile } from "node:fs/promises";

import { executeCancellationSettlementService } from
  "../../services/booking/cancellation-settlement-service.js";
import { assertBookingFinanciallyCancellable } from
  "../../services/booking/booking-lifecycle-service.js";

const BOOKING_ID = new mongoose.Types.ObjectId();
const TX_ID = new mongoose.Types.ObjectId();
const now = new Date("2026-12-20T12:00:00.000Z");

const decision = (overrides = {}) => {
  const value = ({
  requestedAt: now, origin: "CUSTOMER", reason: "", noShow: false,
  eligible: true, blockedReason: "", grossPaid: 1000,
  refundableBeforeDeductions: 1000, penalties: 0, externalFees: 0,
  supplierCosts: 0, alreadyRefunded: 0, refundableAmount: 1000,
  refundNow: 1000, retainedAmount: 0, currency: "SAR", breakdown: [],
  policyVersions: ["TRIP_STANDARD@2026-01"], calculatedAt: now,
  reviewStatus: "APPROVED", calculatedRefundAmount: 1000, approvedRefundAmount: 1000,
    ...overrides,
  });
  if (!("approvedRefundAmount" in overrides)) value.approvedRefundAmount = value.refundNow;
  if (!("calculatedRefundAmount" in overrides)) value.calculatedRefundAmount = value.refundNow;
  return value;
};

const harness = ({ authoritative = decision(), paymentEvents, provider = "confirmed" } = {}) => {
  const state = {
    booking: { _id: BOOKING_ID, __v: 0, bookingStatus: "confirmed",
      coupon: { status: "COMMITTED" }, cancellationDecision: structuredClone(authoritative) },
    payments: [{ _id: TX_ID, status: "captured", currency: "SAR",
      financialEvents: paymentEvents || [{ type: "CAPTURE", amount: 1000, currency: "SAR" }],
      financialOperation: undefined }],
    calls: { refund: [], cancel: 0, release: 0, audits: [], notify: 0 },
  };
  const dependencies = {
    findBooking: async () => state.booking,
    findPayments: async () => state.payments,
    updateDecision: async (filter, fields) => {
      if (filter.__v !== state.booking.__v) return null;
      Object.assign(state.booking.cancellationDecision, structuredClone(fields));
      state.booking.__v += 1;
      return state.booking;
    },
    refundPayment: async ({ amount, operationKey }) => {
      state.calls.refund.push({ amount, operationKey });
      const tx = state.payments[0];
      if (provider === "failed") throw Object.assign(new Error("provider failed"), { code: "REFUND_FAILED" });
      if (provider === "pending") {
        tx.status = "refund_pending";
        tx.financialOperation = { status: "PROVIDER_PENDING" };
        return tx;
      }
      if (!tx.financialEvents.some((event) => event.operationKey === operationKey)) {
        tx.financialEvents.push({ type: "REFUND", amount, currency: "SAR", operationKey });
      }
      tx.status = amount < 1000 ? "partially_refunded" : "refunded";
      tx.financialOperation = { status: "SUCCEEDED" };
      return tx;
    },
    cancelBooking: async () => {
      state.calls.cancel += 1;
      state.calls.release += 1;
      state.booking.bookingStatus = "cancelled";
      state.booking.cancelledAt = now;
      return state.booking;
    },
    finalizeDecision: async (_id, cancelledAt) => {
      state.booking.cancellationDecision.cancelledAt = cancelledAt;
    },
    createAudit: async (entry) => { state.calls.audits.push(entry.action); },
    logCancellation: async () => {},
    notifyCancellation: async () => { state.calls.notify += 1; },
    now: () => now,
  };
  return { state, dependencies };
};

const execute = (setup, extra = {}) => executeCancellationSettlementService({
  bookingId: BOOKING_ID, origin: "CUSTOMER", reason: "test", userId: new mongoose.Types.ObjectId(),
  dependencies: setup.dependencies, ...extra,
});

test("full refund confirms settlement then cancels and releases once", async () => {
  const setup = harness();
  const result = await execute(setup);
  assert.deepEqual(setup.state.calls.refund.map((item) => item.amount), [1000]);
  assert.equal(result.booking.bookingStatus, "cancelled");
  assert.equal(setup.state.calls.release, 1);
  assert.equal(setup.state.booking.cancellationDecision.settlementStatus, "SETTLED");
});

test("partial refund retains the approved penalty and still settles", async () => {
  const setup = harness({ authoritative: decision({ refundableBeforeDeductions: 500,
    penalties: 500, refundNow: 500, refundableAmount: 500, retainedAmount: 500 }) });
  await execute(setup);
  assert.equal(setup.state.calls.refund[0].amount, 500);
  assert.equal(setup.state.booking.cancellationDecision.confirmedRefundAmount, 500);
  assert.equal(setup.state.booking.cancellationDecision.retainedAmount, 500);
  assert.equal(setup.state.calls.cancel, 1);
});

test("eligible zero-refund decision skips provider and permits cancellation", async () => {
  const setup = harness({ authoritative: decision({ refundableBeforeDeductions: 0,
    penalties: 1000, refundNow: 0, refundableAmount: 0, retainedAmount: 1000 }) });
  await execute(setup);
  assert.equal(setup.state.calls.refund.length, 0);
  assert.equal(setup.state.calls.cancel, 1);
});

test("approved CREDIT cancellation permits a zero-capture debt settlement and finalizes cancellation", async () => {
  const setup = harness({ authoritative: decision({
    grossPaid: 0, refundableBeforeDeductions: 75, penalties: 25,
    refundNow: 0, refundableAmount: 0, retainedAmount: 25,
    approvedRetainedAmount: 25, isCreditSettlement: true,
    creditTotalAmount: 100, creditRemainingDebt: 25,
    creditRefundDue: 0, settlementStatus: "NOT_STARTED",
  }) });
  let invoked = 0;
  setup.dependencies.settleCredit = async () => {
    invoked += 1;
    setup.state.booking.cancellationDecision.settlementStatus = "SETTLED";
    return { booking: setup.state.booking, refundPending: false };
  };
  const result = await execute(setup);
  assert.equal(invoked, 1);
  assert.equal(setup.state.calls.refund.length, 0);
  assert.equal(setup.state.calls.cancel, 1);
  assert.equal(result.booking.bookingStatus, "cancelled");
});

test("blocked Visa neither refunds nor cancels", async () => {
  const setup = harness({ authoritative: decision({ eligible: false,
    blockedReason: "VISA_ALREADY_ISSUED", refundNow: 0, refundableAmount: 0,
    retainedAmount: 1000 }) });
  await assert.rejects(execute(setup), (error) => error.code === "CANCELLATION_NOT_ELIGIBLE");
  assert.equal(setup.state.calls.refund.length, 0);
  assert.equal(setup.state.calls.cancel, 0);
});

test("pending provider result preserves inventory and cancellation state", async () => {
  const setup = harness({ provider: "pending" });
  const result = await execute(setup);
  assert.equal(result.blockedReason, "CANCELLATION_REFUND_PENDING");
  assert.equal(setup.state.calls.cancel, 0);
  assert.equal(setup.state.calls.release, 0);
  assert.equal(setup.state.booking.cancellationDecision.settlementStatus, "REFUND_PENDING");
});

test("provider failure records failure and does not release resources", async () => {
  const setup = harness({ provider: "failed" });
  await assert.rejects(execute(setup), (error) => error.code === "REFUND_FAILED");
  assert.equal(setup.state.calls.cancel, 0);
  assert.equal(setup.state.calls.release, 0);
  assert.equal(setup.state.booking.cancellationDecision.settlementStatus, "REFUND_FAILED");
});

test("repeated execution after cancellation is idempotent", async () => {
  const setup = harness();
  await execute(setup);
  const retry = await execute(setup);
  assert.equal(retry.idempotent, true);
  assert.equal(setup.state.calls.refund.length, 1);
  assert.equal(setup.state.calls.release, 1);
});

test("previous partial refund executes only the remaining entitlement", async () => {
  const setup = harness({ authoritative: decision({ alreadyRefunded: 300,
    refundNow: 700, refundableAmount: 700 }), paymentEvents: [
    { type: "CAPTURE", amount: 1000, currency: "SAR" },
    { type: "REFUND", amount: 300, currency: "SAR", operationKey: "previous" },
  ] });
  await execute(setup);
  assert.equal(setup.state.calls.refund[0].amount, 700);
  assert.equal(setup.state.booking.cancellationDecision.requiredRefundAmount, 1000);
});

test("approved settlement uses the frozen stored decision without current-time recalculation", async () => {
  const setup = harness({ authoritative: decision({ refundableBeforeDeductions: 500,
    penalties: 500, refundNow: 500, refundableAmount: 500, retainedAmount: 500 }) });
  setup.state.booking.cancellationDecision = decision({ refundNow: 1000, approvedRefundAmount: 1000, retainedAmount: 0 });
  await execute(setup);
  assert.equal(setup.state.calls.refund[0].amount, 1000);
});

test("settlement preserves COMMITTED coupon usage", async () => {
  const setup = harness();
  await execute(setup);
  assert.equal(setup.state.booking.coupon.status, "COMMITTED");
});

test("approved alternative resolution preserves booking and skips automatic refund", async () => {
  const setup = harness({ authoritative: decision({ origin: "SUPPLIER", eligible: false,
    approvedResolution: "FREE_REPLACEMENT", blockedReason: "ALTERNATIVE_RESOLUTION_APPLIED",
    refundNow: 0, refundableAmount: 0, retainedAmount: 1000 }) });
  const result = await execute(setup, { origin: "SUPPLIER", approvedResolution: "FREE_REPLACEMENT" });
  assert.equal(result.cancellationDecision.settlementStatus, "RESOLUTION_PRESERVED");
  assert.equal(setup.state.calls.cancel, 0);
});

test("central lifecycle guard accepts legitimate retained money only with proven settlement", () => {
  const booking = { paymentStatus: "paid", cancellationDecision: {
    eligible: true, settlementStatus: "SETTLED", requiredRefundAmount: 500,
    retainedAmount: 500, grossPaid: 1000, currency: "SAR",
  } };
  const transactions = [{ status: "partially_refunded", financialOperation: { status: "SUCCEEDED" },
    financialEvents: [{ type: "REFUND", amount: 500, currency: "SAR" }] }];
  assert.equal(assertBookingFinanciallyCancellable({ booking, transactions }), true);
  transactions[0].financialOperation.status = "PROVIDER_PENDING";
  assert.throws(() => assertBookingFinanciallyCancellable({ booking, transactions }),
    (error) => error.code === "CANCELLATION_SETTLEMENT_INVALID");
});

test("settlement APIs are protected and never accept a refund amount", async () => {
  const route = await readFile(new URL(
    "../../routes/operations/booking-operations-route.js", import.meta.url), "utf8");
  const controller = await readFile(new URL(
    "../../controllers/operations/booking-operations-controller.js", import.meta.url), "utf8");
  const offset = route.indexOf("/operations/bookings/:bookingId/cancellation-settlement");
  assert.notEqual(offset, -1);
  assert.match(route.slice(offset, offset + 220), /protect[\s\S]*authorize\(OPERATIONS_READ_ROLES\)/);
  const handler = controller.slice(controller.indexOf("export const executeCancellationSettlement"),
    controller.indexOf("export const uploadBookingServiceDocuments"));
  assert.doesNotMatch(handler, /req\.body\?\.(amount|refundNow|refundableAmount)/);
});

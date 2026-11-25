import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { CANCELLATION_POLICY_REGISTRY } from "../../constants/cancellation/cancellation-policy-registry.js";
import { calculateCancellationEntitlement } from "../../services/booking/cancellation-entitlement-service.js";
import {
  approveBookingCancellationService,
  recalculatePendingCancellationEntitlementService,
  rejectBookingCancellationService,
  requestBookingCancellationService,
} from "../../services/booking/cancellation-approval-service.js";

const ID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();
const ADMIN = new mongoose.Types.ObjectId();
const requestedAt = new Date("2026-10-01T00:00:00.000Z");
const payment = {
  currency: "SAR",
  financialEvents: [{ type: "CAPTURE", amount: 1000, currency: "SAR" }],
};
const booking = () => ({
  _id: ID,
  __v: 0,
  user: USER,
  isDeleted: false,
  bookingStatus: "confirmed",
  bookingContext: "SERVICE",
  componentPricingSnapshots: [
    {
      sourceType: "TRIP_DEPARTURE",
      sourceId: "trip-1",
      serviceType: "TRIP",
      finalAllocated: 1000,
      currency: "SAR",
    },
  ],
  componentCancellationPolicies: [
    {
      sourceType: "TRIP_DEPARTURE",
      sourceId: "trip-1",
      serviceType: "TRIP",
      policy: {
        ...structuredClone(CANCELLATION_POLICY_REGISTRY.TRIP_STANDARD),
        anchorAt: new Date(requestedAt.getTime() + 100 * 3600000),
      },
    },
  ],
  cancellationDecision: null,
});

test("customer request freezes entitlement and performs no settlement side effects", async () => {
  const row = booking();
  let saved;
  let settlementCalls = 0;
  const effects = [];
  const result = await requestBookingCancellationService({
    bookingId: ID,
    userId: USER,
    reason: "change",
    dependencies: {
      findBooking: async () => row,
      findPayments: async () => [payment],
      now: () => requestedAt,
      saveRequest: async (_filter, decision) => {
        effects.push("save");
        saved = structuredClone(decision);
        row.cancellationDecision = saved;
        return row;
      },
      createAudit: async () => {
        effects.push("audit");
      },
      notifyAdmins: async ({ booking: updated }) => {
        effects.push("notify");
        assert.equal(updated, row);
      },
      settle: async () => {
        settlementCalls += 1;
      },
    },
  });
  assert.equal(result.reviewStatus, "PENDING_REVIEW");
  assert.equal(result.calculatedRefundAmount, 1000);
  assert.equal(
    new Date(saved.requestedAt).toISOString(),
    requestedAt.toISOString(),
  );
  assert.equal(settlementCalls, 0);
  assert.equal(effects.at(-1), "notify");
  assert.equal(effects.filter((effect) => effect === "notify").length, 1);
  await assert.rejects(
    () =>
      requestBookingCancellationService({
        bookingId: ID,
        userId: USER,
        reason: "again",
        dependencies: { findBooking: async () => row },
      }),
    /CANCELLATION_REQUEST_ACTIVE/,
  );
});

test("admin cancellation notification failure does not undo the persisted customer request", async () => {
  const row = booking();
  const result = await requestBookingCancellationService({
    bookingId: ID,
    userId: USER,
    reason: "change",
    dependencies: {
      findBooking: async () => row,
      findPayments: async () => [payment],
      now: () => requestedAt,
      saveRequest: async (_filter, decision) => {
        row.cancellationDecision = decision;
        return row;
      },
      createAudit: async () => {},
      notifyAdmins: async () => {
        throw new Error("notification store unavailable");
      },
    },
  });
  assert.equal(result.reviewStatus, "PENDING_REVIEW");
  assert.equal(row.cancellationDecision.reviewStatus, "PENDING_REVIEW");
});

const pendingState = () => {
  const row = booking();
  const calculated = calculateCancellationEntitlement({
    booking: row,
    paymentTransactions: [payment],
    requestedAt,
    calculatedAt: requestedAt,
    origin: "CUSTOMER",
  });
  row.cancellationDecision = {
    ...calculated,
    reviewStatus: "PENDING_REVIEW",
    calculatedRefundAmount: calculated.refundNow,
    approvedRefundAmount: 0,
    settlementStatus: "NOT_STARTED",
  };
  return row;
};

test("admin review later approves the original request-time 100% entitlement", async () => {
  const row = pendingState();
  let settled;
  const later = new Date(requestedAt.getTime() + 80 * 3600000);
  await approveBookingCancellationService({
    bookingId: ID,
    userId: ADMIN,
    dependencies: {
      findBooking: async () => row,
      findPayments: async () => [payment],
      now: () => later,
      approve: async (_filter, fields) => {
        Object.assign(row.cancellationDecision, fields);
        row.__v += 1;
        return row;
      },
      createAudit: async () => {},
      settle: async (input) => {
        settled = input;
        return { cancellationDecision: row.cancellationDecision };
      },
    },
  });
  assert.equal(row.cancellationDecision.approvedRefundAmount, 1000);
  assert.equal(row.cancellationDecision.reviewStatus, "APPROVED");
  assert.equal(settled.bookingId.toString(), ID.toString());
});

test("override requires a reason and cannot exceed remaining captured balance", async () => {
  await assert.rejects(
    () =>
      approveBookingCancellationService({
        bookingId: ID,
        userId: ADMIN,
        approvedRefundAmount: 500,
        dependencies: {
          findBooking: async () => pendingState(),
          findPayments: async () => [payment],
        },
      }),
    /CANCELLATION_REVIEW_REASON_REQUIRED/,
  );
  await assert.rejects(
    () =>
      approveBookingCancellationService({
        bookingId: ID,
        userId: ADMIN,
        approvedRefundAmount: 1001,
        overrideReason: "exception",
        dependencies: {
          findBooking: async () => pendingState(),
          findPayments: async () => [payment],
        },
      }),
    /CANCELLATION_OVERRIDE_INVALID/,
  );
});

test("rejection changes review state without touching payment or settlement", async () => {
  let fields;
  let settle = 0;
  const result = await rejectBookingCancellationService({
    bookingId: ID,
    userId: ADMIN,
    reviewNote: "Not approved",
    dependencies: {
      reject: async (_filter, value) => {
        fields = value;
        return { _id: ID, cancellationDecision: value };
      },
      createAudit: async () => {},
      settle: async () => {
        settle += 1;
      },
    },
  });
  assert.equal(result.reviewStatus, "REJECTED");
  assert.equal(fields.settlementStatus, "NOT_STARTED");
  assert.equal(settle, 0);
});

test("repeated approval resumes the same approved settlement without a second review mutation", async () => {
  const row = pendingState();
  row.cancellationDecision.reviewStatus = "APPROVED";
  row.cancellationDecision.settlementStatus = "REFUND_PENDING";
  let approvals = 0;
  let settlements = 0;
  await approveBookingCancellationService({
    bookingId: ID,
    userId: ADMIN,
    dependencies: {
      findBooking: async () => row,
      approve: async () => {
        approvals += 1;
      },
      settle: async () => {
        settlements += 1;
        return { idempotent: true };
      },
    },
  });
  assert.equal(approvals, 0);
  assert.equal(settlements, 1);
});

const blockedEvidenceState = () => {
  const row = {
    _id: ID,
    __v: 4,
    bookingContext: "READY_PACKAGE",
    bookingStatus: "confirmed",
    componentPricingSnapshots: [
      {
        sourceType: "VISA",
        sourceId: "visa-1",
        serviceType: "VISA",
        finalAllocated: 500,
        currency: "SAR",
      },
      {
        sourceType: "EXTRA_SERVICE",
        sourceId: "extra-1",
        serviceType: "EXTRA_SERVICE",
        finalAllocated: 500,
        currency: "SAR",
      },
    ],
    componentCancellationPolicies: [
      {
        sourceType: "VISA",
        sourceId: "visa-1",
        serviceType: "VISA",
        policy: structuredClone(CANCELLATION_POLICY_REGISTRY.VISA_STANDARD),
      },
      {
        sourceType: "EXTRA_SERVICE",
        sourceId: "extra-1",
        serviceType: "EXTRA_SERVICE",
        policy: {
          ...structuredClone(
            CANCELLATION_POLICY_REGISTRY.EXTRA_SERVICE_STANDARD,
          ),
          anchorAt: new Date(requestedAt.getTime() + 48 * 3600000),
        },
      },
    ],
    componentFulfillmentStates: [
      {
        sourceType: "VISA",
        sourceId: "visa-1",
        serviceType: "VISA",
        currentStep: "UNDER_PROCESSING",
        status: "in_progress",
      },
      {
        sourceType: "EXTRA_SERVICE",
        sourceId: "extra-1",
        serviceType: "EXTRA_SERVICE",
        currentStep: "REQUEST_RECEIVED",
        status: "pending",
        startedAt: null,
      },
    ],
    cancellationCostEvidence: [],
  };
  const initial = calculateCancellationEntitlement({
    booking: row,
    paymentTransactions: [payment],
    requestedAt,
    calculatedAt: requestedAt,
    origin: "CUSTOMER",
    reason: "customer request",
  });
  row.cancellationDecision = {
    ...initial,
    reviewStatus: "PENDING_REVIEW",
    settlementStatus: "NOT_STARTED",
    requestedBy: USER,
    calculatedRefundAmount: initial.refundNow,
    approvedRefundAmount: 0,
  };
  return row;
};

test("pending review refresh preserves request identity and confirmed zero evidence unblocks Visa and Extra Service", async () => {
  const row = blockedEvidenceState();
  const frozenRequestedAt = row.cancellationDecision.requestedAt;
  row.cancellationCostEvidence = [
    {
      sourceType: "VISA",
      sourceId: "visa-1",
      serviceType: "VISA",
      assessmentStatus: "CONFIRMED",
      externalFees: 0,
      supplierCosts: 0,
      currency: "SAR",
    },
    {
      sourceType: "EXTRA_SERVICE",
      sourceId: "extra-1",
      serviceType: "EXTRA_SERVICE",
      assessmentStatus: "CONFIRMED",
      externalFees: 0,
      supplierCosts: 0,
      currency: "SAR",
    },
  ];
  let writes = 0;
  let audits = 0;
  let providerCalls = 0;
  const dependencies = {
    findBooking: async () => row,
    findPayments: async () => [payment],
    now: () => new Date("2026-10-20T00:00:00.000Z"),
    saveRecalculation: async (filter, fields) => {
      assert.equal(
        filter["cancellationDecision.reviewStatus"],
        "PENDING_REVIEW",
      );
      writes += 1;
      Object.assign(row.cancellationDecision, fields);
      row.__v += 1;
      return row;
    },
    createAudit: async ({ action }) => {
      audits += 1;
      assert.equal(action, "cancellation_policy_calculated");
    },
    refundPayment: async () => {
      providerCalls += 1;
    },
  };
  const refreshed = await recalculatePendingCancellationEntitlementService({
    bookingId: ID,
    dependencies,
  });
  assert.equal(refreshed.idempotent, false);
  assert.equal(row.cancellationDecision.eligible, true);
  assert.equal(row.cancellationDecision.blockedReason, "");
  assert.equal(row.cancellationDecision.calculatedRefundAmount, 1000);
  assert.equal(
    new Date(row.cancellationDecision.requestedAt).toISOString(),
    new Date(frozenRequestedAt).toISOString(),
  );
  assert.equal(row.cancellationDecision.reviewStatus, "PENDING_REVIEW");
  assert.equal(row.cancellationDecision.settlementStatus, "NOT_STARTED");
  assert.equal(row.cancellationDecision.approvedRefundAmount, 0);
  assert.equal(row.bookingStatus, "confirmed");
  assert.equal(providerCalls, 0);
  assert.equal(writes, 1);
  assert.equal(audits, 1);
  const retry = await recalculatePendingCancellationEntitlementService({
    bookingId: ID,
    dependencies,
  });
  assert.equal(retry.idempotent, true);
  assert.equal(writes, 1);
  assert.equal(audits, 1);

  let settled = 0;
  await approveBookingCancellationService({
    bookingId: ID,
    userId: ADMIN,
    dependencies: {
      findBooking: async () => row,
      findPayments: async () => [payment],
      approve: async (_filter, fields) => {
        Object.assign(row.cancellationDecision, fields);
        return row;
      },
      createAudit: async () => {},
      settle: async () => {
        settled += 1;
        return { cancellationDecision: row.cancellationDecision };
      },
    },
  });
  assert.equal(settled, 1);
});

test("pending review refresh rejects approved or settlement-started decisions", async () => {
  const approved = blockedEvidenceState();
  approved.cancellationDecision.reviewStatus = "APPROVED";
  await assert.rejects(
    () =>
      recalculatePendingCancellationEntitlementService({
        bookingId: ID,
        dependencies: { findBooking: async () => approved },
      }),
    /CANCELLATION_REVIEW_REQUIRED/,
  );
  const pendingSettlement = blockedEvidenceState();
  pendingSettlement.cancellationDecision.settlementStatus = "REFUND_PENDING";
  await assert.rejects(
    () =>
      recalculatePendingCancellationEntitlementService({
        bookingId: ID,
        dependencies: { findBooking: async () => pendingSettlement },
      }),
    /CANCELLATION_REVIEW_REQUIRED/,
  );
});

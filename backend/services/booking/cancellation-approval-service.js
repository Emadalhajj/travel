import mongoose from "mongoose";
import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { calculateCancellationEntitlement } from "./cancellation-entitlement-service.js";
import { executeCancellationSettlementService } from "./cancellation-settlement-service.js";
import { sendCancellationRequestedNotification } from "../notifications/booking-notification-service.js";

const ACTIVE_REVIEW = ["PENDING_REVIEW", "APPROVED"];
const round = (value) =>
  Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const decisionView = (decision = {}) => ({
  reviewStatus: decision.reviewStatus,
  requestedAt: decision.requestedAt,
  policyVersions: decision.policyVersions || [],
  grossPaid: decision.grossPaid,
  calculatedRefundAmount: decision.calculatedRefundAmount,
  cancellationDeduction: round(
    Number(decision.grossPaid || 0) -
      Number(decision.calculatedRefundAmount || 0),
  ),
  currency: decision.currency,
  settlementStatus: decision.settlementStatus,
});
const integrityShape = (decision) =>
  JSON.stringify({
    eligible: decision.eligible,
    blockedReason: decision.blockedReason,
    grossPaid: decision.grossPaid,
    refundableBeforeDeductions: decision.refundableBeforeDeductions,
    penalties: decision.penalties,
    externalFees: decision.externalFees,
    supplierCosts: decision.supplierCosts,
    alreadyRefunded: decision.alreadyRefunded,
    refundNow: decision.refundNow,
    retainedAmount: decision.retainedAmount,
    isCreditSettlement: decision.isCreditSettlement,
    creditTotalAmount: decision.creditTotalAmount,
    creditRemainingDebt: decision.creditRemainingDebt,
    creditRefundDue: decision.creditRefundDue,
    creditRefundConfirmed: decision.creditRefundConfirmed,
    currency: decision.currency,
    breakdown: decision.breakdown,
    policyVersions: decision.policyVersions,
  });

const RECALCULATED_FIELDS = Object.freeze([
  "eligible",
  "blockedReason",
  "grossPaid",
  "refundableBeforeDeductions",
  "penalties",
  "externalFees",
  "supplierCosts",
  "alreadyRefunded",
  "refundableAmount",
  "refundNow",
  "retainedAmount",
  "isCreditSettlement",
  "creditTotalAmount",
  "creditRemainingDebt",
  "creditRefundDue",
  "creditRefundConfirmed",
  "currency",
  "breakdown",
  "policyVersions",
  "calculatedAt",
]);

export const recalculatePendingCancellationEntitlementService = async ({
  bookingId,
  req = null,
  dependencies = {},
}) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId))
    throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    findPayments: (filter) =>
      PaymentTransaction.find(filter).select(
        "currency +financialEvents +financialOperation",
      ),
    saveRecalculation: (filter, fields) =>
      Booking.findOneAndUpdate(
        filter,
        {
          $set: Object.fromEntries(
            Object.entries(fields).map(([key, value]) => [
              `cancellationDecision.${key}`,
              value,
            ]),
          ),
          $inc: { __v: 1 },
        },
        { new: true, runValidators: true },
      ),
    createAudit: createAuditLog,
    now: () => new Date(),
    ...dependencies,
  };
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  const stored =
    booking.cancellationDecision?.toObject?.() || booking.cancellationDecision;
  if (
    !stored ||
    stored.reviewStatus !== "PENDING_REVIEW" ||
    stored.settlementStatus !== "NOT_STARTED"
  ) {
    throw new AppError(
      "CANCELLATION_REVIEW_REQUIRED",
      409,
      "cancellationDecision",
    );
  }
  const payments = await deps.findPayments({
    booking: booking._id,
    isDeleted: false,
  });
  const recalculated = calculateCancellationEntitlement({
    booking,
    paymentTransactions: payments,
    requestedAt: stored.requestedAt,
    calculatedAt: deps.now(),
    origin: stored.origin,
    reason: stored.reason,
    noShow: stored.noShow,
    approvedResolution: stored.approvedResolution,
  });
  if (integrityShape(recalculated) === integrityShape(stored)) {
    return { cancellationDecision: stored, idempotent: true };
  }
  const fields = Object.fromEntries(
    RECALCULATED_FIELDS.map((key) => [key, recalculated[key]]),
  );
  fields.calculatedRefundAmount = recalculated.refundNow;
  const updated = await deps.saveRecalculation(
    {
      _id: booking._id,
      isDeleted: false,
      __v: booking.__v,
      "cancellationDecision.reviewStatus": "PENDING_REVIEW",
      "cancellationDecision.settlementStatus": "NOT_STARTED",
    },
    fields,
  );
  if (!updated)
    throw new AppError(
      "BOOKING_CONCURRENT_CHANGE",
      409,
      "cancellationDecision",
    );
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.CANCELLATION_POLICY_CALCULATED,
    entity: AUDIT_ENTITIES.BOOKING,
    entityId: booking._id,
    metadata: {
      recalculatedAfterEvidence: true,
      requestedAt: stored.requestedAt,
      policyVersions: recalculated.policyVersions,
    },
  });
  return {
    cancellationDecision: updated.cancellationDecision,
    idempotent: false,
  };
};

export const requestBookingCancellationService = async ({
  bookingId,
  userId,
  reason = "",
  req = null,
  dependencies = {},
}) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId))
    throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  if (!String(reason || "").trim())
    throw new AppError("CANCELLATION_REQUEST_REASON_REQUIRED", 400, "reason");
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    findPayments: (filter) =>
      PaymentTransaction.find(filter).select(
        "currency +financialEvents +financialOperation",
      ),
    saveRequest: (filter, decision) =>
      Booking.findOneAndUpdate(
        filter,
        { $set: { cancellationDecision: decision }, $inc: { __v: 1 } },
        { new: true, runValidators: true },
      ),
    createAudit: createAuditLog,
    notifyAdmins: sendCancellationRequestedNotification,
    now: () => new Date(),
    ...dependencies,
  };
  const booking = await deps.findBooking({
    _id: bookingId,
    user: userId,
    isDeleted: false,
  });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (
    ![BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.PENDING].includes(
      booking.bookingStatus,
    )
  )
    throw new AppError("CANCELLATION_NOT_ELIGIBLE", 409, "bookingStatus");
  if (ACTIVE_REVIEW.includes(booking.cancellationDecision?.reviewStatus))
    throw new AppError(
      "CANCELLATION_REQUEST_ACTIVE",
      409,
      "cancellationDecision",
    );
  const requestedAt = deps.now();
  const payments = await deps.findPayments({
    booking: booking._id,
    isDeleted: false,
  });
  const calculated = calculateCancellationEntitlement({
    booking,
    paymentTransactions: payments,
    requestedAt,
    calculatedAt: requestedAt,
    origin: "CUSTOMER",
    reason,
    noShow: false,
  });
  const decision = {
    ...calculated,
    reviewStatus: "PENDING_REVIEW",
    requestedBy: userId,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: "",
    calculatedRefundAmount: calculated.refundNow,
    approvedRefundAmount: 0,
    overrideApplied: false,
    overrideReason: "",
    settlementStatus: "NOT_STARTED",
  };
  const updated = await deps.saveRequest(
    {
      _id: booking._id,
      user: userId,
      isDeleted: false,
      __v: booking.__v,
      $or: [
        { "cancellationDecision.reviewStatus": { $exists: false } },
        { "cancellationDecision.reviewStatus": { $nin: ACTIVE_REVIEW } },
      ],
    },
    decision,
  );
  if (!updated)
    throw new AppError(
      "CANCELLATION_REQUEST_ACTIVE",
      409,
      "cancellationDecision",
    );
  await Promise.all([
    deps.createAudit({
      req,
      action: AUDIT_ACTIONS.CANCELLATION_REQUESTED,
      entity: AUDIT_ENTITIES.BOOKING,
      entityId: booking._id,
      metadata: { requestedAt, origin: "CUSTOMER" },
    }),
    deps.createAudit({
      req,
      action: AUDIT_ACTIONS.CANCELLATION_POLICY_CALCULATED,
      entity: AUDIT_ENTITIES.BOOKING,
      entityId: booking._id,
      metadata: { policyVersions: calculated.policyVersions },
    }),
  ]);
  await deps.notifyAdmins({ booking: updated, req }).catch((error) => {
    console.error(
      "Admin cancellation notification failed:",
      error?.message || String(error),
    );
  });
  return decisionView(updated.cancellationDecision || decision);
};

export const approveBookingCancellationService = async ({
  bookingId,
  userId,
  approvedRefundAmount,
  approvedRetainedAmount,
  overrideReason = "",
  reviewNote = "",
  req = null,
  dependencies = {},
}) => {
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    findPayments: (filter) =>
      PaymentTransaction.find(filter).select(
        "currency +financialEvents +financialOperation",
      ),
    approve: (filter, fields) =>
      Booking.findOneAndUpdate(
        filter,
        {
          $set: Object.fromEntries(
            Object.entries(fields).map(([key, value]) => [
              `cancellationDecision.${key}`,
              value,
            ]),
          ),
          $inc: { __v: 1 },
        },
        { new: true, runValidators: true },
      ),
    createAudit: createAuditLog,
    settle: executeCancellationSettlementService,
    now: () => new Date(),
    ...dependencies,
  };
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (booking?.cancellationDecision?.reviewStatus === "APPROVED") {
    return deps.settle({ bookingId: booking._id, userId, req });
  }
  if (
    !booking?.cancellationDecision ||
    booking.cancellationDecision.reviewStatus !== "PENDING_REVIEW"
  )
    throw new AppError(
      "CANCELLATION_REVIEW_REQUIRED",
      409,
      "cancellationDecision",
    );
  const stored =
    booking.cancellationDecision.toObject?.() || booking.cancellationDecision;
  const payments = await deps.findPayments({
    booking: booking._id,
    isDeleted: false,
  });
  const recalculated = calculateCancellationEntitlement({
    booking,
    paymentTransactions: payments,
    requestedAt: stored.requestedAt,
    calculatedAt: stored.calculatedAt,
    origin: stored.origin,
    reason: stored.reason,
    noShow: stored.noShow,
    approvedResolution: stored.approvedResolution,
  });
  if (integrityShape(recalculated) !== integrityShape(stored))
    throw new AppError(
      "CANCELLATION_ENTITLEMENT_CHANGED",
      409,
      "cancellationDecision",
    );
  if (!stored.eligible)
    throw new AppError(
      "CANCELLATION_NOT_ELIGIBLE",
      409,
      "cancellationDecision",
      { blockedReason: stored.blockedReason },
    );
  const calculatedAmount = round(stored.calculatedRefundAmount ?? stored.refundNow);
  const remainingCaptured = round(stored.grossPaid - stored.alreadyRefunded);
  const calculatedRetained = round(stored.retainedAmount || 0);
  const approvedRetained = stored.isCreditSettlement
    ? (approvedRetainedAmount === undefined ? calculatedRetained : round(approvedRetainedAmount))
    : calculatedRetained;
  const approved = stored.isCreditSettlement
    ? round(Math.max(0, remainingCaptured - approvedRetained))
    : (approvedRefundAmount === undefined ? calculatedAmount : round(approvedRefundAmount));
  if (!Number.isFinite(approved) || approved < 0 || approved > remainingCaptured ||
    !Number.isFinite(approvedRetained) || approvedRetained < 0 ||
    (stored.isCreditSettlement && approvedRetained > Number(stored.creditTotalAmount || 0)))
    throw new AppError(
      "CANCELLATION_OVERRIDE_INVALID",
      400,
      "approvedRefundAmount",
    );
  const overrideApplied = stored.isCreditSettlement
    ? Math.abs(approvedRetained - calculatedRetained) >= 0.01
    : Math.abs(approved - calculatedAmount) >= 0.01;
  if (booking.paymentCurrencyQuote?.paymentCurrency && approved > calculatedAmount) {
    throw new AppError("CANCELLATION_OVERRIDE_INVALID", 400, "approvedRefundAmount");
  }
  if (overrideApplied && !String(overrideReason || "").trim())
    throw new AppError(
      "CANCELLATION_REVIEW_REASON_REQUIRED",
      400,
      "overrideReason",
    );
  const reviewedAt = deps.now();
  const updated = await deps.approve(
    {
      _id: booking._id,
      __v: booking.__v,
      "cancellationDecision.reviewStatus": "PENDING_REVIEW",
    },
    {
      reviewStatus: "APPROVED",
      reviewedBy: userId,
      reviewedAt,
      reviewNote,
      approvedRefundAmount: approved,
      approvedRetainedAmount: stored.isCreditSettlement ? approvedRetained : null,
      overrideApplied,
      overrideReason: overrideApplied ? String(overrideReason).trim() : "",
      retainedAmount: stored.isCreditSettlement ? approvedRetained : round(remainingCaptured - approved),
      creditRemainingDebt: stored.isCreditSettlement
        ? round(Math.max(0, approvedRetained - remainingCaptured))
        : 0,
      creditRefundDue: stored.isCreditSettlement ? approved : 0,
      settlementStatus: "NOT_STARTED",
    },
  );
  if (!updated)
    throw new AppError(
      "BOOKING_CONCURRENT_CHANGE",
      409,
      "cancellationDecision",
    );
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.CANCELLATION_APPROVED,
    entity: AUDIT_ENTITIES.BOOKING,
    entityId: booking._id,
    metadata: {
      calculatedRefundAmount: calculatedAmount,
      approvedRefundAmount: approved,
      overrideApplied,
      overrideReason: overrideApplied ? String(overrideReason).trim() : "",
      currency: stored.currency,
    },
  });
  return deps.settle({ bookingId: booking._id, userId, req });
};

export const rejectBookingCancellationService = async ({
  bookingId,
  userId,
  reviewNote,
  req = null,
  dependencies = {},
}) => {
  if (!String(reviewNote || "").trim())
    throw new AppError(
      "CANCELLATION_REVIEW_REASON_REQUIRED",
      400,
      "reviewNote",
    );
  const deps = {
    reject: (filter, fields) =>
      Booking.findOneAndUpdate(
        filter,
        {
          $set: Object.fromEntries(
            Object.entries(fields).map(([key, value]) => [
              `cancellationDecision.${key}`,
              value,
            ]),
          ),
          $inc: { __v: 1 },
        },
        { new: true, runValidators: true },
      ),
    createAudit: createAuditLog,
    now: () => new Date(),
    ...dependencies,
  };
  const updated = await deps.reject(
    {
      _id: bookingId,
      isDeleted: false,
      "cancellationDecision.reviewStatus": "PENDING_REVIEW",
    },
    {
      reviewStatus: "REJECTED",
      reviewedBy: userId,
      reviewedAt: deps.now(),
      reviewNote: String(reviewNote).trim(),
      settlementStatus: "NOT_STARTED",
    },
  );
  if (!updated)
    throw new AppError(
      "CANCELLATION_REVIEW_REQUIRED",
      409,
      "cancellationDecision",
    );
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.CANCELLATION_REJECTED,
    entity: AUDIT_ENTITIES.BOOKING,
    entityId: updated._id,
    metadata: { reviewNote: String(reviewNote).trim() },
  });
  return updated.cancellationDecision;
};

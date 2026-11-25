import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { refundPaymentTransactionAdminService } from "../payment/payment-transaction-admin-service.js";
import { transitionBookingStatusService } from "./booking-lifecycle-service.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { logBookingCancelled } from "./booking-log-service.js";
import { sendBookingCancelledNotification } from "../notifications/booking-notification-service.js";
import { settleCreditCancellationService } from "../payment/credit-account-service.js";
import { refundAdvanceBalanceBookingPaymentService } from "../payment/advance-balance-service.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";

const round = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const activeOperation = (transaction) =>
  ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(transaction.financialOperation?.status);
const totals = (transactions, currency) => {
  let captured = 0;
  let refunded = 0;
  for (const transaction of transactions) for (const event of transaction.financialEvents || []) {
    if (String(event.currency || transaction.currency).toUpperCase() !== currency) continue;
    if (event.type === "CAPTURE") captured += Number(event.amount || 0);
    if (event.type === "REFUND") refunded += Number(event.amount || 0);
  }
  return { captured: round(captured), refunded: round(refunded) };
};

export const executeCancellationSettlementService = async ({ bookingId, userId = null, req = null,
  dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    findPayments: (filter) => PaymentTransaction.find(filter)
      .select("status currency methodCode booking user +financialEvents +financialOperation"),
    updateDecision: (filter, fields) => Booking.findOneAndUpdate(filter,
      { $set: Object.fromEntries(Object.entries(fields)
        .map(([key, value]) => [`cancellationDecision.${key}`, value])), $inc: { __v: 1 } },
      { new: true, runValidators: true }),
    finalizeDecision: (id, cancelledAt) => Booking.updateOne({ _id: id }, { $set: {
      "cancellationDecision.cancelledAt": cancelledAt,
    } }),
    refundPayment: refundPaymentTransactionAdminService,
    refundAdvanceBalancePayment: refundAdvanceBalanceBookingPaymentService,
    settleCredit: settleCreditCancellationService,
    cancelBooking: transitionBookingStatusService,
    createAudit: createAuditLog,
    logCancellation: ({ booking: value }) => logBookingCancelled({ BookingLog, booking: value, req }),
    notifyCancellation: (value) => sendBookingCancelledNotification({ booking: value, req }),
    now: () => new Date(),
    ...dependencies,
  };
  let booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (booking.bookingStatus === BOOKING_STATUS.CANCELLED) return {
    cancellationDecision: booking.cancellationDecision, booking, idempotent: true,
  };
  const decision = booking.cancellationDecision?.toObject?.() || booking.cancellationDecision;
  if (!decision || decision.reviewStatus !== "APPROVED") {
    throw new AppError("CANCELLATION_REVIEW_REQUIRED", 409, "cancellationDecision");
  }
  if (decision.blockedReason === "ALTERNATIVE_RESOLUTION_APPLIED") {
    const updated = await deps.updateDecision({ _id: booking._id, __v: booking.__v }, { requiredRefundAmount: 0, confirmedRefundAmount: decision.alreadyRefunded, settlementStatus: "RESOLUTION_PRESERVED" });
    return { cancellationDecision: updated?.cancellationDecision || { ...decision, settlementStatus: "RESOLUTION_PRESERVED" }, booking: updated || booking };
  }
  if (!decision.eligible) throw new AppError("CANCELLATION_NOT_ELIGIBLE", 409, "cancellationDecision");
  if (decision.settlementStatus === "SETTLED" && !decision.isCreditSettlement) {
    return { cancellationDecision: decision, booking, idempotent: true };
  }

  // CREDIT has an approved debt even when it has no capture evidence. Its
  // reservation/account settlement must happen atomically before the normal
  // lifecycle transition; refunds remain explicitly pending until an admin
  // confirms the real cash return or outgoing bank transfer.
  if (decision.isCreditSettlement) {
    const credit = await deps.settleCredit({
      bookingId: booking._id,
      cancellationDecision: decision,
      adminUserId: userId,
      req,
      now: deps.now(),
    });
    const cancelled = await deps.cancelBooking({ bookingId: booking._id,
      nextStatus: BOOKING_STATUS.CANCELLED, userId, req });
    const cancelledAt = cancelled.cancelledAt || deps.now();
    await deps.finalizeDecision(booking._id, cancelledAt);
    await Promise.all([
      deps.logCancellation({ booking: cancelled }),
      deps.notifyCancellation(cancelled),
    ]);
    await deps.createAudit({ req, action: AUDIT_ACTIONS.CANCELLATION_SETTLED,
      entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id,
      metadata: { settlementStatus: credit.refundPending ? "CREDIT_REFUND_PENDING" : "SETTLED" } });
    return {
      cancellationDecision: {
        ...(credit.booking?.cancellationDecision?.toObject?.() || credit.booking?.cancellationDecision || decision),
        cancelledAt,
      },
      booking: cancelled,
      blockedReason: credit.refundPending ? "CANCELLATION_REFUND_PENDING" : "",
    };
  }

  const requiredRefundAmount = round(decision.alreadyRefunded + decision.approvedRefundAmount);
  const operationReferences = [];
  let payments = await deps.findPayments({ booking: booking._id, isDeleted: false });
  const beforeTotals = totals(payments, decision.currency);
  let remaining = round(Math.max(0, requiredRefundAmount - beforeTotals.refunded));
  try {
    for (const transaction of payments) {
      if (remaining <= 0) break;
      const txTotals = totals([transaction], decision.currency);
      const available = round(txTotals.captured - txTotals.refunded);
      if (available <= 0) continue;
      const amount = Math.min(remaining, available);
      const operationKey = `cancellation:${booking._id}:refund:${transaction._id}`;
      operationReferences.push(operationKey);
      const result = transaction.methodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE
        ? await deps.refundAdvanceBalancePayment({ transactionId: transaction._id,
          amount, operationKey, userId, req })
        : await deps.refundPayment({ transactionId: transaction._id,
        amount, operationKey, reason: `Approved cancellation settlement: ${decision.reason || ""}`,
        userId, req });
      if (result.status === PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING || activeOperation(result)) break;
      remaining = round(remaining - amount);
    }
  } catch (error) {
    booking = await deps.findBooking({ _id: booking._id, isDeleted: false });
    await deps.updateDecision({ _id: booking._id, __v: booking.__v }, {
      requiredRefundAmount,
      settlementStatus: "REFUND_FAILED",
      refundOperationReference: operationReferences.join(","),
    });
    throw error;
  }

  payments = await deps.findPayments({ booking: booking._id, isDeleted: false });
  const current = totals(payments, decision.currency);
  const unresolved = payments.some(activeOperation);
  const retained = round(current.captured - current.refunded);
  const settled = !unresolved && Math.abs(current.refunded - requiredRefundAmount) < 0.01 &&
    Math.abs(retained - decision.retainedAmount) < 0.01;
  booking = await deps.findBooking({ _id: booking._id, isDeleted: false });
  const now = deps.now();
  const updated = await deps.updateDecision({ _id: booking._id, __v: booking.__v }, {
    requiredRefundAmount,
    confirmedRefundAmount: current.refunded,
    retainedAmount: decision.retainedAmount,
    settlementStatus: settled ? "SETTLED" : "REFUND_PENDING",
    refundOperationReference: operationReferences.join(","),
    settledAt: settled ? now : null,
  });
  if (!updated) throw new AppError("BOOKING_CONCURRENT_CHANGE", 409, "cancellationDecision");
  if (!settled) return { cancellationDecision: updated.cancellationDecision,
    booking: updated, blockedReason: "CANCELLATION_REFUND_PENDING" };

  await deps.createAudit({ req, action: AUDIT_ACTIONS.REFUND_ENTITLEMENT_CONFIRMED,
    entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id,
    metadata: { confirmedRefundAmount: current.refunded, retainedAmount: retained,
      currency: decision.currency } });
  const cancelled = await deps.cancelBooking({ bookingId: booking._id,
    nextStatus: BOOKING_STATUS.CANCELLED, userId, req });
  const cancelledAt = cancelled.cancelledAt || now;
  await deps.finalizeDecision(booking._id, cancelledAt);
  await Promise.all([
    deps.logCancellation({ booking: cancelled }),
    deps.notifyCancellation(cancelled),
  ]);
  await deps.createAudit({ req, action: AUDIT_ACTIONS.CANCELLATION_SETTLED,
    entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id,
    metadata: { settlementStatus: "SETTLED" } });
  return { cancellationDecision: { ...updated.cancellationDecision?.toObject?.() || updated.cancellationDecision,
    cancelledAt }, booking: cancelled };
};

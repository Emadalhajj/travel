import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { FULFILLMENT_STATUS } from "../../constants/booking/booking-fulfillment.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { validateBookingStatusChange } from "./booking-status.js";
import { releaseCommittedInventoryHoldService } from "./inventory-hold-service.js";
import {
  buildBookingConfirmationDocumentGenerationIntent,
  captureBookingConfirmationBrandingSnapshot,
} from "./booking-confirmation-document-service.js";
import { buildBookingConfirmedNotificationIntent } from "../notifications/notification-service.js";
import { PAYMENT_STATUS } from "../../constants/booking/payment-status.js";
import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
  SETTLED_PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";

const TERMINAL_FULFILLMENT = new Set([
  FULFILLMENT_STATUS.COMPLETED,
  FULFILLMENT_STATUS.CANCELLED,
  FULFILLMENT_STATUS.FAILED,
]);

const CANCELLATION_SAFE_PAYMENT_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.FAILED,
  PAYMENT_TRANSACTION_STATUSES.REJECTED,
  PAYMENT_TRANSACTION_STATUSES.CANCELED,
  PAYMENT_TRANSACTION_STATUSES.EXPIRED,
  PAYMENT_TRANSACTION_STATUSES.REFUNDED,
]);

const MONEY_REMAINS_PAYMENT_STATUSES = new Set([
  ...SETTLED_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
  LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
]);

export const assertBookingFinanciallyCancellable = ({ booking, transactions = [] }) => {
  const decision = booking.cancellationDecision;
  if (decision?.eligible && decision.isCreditSettlement &&
    ["SETTLED", "CREDIT_REFUND_PENDING"].includes(decision.settlementStatus)) {
    const parent = transactions.find((transaction) =>
      String(transaction.methodCode || "").toUpperCase() === "CREDIT" &&
      transaction.credit?.approvalStatus === "APPROVED");
    const parentState = parent?.credit?.cancellationSettlement?.status;
    if (["SETTLED", "REFUND_PENDING"].includes(parentState)) return true;
    throw new AppError("CANCELLATION_SETTLEMENT_INVALID", 409, "cancellationDecision");
  }
  if (decision?.eligible && decision.settlementStatus === "SETTLED") {
    const refunds = transactions.flatMap((transaction) => transaction.financialEvents || [])
      .filter((event) => event.type === "REFUND" && event.currency === decision.currency)
      .reduce((sum, event) => sum + Number(event.amount || 0), 0);
    const unresolved = transactions.some((transaction) =>
      ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(transaction.financialOperation?.status));
    const required = Number(decision.requiredRefundAmount || 0);
    const retained = Number(decision.retainedAmount || 0);
    const gross = Number(decision.grossPaid || 0);
    if (!unresolved && Math.abs(refunds - required) < 0.01 &&
      Math.abs((gross - refunds) - retained) < 0.01) return true;
    throw new AppError("CANCELLATION_SETTLEMENT_INVALID", 409, "cancellationDecision");
  }
  const unsafe = transactions.find(
    ({ status }) => !CANCELLATION_SAFE_PAYMENT_STATUSES.has(status),
  );
  if (unsafe) {
    if (MONEY_REMAINS_PAYMENT_STATUSES.has(unsafe.status)) {
      throw new AppError("PAID_PAYMENT_CANCEL_FORBIDDEN", 409, "paymentStatus");
    }
    throw new AppError("PAYMENT_OPERATION_IN_PROGRESS", 409, "paymentStatus");
  }

  if (
    [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIAL].includes(booking.paymentStatus) &&
    !transactions.length
  ) {
    throw new AppError("PAID_PAYMENT_CANCEL_FORBIDDEN", 409, "paymentStatus");
  }

  return true;
};

export const transitionBookingStatusService = async ({
  bookingId,
  nextStatus,
  userId = null,
  req = null,
  dependencies = {},
}) => {
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    compareAndSetBooking: (filter, update) => Booking.findOneAndUpdate(
      filter,
      update,
      { new: true, runValidators: true },
    ),
    createBookingLog: (payload) => BookingLog.create(payload),
    createAudit: createAuditLog,
    releaseCommittedInventory: releaseCommittedInventoryHoldService,
    captureConfirmationBrandingSnapshot: captureBookingConfirmationBrandingSnapshot,
    findPaymentTransactions: ({ bookingId: id }) => PaymentTransaction.find({
      booking: id,
      isDeleted: false,
    }).select("status currency methodCode credit +financialEvents +financialOperation"),
    ...dependencies,
  };
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (booking.bookingStatus === nextStatus) {
    if (nextStatus === BOOKING_STATUS.CANCELLED && booking.sourceDraft) {
      await deps.releaseCommittedInventory({
        draftBooking: booking.sourceDraft,
        reason: "booking_cancelled_retry",
        req,
      });
    }
    return booking;
  }

  if (nextStatus === BOOKING_STATUS.CANCELLED) {
    const transactions = await deps.findPaymentTransactions({ bookingId: booking._id });
    assertBookingFinanciallyCancellable({ booking, transactions });
  }

  validateBookingStatusChange({
    currentStatus: booking.bookingStatus,
    nextStatus,
    req,
  });

  const fulfillmentStatus = booking.fulfillment?.status || FULFILLMENT_STATUS.PENDING;
  if (
    nextStatus === BOOKING_STATUS.COMPLETED &&
    fulfillmentStatus !== FULFILLMENT_STATUS.COMPLETED
  ) {
    throw new AppError("BOOKING_FULFILLMENT_INCOMPLETE", 409, "fulfillment");
  }
  if (
    nextStatus === BOOKING_STATUS.CANCELLED &&
    fulfillmentStatus === FULFILLMENT_STATUS.COMPLETED
  ) {
    throw new AppError("BOOKING_CANCELLATION_FORBIDDEN", 409, "fulfillment");
  }

  const now = new Date();
  const confirmationBrandingSnapshot = nextStatus === BOOKING_STATUS.CONFIRMED
    ? await deps.captureConfirmationBrandingSnapshot()
    : null;
  const before = {
    bookingStatus: booking.bookingStatus,
    fulfillmentStatus,
  };
  const statusUpdates = {
    bookingStatus: nextStatus,
    updatedBy: userId,
    ...(nextStatus === BOOKING_STATUS.CONFIRMED ? { confirmedAt: now } : {}),
    ...(nextStatus === BOOKING_STATUS.CONFIRMED ? {
      notificationDeliveryIntent: buildBookingConfirmedNotificationIntent({
        bookingId: booking._id,
        recipientEmail: booking.customer?.email || "",
        now,
      }),
      confirmationDocumentGenerationIntent: buildBookingConfirmationDocumentGenerationIntent({
        bookingId: booking._id,
        now,
        brandingSnapshot: confirmationBrandingSnapshot,
      }),
    } : {}),
    ...(nextStatus === BOOKING_STATUS.CANCELLED ? { cancelledAt: now } : {}),
  };
  if (
    nextStatus === BOOKING_STATUS.CANCELLED &&
    !TERMINAL_FULFILLMENT.has(fulfillmentStatus)
  ) {
    statusUpdates["fulfillment.status"] = FULFILLMENT_STATUS.CANCELLED;
    statusUpdates["fulfillment.lastUpdatedAt"] = now;
    statusUpdates["fulfillment.completedAt"] = null;
    statusUpdates["fulfillment.actionRequiredReason"] = "";
  }

  const updated = await deps.compareAndSetBooking(
    {
      _id: booking._id,
      isDeleted: false,
      __v: booking.__v,
      bookingStatus: booking.bookingStatus,
    },
    { $set: statusUpdates, $inc: { __v: 1 } },
  );
  if (!updated) {
    const latest = await deps.findBooking({ _id: booking._id, isDeleted: false });
    if (latest?.bookingStatus === nextStatus) {
      return latest;
    }
    throw new AppError("BOOKING_CONCURRENT_CHANGE", 409, "bookingStatus");
  }

  if (nextStatus === BOOKING_STATUS.CANCELLED && updated.sourceDraft) {
    await deps.releaseCommittedInventory({
      draftBooking: updated.sourceDraft,
      reason: "booking_cancelled",
      req,
    });
  }

  const after = {
    bookingStatus: updated.bookingStatus,
    fulfillmentStatus: updated.fulfillment?.status || fulfillmentStatus,
  };
  await Promise.all([
    deps.createBookingLog({
      booking: updated._id,
      action: "booking_status_changed",
      messageAr: `تم تغيير حالة الحجز من ${before.bookingStatus} إلى ${nextStatus}`,
      messageEn: `Booking status changed from ${before.bookingStatus} to ${nextStatus}`,
      oldValue: before,
      newValue: after,
      performedBy: userId,
      role: req?.user?.role || "",
      ipAddress: req?.ip || "",
      userAgent: req?.get?.("user-agent") || "",
    }),
    deps.createAudit({
      req,
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.BOOKING,
      entityId: updated._id,
      before,
      after,
      metadata: { module: "booking_lifecycle" },
    }),
  ]);
  return updated;
};

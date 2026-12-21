import User from "../../models/user-model.js";
import { NOTIFICATION_TYPES } from "../../constants/notifications/notification-constants.js";
import { sendNotificationChannels } from "./notification-channel-service.js";
import { createNotification } from "./notification-service.js";
import { ADMIN_ROLES } from "../../constants/auth/roles.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

// Database notifications use the existing unique key. A failed insert throws,
// so the worker retries the same scan page rather than losing the alert.
export const notifyPaymentMonitoringCases = async (cases, { withFence = null } = {}) => {
  const admins = await User.find({ role: { $in: ADMIN_ROLES }, isActive: true }).select("_id").lean();
  if (!admins.length && cases.length) throw new Error("No active payment-monitoring administrators");
  for (const item of cases) for (const code of item.codes) for (const admin of admins) {
    const deliver = async (session = null) => {
    const notice = await createNotification({ user: admin._id, ...(item.bookingId ? { booking: item.bookingId } : {}),
      titleAr: "تنبيه مراجعة المدفوعات", titleEn: "Payment review alert",
      messageAr: `تتطلب المعاملة ${item.transactionId} المراجعة: ${code}.`, messageEn: `Transaction ${item.transactionId} requires review: ${code}.`,
      type: NOTIFICATION_TYPES.GENERAL, channel: "database",
      metadata: { paymentTransactionId: item.transactionId, code },
      deduplicationKey: `payment-monitor:${item.transactionId}:${code}:${admin._id}`, session });
    const existingAudit = AuditLog.exists({ action: AUDIT_ACTIONS.CREATE, entity: AUDIT_ENTITIES.NOTIFICATION, entityId: notice._id, "metadata.scope": "payment_monitoring" });
    if (session) existingAudit.session(session);
    if (!await existingAudit) {
      await createAuditLog({ action: AUDIT_ACTIONS.CREATE, entity: AUDIT_ENTITIES.NOTIFICATION, entityId: notice._id,
        metadata: { scope: "payment_monitoring", paymentTransactionId: item.transactionId, code }, session });
    }
    };
    if (withFence) await withFence(deliver); else await deliver();
  }
  return { cases: cases.length, administrators: admins.length };
};

const transactionUser = (transaction) => transaction?.user?._id || transaction?.user || null;
const bookingId = (booking, transaction) => booking?._id || transaction?.booking?._id || transaction?.booking || null;
const bookingLabel = (booking, transaction) =>
  booking?.bookingNumber || transaction?.booking?.bookingNumber || transaction?.paymentReference || transaction?._id;

const resolveEmail = async ({
  transaction,
  booking,
  recipientEmail,
  recipientSnapshotRequired = false,
}) => {
  // Recovery passes the recipient captured with its durable event intent.
  // An empty or invalid snapshot must remain reviewable on that Notification;
  // falling back here would silently redirect a historical payment notice.
  if (recipientSnapshotRequired) return String(recipientEmail || "").trim();
  const directEmail =
    recipientEmail || booking?.customer?.email || transaction?.user?.email || "";
  if (directEmail) return String(directEmail).trim();

  const userId = transactionUser(transaction);
  if (!userId) return "";
  try {
    const user = await User.findById(userId).select("email").lean();
    return String(user?.email || "").trim();
  } catch {
    return "";
  }
};

const sendPaymentEvent = async ({
  transaction,
  booking = null,
  event,
  type,
  titleAr,
  titleEn,
  messageAr,
  messageEn,
  metadata = {},
  req = null,
  recipientEmail = "",
  recipientSnapshotRequired = false,
}) => {
  const email = await resolveEmail({
    transaction,
    booking,
    recipientEmail,
    recipientSnapshotRequired,
  });
  return sendNotificationChannels({
    payload: {
      user: transactionUser(transaction),
      booking: bookingId(booking, transaction),
      titleAr,
      titleEn,
      messageAr,
      messageEn,
      type,
      metadata: {
        paymentTransactionId: transaction._id,
        paymentReference: transaction.paymentReference || "",
        amount: transaction.amount,
        currency: transaction.currency || "SAR",
        ...metadata,
      },
      createdBy: req?.user?._id,
    },
    deduplicationBase: `payment:${transaction._id}:${event}`,
    email,
    req,
    deferExternalDelivery: true,
  });
};

export const sendPaymentReceivedNotification = async ({
  transaction,
  booking,
  req = null,
  recipientEmail,
}) => {
  const label = bookingLabel(booking, transaction);
  return sendPaymentEvent({
    transaction,
    booking,
    event: "received",
    type: NOTIFICATION_TYPES.PAYMENT_RECEIVED,
    titleAr: "تم استلام الدفعة",
    titleEn: "Payment Received",
    messageAr: `تم استلام دفعتك بنجاح وإكمال الحجز ${label}.`,
    messageEn: `Your payment was received and booking ${label} was completed successfully.`,
    req,
    recipientEmail,
    recipientSnapshotRequired: recipientEmail !== undefined,
  });
};

export const sendPaymentFailedNotification = async ({ transaction, recipientEmail = "", req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "failed",
    type: NOTIFICATION_TYPES.PAYMENT_FAILED,
    titleAr: "تعذر إتمام الدفع",
    titleEn: "Payment Failed",
    messageAr: "تعذر إتمام عملية الدفع. يمكنك المحاولة مرة أخرى.",
    messageEn: "The payment could not be completed. You can try again.",
    recipientEmail,
    req,
  });

export const sendPaidPendingBookingNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "paid_pending_booking",
    type: NOTIFICATION_TYPES.PAID_PENDING_BOOKING,
    titleAr: "جارٍ استكمال الحجز",
    titleEn: "Booking Is Being Completed",
    messageAr: "تم استلام الدفع وجارٍ استكمال حجزك. لا تحتاج إلى إعادة الدفع.",
    messageEn: "Your payment was received and your booking is being completed. You do not need to pay again.",
    req,
  });

export const sendBankTransferSubmittedNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "bank_transfer_submitted",
    type: NOTIFICATION_TYPES.BANK_TRANSFER_SUBMITTED,
    titleAr: "تم استلام إثبات التحويل",
    titleEn: "Bank Transfer Proof Received",
    messageAr: "تم استلام إثبات التحويل البنكي وسيتم مراجعته.",
    messageEn: "Your bank transfer proof was received and will be reviewed.",
    req,
  });

export const sendBankTransferApprovedNotification = async ({ transaction, booking, req = null }) =>
  sendPaymentEvent({
    transaction,
    booking,
    event: "bank_transfer_approved",
    type: NOTIFICATION_TYPES.BANK_TRANSFER_APPROVED,
    titleAr: "تم اعتماد التحويل البنكي",
    titleEn: "Bank Transfer Approved",
    messageAr: `تم اعتماد التحويل البنكي وإكمال الحجز ${bookingLabel(booking, transaction)}.`,
    messageEn: `Your bank transfer was approved and booking ${bookingLabel(booking, transaction)} was completed.`,
    req,
  });

export const sendBankTransferRejectedNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "bank_transfer_rejected",
    type: NOTIFICATION_TYPES.BANK_TRANSFER_REJECTED,
    titleAr: "تم رفض التحويل البنكي",
    titleEn: "Bank Transfer Rejected",
    messageAr: "تعذر اعتماد التحويل البنكي. يرجى مراجعة بيانات التحويل والمحاولة مرة أخرى.",
    messageEn: "The bank transfer could not be approved. Please review the transfer details and try again.",
    metadata: { rejectionReason: transaction.rejectionReason || "" },
    req,
  });

export const sendRefundPendingNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "refund_pending",
    type: NOTIFICATION_TYPES.REFUND_PENDING,
    titleAr: "طلب الاسترداد قيد المعالجة",
    titleEn: "Refund Is Processing",
    messageAr: "تم قبول طلب الاسترداد وهو قيد المعالجة لدى مزود الدفع.",
    messageEn: "Your refund request was accepted and is being processed by the payment provider.",
    req,
  });

export const sendRefundCompletedNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "refund_completed",
    type: NOTIFICATION_TYPES.REFUND_COMPLETED,
    titleAr: "تم استرداد الدفعة",
    titleEn: "Payment Refunded",
    messageAr: "تم إكمال استرداد الدفعة بنجاح.",
    messageEn: "Your payment refund was completed successfully.",
    req,
  });

export const sendPartialRefundCompletedNotification = async ({ transaction, req = null }) =>
  sendPaymentEvent({
    transaction,
    event: "partial_refund_completed",
    type: NOTIFICATION_TYPES.PARTIAL_REFUND_COMPLETED,
    titleAr: "تم الاسترداد الجزئي",
    titleEn: "Payment Partially Refunded",
    messageAr: "تم إكمال استرداد جزء من الدفعة بنجاح.",
    messageEn: "A partial refund of your payment was completed successfully.",
    req,
  });

// Credit reminders are persisted as normal in-app + deferred email records.
// They never collect funds, alter a debt, or perform SMTP in the recovery job.
export const sendCreditDebtReminderNotification = async ({
  transaction,
  booking = null,
  kind,
  dueDate,
  remainingAmount,
  reminderKey,
  req = null,
}) => {
  const overdue = kind === "overdue";
  const label = bookingLabel(booking, transaction);
  return sendPaymentEvent({
    transaction,
    booking,
    event: reminderKey,
    type: overdue ? NOTIFICATION_TYPES.CREDIT_OVERDUE : NOTIFICATION_TYPES.CREDIT_DUE_SOON,
    titleAr: overdue ? "مديونية متأخرة" : "موعد سداد قريب",
    titleEn: overdue ? "Credit payment overdue" : "Credit payment due soon",
    messageAr: overdue
      ? `يوجد رصيد مستحق قدره ${remainingAmount} ${transaction.currency || ""} للحجز ${label}. يرجى التواصل مع الإدارة.`
      : `موعد سداد الرصيد ${remainingAmount} ${transaction.currency || ""} للحجز ${label} هو ${new Date(dueDate).toLocaleDateString("ar-SA")}.`,
    messageEn: overdue
      ? `An outstanding balance of ${remainingAmount} ${transaction.currency || ""} is overdue for booking ${label}. Please contact the administrator.`
      : `The outstanding balance of ${remainingAmount} ${transaction.currency || ""} for booking ${label} is due on ${new Date(dueDate).toLocaleDateString("en-GB")}.`,
    metadata: { creditDueDate: dueDate, creditRemainingAmount: remainingAmount, creditReminderKind: kind },
    req,
  });
};

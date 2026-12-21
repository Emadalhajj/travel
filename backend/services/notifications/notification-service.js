import Notification from "../../models/notification-model.js";
import Joi from "joi";
import User from "../../models/user-model.js";
import Booking from "../../models/booking/booking-model.js";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUS,
  NOTIFICATION_TYPES,
} from "../../constants/notifications/notification-constants.js";
import { sendEmail } from "./email-service.js";
import { sendSMS } from "./sms-service.js";
import { sendWhatsApp } from "./whatsapp-service.js";
import {
  operationalLogger,
  safeErrorContext,
  sanitizeFailureReason,
} from "../../utils/operational-logger.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

export const NOTIFICATION_RETRY_LEASE_MS = 5 * 60 * 1000;

const ambiguousTransportCodes = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNABORTED",
  "ESOCKET",
  "EPIPE",
]);

const normalizeEmailSnapshot = (value) => String(value || "").trim().toLowerCase();
const notificationRecipientEmailSchema = Joi.string()
  .trim()
  .lowercase()
  .email({ tlds: { allow: false } })
  .max(254)
  .required();
const isValidEmailSnapshot = (value) => !notificationRecipientEmailSchema
  .validate(value)
  .error;

// A transport failure after the provider may have accepted DATA is not safe to
// retry automatically.  The record stays SENDING for explicit admin review.
export const isAmbiguousNotificationDeliveryError = (error) => {
  const code = String(error?.code || "").toUpperCase();
  const message = String(error?.message || "").toUpperCase();
  return ambiguousTransportCodes.has(code) ||
    /TIMED?\s*OUT|CONNECTION\s*(RESET|ABORTED)|SOCKET|EPIPE/.test(message);
};

export const buildNotificationRetryPolicy = ({
  status,
  retryClaimedAt,
  now = new Date(),
  retryLeaseMs = NOTIFICATION_RETRY_LEASE_MS,
}) => {
  if (status === NOTIFICATION_STATUS.FAILED) {
    return { retryEligible: true, retryAvailableAt: null };
  }
  if (status !== NOTIFICATION_STATUS.PENDING) {
    return { retryEligible: false, retryAvailableAt: null };
  }
  const claimedAt = retryClaimedAt ? new Date(retryClaimedAt) : null;
  if (!claimedAt || Number.isNaN(claimedAt.getTime())) {
    return { retryEligible: true, retryAvailableAt: null };
  }
  const retryAvailableAt = new Date(claimedAt.getTime() + retryLeaseMs);
  return retryAvailableAt <= now
    ? { retryEligible: true, retryAvailableAt: null }
    : { retryEligible: false, retryAvailableAt };
};

export const buildNotificationRetryFilter = ({
  notificationId,
  now = new Date(),
  retryLeaseMs = NOTIFICATION_RETRY_LEASE_MS,
  acknowledgePriorDelivery = false,
}) => ({
  _id: notificationId,
  isDeleted: false,
  channel: { $ne: NOTIFICATION_CHANNELS.DATABASE },
  $or: [
    { status: NOTIFICATION_STATUS.FAILED },
    {
      status: NOTIFICATION_STATUS.PENDING,
      retryClaimedAt: { $lte: new Date(now.getTime() - retryLeaseMs) },
    },
    {
      status: NOTIFICATION_STATUS.PENDING,
      retryClaimedAt: null,
    },
    ...(acknowledgePriorDelivery ? [{
      status: NOTIFICATION_STATUS.SENDING,
    }] : []),
  ],
});

const normalizeDeduplicationKey = (value) => {
  const key = String(value || "").trim();
  return key || null;
};

const buildNotificationDeliveryIntent = ({ event, eventId, recipientEmail = "", now = new Date() }) => ({
  event,
  eventId: String(eventId),
  deduplicationBase: event === "booking_confirmed"
    ? `booking:${eventId}:confirmed`
    : `payment:${eventId}:received`,
  recipientEmail: normalizeEmailSnapshot(recipientEmail),
  status: "pending",
  claimId: "",
  claimedAt: null,
  recordedAt: null,
  createdAt: now,
});

// These values are embedded with the durable state transition. They are not
// notifications themselves, so a crash before Notification.create is safely
// recoverable by the existing payment-recovery worker.
export const buildBookingConfirmedNotificationIntent = ({ bookingId, recipientEmail, now }) =>
  buildNotificationDeliveryIntent({
    event: "booking_confirmed",
    eventId: bookingId,
    recipientEmail,
    now,
  });

export const buildPaymentReceivedNotificationIntent = ({ transactionId, recipientEmail, now }) =>
  buildNotificationDeliveryIntent({
    event: "payment_received",
    eventId: transactionId,
    recipientEmail,
    now,
  });

export const createNotificationServiceLayer = ({
  NotificationModel = Notification,
  emailAdapter = sendEmail,
  smsAdapter = sendSMS,
  whatsappAdapter = sendWhatsApp,
  UserModel = User,
  BookingModel = Booking,
  now = () => new Date(),
  retryLeaseMs = NOTIFICATION_RETRY_LEASE_MS,
  auditAdapter = createAuditLog,
} = {}) => {
  const resolveNotificationRecipient = async (notification) => {
    const userId = notification.user?._id || notification.user;
    const bookingId = notification.booking?._id || notification.booking;
    const user = userId
      ? await UserModel.findById(userId).select("email phone whatsapp").lean()
      : null;
    const hasRequiredUserRecipient =
      (notification.channel === NOTIFICATION_CHANNELS.EMAIL && user?.email) ||
      (notification.channel === NOTIFICATION_CHANNELS.SMS && user?.phone) ||
      (notification.channel === NOTIFICATION_CHANNELS.WHATSAPP && (user?.whatsapp || user?.phone));
    const booking = bookingId && !hasRequiredUserRecipient
      ? await BookingModel.findById(bookingId)
        .select("customer.email customer.phone customer.whatsapp")
        .lean()
      : null;
    return {
      // Deferred mail has an immutable recipient snapshot.  Do not let a
      // profile update redirect a payment notification after it was queued.
      email: notification.delivery?.recipientEmail || user?.email || booking?.customer?.email || "",
      phone: user?.phone || booking?.customer?.phone || "",
      whatsapp: user?.whatsapp || user?.phone || booking?.customer?.whatsapp || booking?.customer?.phone || "",
    };
  };

  const deliverExternalNotification = async ({ notification, recipient }) => {
    if (notification.channel === NOTIFICATION_CHANNELS.EMAIL) {
      await emailAdapter({ to: recipient.email, subject: notification.titleAr || notification.titleEn, text: notification.messageAr || notification.messageEn });
    } else if (notification.channel === NOTIFICATION_CHANNELS.SMS) {
      await smsAdapter({ to: recipient.phone, message: notification.messageAr || notification.messageEn });
    } else if (notification.channel === NOTIFICATION_CHANNELS.WHATSAPP) {
      await whatsappAdapter({ to: recipient.whatsapp || recipient.phone, message: notification.messageAr || notification.messageEn });
    }
  };
  const createRecord = async ({
    user,
    booking,
    titleAr = "",
    titleEn = "",
    messageAr,
    messageEn,
    channel = NOTIFICATION_CHANNELS.DATABASE,
    type = NOTIFICATION_TYPES.GENERAL,
    metadata = {},
    createdBy,
    deduplicationKey = null,
    delivery = null,
    session = null,
  }) => {
    const normalizedKey = normalizeDeduplicationKey(deduplicationKey);
    const deferredEmail = channel === NOTIFICATION_CHANNELS.EMAIL && Boolean(delivery?.deferred);
    const recipientEmail = normalizeEmailSnapshot(
      delivery?.recipientEmail,
    );
    const recipientInvalid = deferredEmail && !isValidEmailSnapshot(recipientEmail);
    const payload = {
      user,
      booking,
      titleAr,
      titleEn,
      messageAr,
      messageEn,
      channel,
      type,
      metadata,
      createdBy,
      deduplicationKey: normalizedKey,
      status:
        channel === NOTIFICATION_CHANNELS.DATABASE
          ? NOTIFICATION_STATUS.SENT
          : recipientInvalid
            ? NOTIFICATION_STATUS.FAILED
          : NOTIFICATION_STATUS.PENDING,
      sentAt:
        channel === NOTIFICATION_CHANNELS.DATABASE
          ? now()
          : undefined,
      retryClaimedAt:
        channel === NOTIFICATION_CHANNELS.DATABASE
          ? null
          : deferredEmail
            ? null
            : now(),
      ...(recipientInvalid ? { failedReason: "Notification recipient email is unavailable" } : {}),
      ...(deferredEmail ? {
        delivery: {
          deferred: true,
          recipientEmail,
          claimedAt: null,
          attemptCount: 0,
        },
      } : {}),
    };

    try {
      if (session && normalizedKey) {
        const existing = await NotificationModel.findOne({ deduplicationKey: normalizedKey }).session(session);
        if (existing) return { notification: existing, created: false };
      }
      const created = session ? (await NotificationModel.create([payload], { session }))[0] : await NotificationModel.create(payload);
      return {
        notification: created,
        created: true,
      };
    } catch (error) {
      if (error?.code !== 11000 || !normalizedKey || session) throw error;
      const existing = await NotificationModel.findOne({
        deduplicationKey: normalizedKey,
      });
      if (!existing) throw error;
      return { notification: existing, created: false };
    }
  };

  const createNotification = async (input) =>
    (await createRecord(input)).notification;

  const sendNotification = async (input) => {
    const channel = input.channel || NOTIFICATION_CHANNELS.DATABASE;
    const { notification, created } = await createRecord({ ...input, channel });

    // Deduplication also prevents sending an external channel twice.
    if (!created || channel === NOTIFICATION_CHANNELS.DATABASE) {
      return notification;
    }

    try {
      if (channel === NOTIFICATION_CHANNELS.EMAIL) {
        const useArabic = input.language !== "en";
        await emailAdapter({
          to: input.recipient?.email,
          subject: useArabic
            ? input.titleAr || input.titleEn
            : input.titleEn || input.titleAr,
          text: useArabic
            ? input.messageAr || input.messageEn
            : input.messageEn || input.messageAr,
        });
      } else if (channel === NOTIFICATION_CHANNELS.SMS) {
        await smsAdapter({
          to: input.recipient?.phone,
          message: input.messageAr || input.messageEn,
        });
      } else if (channel === NOTIFICATION_CHANNELS.WHATSAPP) {
        await whatsappAdapter({
          to: input.recipient?.whatsapp || input.recipient?.phone,
          message: input.messageAr || input.messageEn,
        });
      }

      notification.status = NOTIFICATION_STATUS.SENT;
      notification.sentAt = now();
      notification.retryClaimedAt = null;
      await notification.save();
    } catch (error) {
      notification.status = NOTIFICATION_STATUS.FAILED;
      notification.failedReason = sanitizeFailureReason(
        error?.message,
        "Notification delivery failed",
      );
      notification.retryClaimedAt = null;
      await notification.save();
    }

    return notification;
  };

  const claimAndDeliverDeferredEmail = async ({ notificationId }) => {
    const claimedAt = now();
    const claimQuery = NotificationModel.findOneAndUpdate(
      {
        _id: notificationId,
        isDeleted: false,
        channel: NOTIFICATION_CHANNELS.EMAIL,
        status: NOTIFICATION_STATUS.PENDING,
        "delivery.deferred": true,
      },
      {
        $set: {
          status: NOTIFICATION_STATUS.SENDING,
          retryClaimedAt: claimedAt,
          "delivery.claimedAt": claimedAt,
        },
        $inc: { "delivery.attemptCount": 1 },
      },
      { new: true },
    );
    const notification = typeof claimQuery?.select === "function"
      // `delivery.recipientEmail` is intentionally `select: false`. Selecting
      // the parent path is not sufficient in Mongoose for that nested private
      // field, so opt it in explicitly for this internal delivery worker only.
      ? await claimQuery.select("+delivery.recipientEmail")
      : await claimQuery;

    if (!notification) return { status: "skipped", notification: null };

    const recipient = await resolveNotificationRecipient(notification);
    if (!isValidEmailSnapshot(recipient.email)) {
      const failed = await NotificationModel.findOneAndUpdate(
        { _id: notification._id, status: NOTIFICATION_STATUS.SENDING, "delivery.claimedAt": claimedAt },
        { $set: { status: NOTIFICATION_STATUS.FAILED, failedReason: "Notification recipient email is unavailable" } },
        { new: true },
      );
      return { status: failed ? "failed" : "sending", notification: failed || notification };
    }

    try {
      await deliverExternalNotification({ notification, recipient });
      // If this write fails after SMTP success, leave SENDING.  A subsequent
      // worker must never repeat an outcome that may already be delivered.
      const sent = await NotificationModel.findOneAndUpdate(
        { _id: notification._id, status: NOTIFICATION_STATUS.SENDING, "delivery.claimedAt": claimedAt },
        {
          $set: { status: NOTIFICATION_STATUS.SENT, sentAt: now() },
          $unset: { retryClaimedAt: 1 },
        },
        { new: true },
      );
      return sent
        ? { status: "sent", notification: sent }
        : { status: "sending", notification };
    } catch (error) {
      if (isAmbiguousNotificationDeliveryError(error)) {
        return { status: "sending", notification };
      }
      const failed = await NotificationModel.findOneAndUpdate(
        { _id: notification._id, status: NOTIFICATION_STATUS.SENDING, "delivery.claimedAt": claimedAt },
        {
          $set: {
            status: NOTIFICATION_STATUS.FAILED,
            failedReason: sanitizeFailureReason(error?.message, "Notification delivery failed"),
          },
          $unset: { retryClaimedAt: 1 },
        },
        { new: true },
      );
      return { status: failed ? "failed" : "sending", notification: failed || notification };
    }
  };

  const markNotificationAsRead = async ({ notification }) => {
    notification.isRead = true;
    notification.readAt = now();
    await notification.save();
    return notification;
  };

  const getUnreadCount = ({ userId }) => NotificationModel.countDocuments({
    user: userId,
    channel: NOTIFICATION_CHANNELS.DATABASE,
    isRead: false,
    isDeleted: false,
  });

  const markAllNotificationsAsRead = async ({ userId }) => {
    const readAt = now();
    const result = await NotificationModel.updateMany(
      { user: userId, channel: NOTIFICATION_CHANNELS.DATABASE, isRead: false, isDeleted: false },
      { $set: { isRead: true, readAt } },
    );
    return { modifiedCount: result.modifiedCount || 0, readAt };
  };

  const auditRetry = async ({ notification, requestedBy, req, result, acknowledgedPriorDelivery = false }) => {
    try {
      await auditAdapter({
        req: req || (requestedBy ? { user: { _id: requestedBy } } : null),
        action: AUDIT_ACTIONS.UPDATE,
        entity: AUDIT_ENTITIES.NOTIFICATION,
        entityId: notification._id,
        after: {
          channel: notification.channel,
          status: notification.status,
          retryAttempts: notification.retryAttempts,
        },
        metadata: { operation: "retry", result, acknowledgedPriorDelivery },
      });
    } catch (error) {
      operationalLogger.error(
        "notification_retry_audit_failed",
        safeErrorContext(error, {
          operation: "notification_retry_audit",
        }),
      );
    }
  };

  const retryNotification = async ({ notificationId, requestedBy = null, req = null, acknowledgePriorDelivery = false }) => {
    // Delivery is at-least-once after a stale claim: a provider may have accepted
    // the message immediately before the process stopped recording SENT.
    const claimedAt = now();
    const retryQuery = NotificationModel.findOneAndUpdate(
      buildNotificationRetryFilter({ notificationId, now: claimedAt, retryLeaseMs, acknowledgePriorDelivery }),
      {
        $set: {
          status: NOTIFICATION_STATUS.PENDING,
          retryClaimedAt: claimedAt,
          retryClaimedBy: requestedBy,
          ...(acknowledgePriorDelivery
            ? { "delivery.manualResendAcknowledgedAt": claimedAt }
            : {}),
        },
        $unset: { failedReason: 1 },
        $inc: { retryAttempts: 1 },
      },
      { new: true },
    );
    // A manual retry must retain the original approved recipient as well;
    // never silently redirect a persisted delivery to a changed profile email.
    const notification = typeof retryQuery?.select === "function"
      ? await retryQuery.select("+delivery.recipientEmail")
      : await retryQuery;
    if (!notification) {
      const error = new Error("Only failed external notifications can be retried");
      error.code = "NOTIFICATION_NOT_RETRYABLE";
      throw error;
    }
    try {
      const recipient = await resolveNotificationRecipient(notification);
      await deliverExternalNotification({ notification, recipient });
      notification.status = NOTIFICATION_STATUS.SENT;
      notification.sentAt = now();
      notification.failedReason = "";
      notification.retryClaimedAt = null;
      notification.retryClaimedBy = null;
    } catch (error) {
      notification.status = NOTIFICATION_STATUS.FAILED;
      notification.failedReason = sanitizeFailureReason(
        error?.message,
        "Notification delivery failed",
      );
      notification.retryClaimedAt = null;
      notification.retryClaimedBy = null;
    }
    await notification.save();
    await auditRetry({
      notification,
      requestedBy,
      req,
      result: notification.status,
      acknowledgedPriorDelivery: acknowledgePriorDelivery,
    });
    return notification;
  };

  return {
    createNotification,
    sendNotification,
    markNotificationAsRead,
    getUnreadCount,
    markAllNotificationsAsRead,
    retryNotification,
    claimAndDeliverDeferredEmail,
  };
};

const notificationServices = createNotificationServiceLayer();

export const createNotification = notificationServices.createNotification;
export const createNotificationBestEffort = async (input) => {
  try {
    return await notificationServices.createNotification(input);
  } catch (error) {
    operationalLogger.error("notification_record_persistence_failed", safeErrorContext(error, {
      operation: "notification_create",
      bookingId: input?.booking,
      paymentTransactionId: input?.metadata?.paymentTransactionId,
    }));
    return null;
  }
};
export const sendNotification = notificationServices.sendNotification;
export const markNotificationAsRead = notificationServices.markNotificationAsRead;
export const getUnreadCount = notificationServices.getUnreadCount;
export const markAllNotificationsAsRead = notificationServices.markAllNotificationsAsRead;
export const retryNotificationService = notificationServices.retryNotification;
export const claimAndDeliverDeferredNotificationService =
  notificationServices.claimAndDeliverDeferredEmail;

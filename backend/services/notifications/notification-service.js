import Notification from "../../models/notification-model.js";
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
  ],
});

const normalizeDeduplicationKey = (value) => {
  const key = String(value || "").trim();
  return key || null;
};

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
      email: user?.email || booking?.customer?.email || "",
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
  }) => {
    const normalizedKey = normalizeDeduplicationKey(deduplicationKey);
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
          : NOTIFICATION_STATUS.PENDING,
      sentAt:
        channel === NOTIFICATION_CHANNELS.DATABASE
          ? now()
          : undefined,
      retryClaimedAt:
        channel === NOTIFICATION_CHANNELS.DATABASE
          ? null
          : now(),
    };

    try {
      return {
        notification: await NotificationModel.create(payload),
        created: true,
      };
    } catch (error) {
      if (error?.code !== 11000 || !normalizedKey) throw error;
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

  const auditRetry = async ({ notification, requestedBy, req, result }) => {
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
        metadata: { operation: "retry", result },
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

  const retryNotification = async ({ notificationId, requestedBy = null, req = null }) => {
    // Delivery is at-least-once after a stale claim: a provider may have accepted
    // the message immediately before the process stopped recording SENT.
    const claimedAt = now();
    const notification = await NotificationModel.findOneAndUpdate(
      buildNotificationRetryFilter({ notificationId, now: claimedAt, retryLeaseMs }),
      {
        $set: {
          status: NOTIFICATION_STATUS.PENDING,
          retryClaimedAt: claimedAt,
          retryClaimedBy: requestedBy,
        },
        $unset: { failedReason: 1 },
        $inc: { retryAttempts: 1 },
      },
      { new: true },
    );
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

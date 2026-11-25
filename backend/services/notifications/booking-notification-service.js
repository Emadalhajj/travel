// services/notifications/booking-notification-service.js

/*
=====================================================
Booking Notification Service
=====================================================

هذا الملف يحتوي إشعارات جاهزة خاصة بالحجوزات.

بدلاً من كتابة نص الإشعار في كل Controller،
نكتبها هنا مرة واحدة.

الاستخدام:
-----------------------------------------------------
await sendBookingCreatedNotification(...)
await sendBookingConfirmedNotification(...)
=====================================================
*/

import { sendNotificationChannels } from "./notification-channel-service.js";
import { createNotificationBestEffort } from "./notification-service.js";
import User from "../../models/user-model.js";
import { ADMIN_ROLES } from "../../constants/auth/roles.js";
import { NOTIFICATION_TYPES } from "../../constants/notifications/notification-constants.js";

const notifyActiveAdmins = async ({
  booking,
  event,
  titleAr,
  titleEn,
  messageAr,
  messageEn,
  req,
}) => {
  const admins = await User.find({ role: { $in: ADMIN_ROLES }, isActive: true })
    .select("_id")
    .lean();
  await Promise.all(
    admins.map((admin) =>
      createNotificationBestEffort({
        user: admin._id,
        booking: booking._id,
        titleAr,
        titleEn,
        messageAr,
        messageEn,
        type:
          event === "created"
            ? NOTIFICATION_TYPES.BOOKING_CREATED
            : NOTIFICATION_TYPES.GENERAL,
        channel: "database",
        metadata: {
          bookingNumber: booking.bookingNumber,
          operationalEvent: event,
        },
        createdBy: req?.user?._id || booking.user,
        deduplicationKey: `booking:${booking._id}:${event}:admin:${admin._id}`,
      }),
    ),
  );
};

const sendBookingEvent = ({ booking, user, req, event, payload, recipientEmail = "", deferExternalDelivery = true }) =>
  sendNotificationChannels({
    payload,
    deduplicationBase: `booking:${booking._id}:${event}`,
    email: recipientEmail || booking.customer?.email || user?.email || "",
    req,
    deferExternalDelivery,
  });

export const sendBookingCreatedNotification = async ({
  booking,
  user,
  req = null,
}) => {
  return sendBookingEvent({
    booking,
    user,
    req,
    event: "created",
    payload: {
      user: user?._id || booking.user,
      booking: booking._id,

      titleAr: "تم إنشاء الحجز",
      titleEn: "Booking Created",

      messageAr: `تم إنشاء الحجز رقم ${booking.bookingNumber} بنجاح.`,
      messageEn: `Booking ${booking.bookingNumber} has been created successfully.`,

      type: NOTIFICATION_TYPES.BOOKING_CREATED,

      metadata: {
        bookingNumber: booking.bookingNumber,
        totalPrice: booking.pricing?.total ?? booking.pricing?.totalPrice,
        bookingStatus: booking.bookingStatus,
      },

      createdBy: req?.user?._id,
    },
  });
};

export const sendBookingConfirmedNotification = async ({
  booking,
  user,
  req = null,
  recipientEmail = "",
}) => {
  return sendBookingEvent({
    booking,
    user,
    req,
    event: "confirmed",
    payload: {
      user: user?._id || booking.user,
      booking: booking._id,

      titleAr: "تم تأكيد الحجز",
      titleEn: "Booking Confirmed",

      messageAr: `تم تأكيد الحجز رقم ${booking.bookingNumber}.`,
      messageEn: `Booking ${booking.bookingNumber} has been confirmed.`,

      type: NOTIFICATION_TYPES.BOOKING_CONFIRMED,

      metadata: {
        bookingNumber: booking.bookingNumber,
        confirmedAt: booking.confirmedAt,
      },

      createdBy: req?.user?._id,
    },
    recipientEmail,
  });
};

export const sendBookingCancelledNotification = async ({
  booking,
  user,
  req = null,
}) => {
  return sendBookingEvent({
    booking,
    user,
    req,
    event: "cancelled",
    payload: {
      user: user?._id || booking.user,
      booking: booking._id,

      titleAr: "تم إلغاء الحجز",
      titleEn: "Booking Cancelled",

      messageAr: `تم إلغاء الحجز رقم ${booking.bookingNumber}.`,
      messageEn: `Booking ${booking.bookingNumber} has been cancelled.`,

      type: NOTIFICATION_TYPES.BOOKING_CANCELLED,

      metadata: {
        bookingNumber: booking.bookingNumber,
        cancelledAt: booking.cancelledAt,
      },

      createdBy: req?.user?._id,
    },
  });
};

export const sendInitialBookingNotification = async ({
  booking,
  user,
  req = null,
}) => {
  const adminNotification = notifyActiveAdmins({
    booking,
    event: "created",
    titleAr: "حجز جديد",
    titleEn: "New booking",
    messageAr: `تم إنشاء الحجز ${booking.bookingNumber} ويحتاج إلى المتابعة.`,
    messageEn: `Booking ${booking.bookingNumber} was created and requires follow-up.`,
    req,
  });
  if (String(booking?.bookingStatus || "").toLowerCase() === "confirmed") {
    const customerNotification = await sendBookingConfirmedNotification({
      booking,
      user,
      req,
    });
    await adminNotification;
    return customerNotification;
  }
  const customerNotification = await sendBookingCreatedNotification({
    booking,
    user,
    req,
  });
  await adminNotification;
  return customerNotification;
};

export const sendCancellationRequestedNotification = async ({
  booking,
  req = null,
}) =>
  notifyActiveAdmins({
    booking,
    event: "cancellation_requested",
    titleAr: "طلب إلغاء جديد",
    titleEn: "New cancellation request",
    messageAr: `طلب العميل إلغاء الحجز ${booking.bookingNumber} ويحتاج إلى المراجعة.`,
    messageEn: `The customer requested cancellation of booking ${booking.bookingNumber}; review is required.`,
    req,
  });

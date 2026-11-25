// models/notification-model.js

/*
=====================================================
Notification Model
=====================================================

هذا الموديل مسؤول عن حفظ كل إشعار في قاعدة البيانات.

لماذا نحفظ الإشعارات؟
-----------------------------------------------------
1- حتى تظهر للمستخدم داخل لوحة "إشعاراتي".
2- حتى يعرف الأدمن هل تم إرسال الإشعار أم فشل.
3- حتى يمكن إعادة المحاولة لاحقاً.
4- حتى يكون لديك سجل كامل لكل إشعار.

أنواع القنوات:
-----------------------------------------------------
database  => إشعار داخل النظام
email     => بريد إلكتروني
sms       => رسالة SMS
whatsapp  => واتساب
=====================================================
*/

import mongoose from "mongoose";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_CHANNEL_VALUES,
  NOTIFICATION_STATUS,
  NOTIFICATION_STATUS_VALUES,
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_VALUES,
} from "../constants/notifications/notification-constants.js";

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },

    booking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      index: true,
    },

    titleAr: {
      type: String,
      default: "",
      trim: true,
    },

    titleEn: {
      type: String,
      default: "",
      trim: true,
    },

    messageAr: {
      type: String,
      required: true,
    },

    messageEn: {
      type: String,
      required: true,
    },

    channel: {
      type: String,
      enum: NOTIFICATION_CHANNEL_VALUES,
      default: NOTIFICATION_CHANNELS.DATABASE,
    },

    type: {
      type: String,
      enum: NOTIFICATION_TYPE_VALUES,
      default: NOTIFICATION_TYPES.GENERAL,
    },

    status: {
      type: String,
      enum: NOTIFICATION_STATUS_VALUES,
      default: NOTIFICATION_STATUS.PENDING,
    },

    deduplicationKey: {
      type: String,
      default: null,
      trim: true,
    },

    isRead: {
      type: Boolean,
      default: false,
    },

    readAt: Date,

    sentAt: Date,

    failedReason: {
      type: String,
      default: "",
    },

    retryClaimedAt: {
      type: Date,
      default: null,
    },

    retryClaimedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    retryAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Delivery data is private operational data.  New deferred deliveries
    // snapshot the intended recipient so a later profile edit cannot change
    // who receives a payment/booking notification.
    delivery: {
      deferred: { type: Boolean, default: false, index: true },
      recipientEmail: { type: String, default: "", trim: true, lowercase: true, select: false },
      claimedAt: { type: Date, default: null },
      attemptCount: { type: Number, default: 0, min: 0 },
      manualResendAcknowledgedAt: { type: Date, default: null },
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    /*
        Soft Delete
        لا نحذف الفاوتشر نهائيًا من قاعدة البيانات.
        */
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    deletedAt: {
      type: Date,
      default: null,
    },

    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

notificationSchema.index({
  user: 1,
  isRead: 1,
  createdAt: -1,
});

notificationSchema.index({
  user: 1,
  channel: 1,
  isRead: 1,
  isDeleted: 1,
  createdAt: -1,
});

notificationSchema.index(
  { deduplicationKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      deduplicationKey: { $type: "string" },
    },
    name: "unique_notification_deduplication_key",
  },
);

notificationSchema.index({
  booking: 1,
  createdAt: -1,
});

notificationSchema.index({
  status: 1,
  retryClaimedAt: 1,
  isDeleted: 1,
});

// The payment-recovery worker only reads newly-created deferred email rows.
// Historical pending notifications do not have delivery.deferred=true and are
// intentionally excluded from automatic delivery.
notificationSchema.index({
  channel: 1,
  status: 1,
  "delivery.deferred": 1,
  isDeleted: 1,
  _id: 1,
});

export default mongoose.model("Notification", notificationSchema);

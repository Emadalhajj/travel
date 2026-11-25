import mongoose from "mongoose";
import crypto from "node:crypto";
import Joi from "joi";

import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import AppError from "../../utils/AppError.js";
import { sendEmail } from "../notifications/email-service.js";
import { sendWhatsApp } from "../notifications/whatsapp-service.js";
import { createNotificationBestEffort } from "../notifications/notification-service.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { NOTIFICATION_TYPES } from "../../constants/notifications/notification-constants.js";
import {
  operationalLogger,
  safeErrorContext,
  sanitizeFailureReason,
} from "../../utils/operational-logger.js";
import { resolveServiceDocumentStorageFile } from "./service-document-storage-service.js";

const DOCUMENT_TYPES = new Set(["ticket", "visa", "voucher", "confirmation", "other"]);
const DELIVERY_CHANNELS = new Set(["email", "whatsapp"]);
const confirmationEmailSchema = Joi.string()
  .trim()
  .lowercase()
  .email({ tlds: { allow: false } })
  .max(254);

const asBoolean = (value) => value === true || String(value).toLowerCase() === "true";
export const serializeServiceDocument = (document) => ({
  id: document._id,
  documentType: document.documentType,
  titleAr: document.titleAr || "",
  titleEn: document.titleEn || "",
  note: document.note || "",
  originalName: document.originalName,
  url: document.url,
  mimeType: document.mimeType || "",
  size: document.size || 0,
  uploadedAt: document.uploadedAt,
  delivery: document.delivery,
});

export const registerGeneratedServiceDocumentService = async ({
  booking,
  documentType,
  originalName,
  storageName,
  mimeType = "application/pdf",
  size = 0,
  titleAr = "",
  titleEn = "",
  note = "",
  userId = null,
  claimFilter = null,
  completionUpdate = null,
}) => {
  const existing = booking.serviceDocuments?.find(
    (document) => document.documentType === documentType,
  );
  if (existing) return existing;

  const documentId = new mongoose.Types.ObjectId();
  const generatedDocument = {
    _id: documentId,
    documentType,
    titleAr,
    titleEn,
    note,
    originalName,
    storageName,
    url: `/api/private-files/service-documents/${booking._id}/${documentId}`,
    mimeType,
    size,
    uploadedAt: new Date(),
    uploadedBy: userId,
  };
  const updated = await Booking.findOneAndUpdate(
    {
      _id: booking._id,
      isDeleted: false,
      serviceDocuments: { $not: { $elemMatch: { documentType } } },
      ...(claimFilter || {}),
    },
    {
      $push: { serviceDocuments: generatedDocument },
      ...(completionUpdate || {}),
    },
    { new: true, runValidators: true },
  );
  const stored = updated?.serviceDocuments?.find(
    (document) => String(document._id) === String(documentId),
  );
  if (stored) return stored;

  const latest = await Booking.findOne({
    _id: booking._id,
    isDeleted: false,
    "serviceDocuments.documentType": documentType,
  }).select("serviceDocuments");
  return latest?.serviceDocuments?.find(
    (document) => document.documentType === documentType,
  ) || null;
};

const resolveWhatsAppRecipient = (booking) =>
  booking.customer?.whatsapp ||
  booking.pilgrims?.find((traveler) => traveler.whatsapp)?.whatsapp ||
  booking.customer?.phone ||
  "";

const documentAttachment = async (document, resolveStored) => {
  const file = await resolveStored({ storageName: document.storageName });
  return {
    filename: document.originalName,
    path: file.filePath,
    contentType: document.mimeType || undefined,
  };
};

const emailFailureMayBeAmbiguous = (error) => {
  const code = String(error?.code || "").toUpperCase();
  const message = String(error?.message || "").toLowerCase();
  return ["ETIMEDOUT", "ECONNRESET", "ECONNABORTED", "ESOCKET", "EPIPE"].includes(code) ||
    /timeout|timed out|connection reset|socket|connection aborted/.test(message);
};

export const deliverServiceDocuments = async ({
  booking,
  documents,
  channels,
  emailAdapter = sendEmail,
  whatsappAdapter = sendWhatsApp,
  emailContent = null,
  resolveStored = resolveServiceDocumentStorageFile,
}) => {
  const results = {};
  const loadAttachments = () => Promise.all(
    documents.map((document) => documentAttachment(document, resolveStored)),
  );
  const titleAr = `مستندات الحجز ${booking.bookingNumber}`;
  const titleEn = `Documents for booking ${booking.bookingNumber}`;
  const messageAr = `تم إنجاز مستندات الحجز ${booking.bookingNumber} وإرفاقها لك.`;
  const messageEn = `The completed documents for booking ${booking.bookingNumber} are attached.`;

  if (channels.includes("email")) {
    try {
      const recipient = booking.customer?.email;
      if (!recipient) throw new Error("Customer email is missing");
      const attachments = await loadAttachments();
      await emailAdapter({
        to: recipient,
        subject: emailContent?.subject || titleAr,
        text: emailContent?.text || `${messageAr}\n${messageEn}`,
        attachments,
      });
      results.email = { status: "sent", sentAt: new Date(), error: "" };
    } catch (error) {
      results.email = {
        // SMTP may have accepted the message before a transport timeout. Do
        // not make that outcome eligible for an automatic retry.
        status: emailFailureMayBeAmbiguous(error) ? "sending" : "failed",
        sentAt: null,
        error: sanitizeFailureReason(error?.message, "Email delivery failed"),
      };
    }
  }
  if (channels.includes("whatsapp")) {
    try {
      const recipient = resolveWhatsAppRecipient(booking);
      if (!recipient) throw new Error("Customer WhatsApp number is missing");
      const attachments = await loadAttachments();
      await whatsappAdapter({ to: recipient, message: messageAr, documents: attachments });
      results.whatsapp = { status: "sent", sentAt: new Date(), error: "" };
    } catch (error) {
      results.whatsapp = {
        status: "failed",
        sentAt: null,
        error: sanitizeFailureReason(error?.message, "WhatsApp delivery failed"),
      };
    }
  }
  return results;
};

export const buildConfirmationEmailContent = ({
  booking,
  locale = "ar",
  frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000",
}) => {
  const isArabic = String(locale).toLowerCase().startsWith("ar");
  const bookingUrl = `${String(frontendUrl).replace(/\/$/, "")}/booking/${booking._id}`;
  return isArabic
    ? {
        subject: `تأكيد الحجز ${booking.bookingNumber}`,
        text: `تم تأكيد حجزك رقم ${booking.bookingNumber}.\nأرفقنا مستند التأكيد الرسمي. يمكنك الرجوع إليه وتحميله بأمان من حجوزاتي:\n${bookingUrl}`,
      }
    : {
        subject: `Booking confirmation ${booking.bookingNumber}`,
        text: `Your booking ${booking.bookingNumber} has been confirmed. The official confirmation document is attached and remains available securely in My Bookings:\n${bookingUrl}`,
      };
};

const confirmedBookingFilter = ({ bookingId, documentId, eligibleStatuses }) => ({
  _id: bookingId,
  isDeleted: false,
  bookingStatus: "confirmed",
  confirmedAt: { $type: "date" },
  serviceDocuments: {
    $elemMatch: {
      _id: documentId,
      documentType: "confirmation",
      $or: [
        { "delivery.email.status": { $in: eligibleStatuses } },
        { "delivery.email.status": { $exists: false } },
      ],
    },
  },
});

/**
 * Claims then sends a confirmation PDF. A claim is never reclaimed
 * automatically once the provider may have accepted the email: that outcome is
 * deliberately left for an authorized manual resend rather than risking a
 * blind duplicate.
 */
export const deliverBookingConfirmationDocumentEmail = async ({
  bookingId,
  documentId,
  locale = "ar",
  dependencies = {},
}) => {
  const BookingModel = dependencies.BookingModel || Booking;
  const deliverDocuments = dependencies.deliverDocuments || deliverServiceDocuments;
  const now = dependencies.now || (() => new Date());
  const logger = dependencies.logger || operationalLogger;
  const candidate = await BookingModel.findOne(
    confirmedBookingFilter({ bookingId, documentId, eligibleStatuses: ["not_requested"] }),
  ).select("customer.email serviceDocuments").lean();
  const recipient = String(candidate?.customer?.email || "").trim();
  if (confirmationEmailSchema.validate(recipient).error) {
    return { skipped: true, reason: "CONFIRMATION_EMAIL_RECIPIENT_INVALID" };
  }
  const emailClaimId = crypto.randomUUID();
  const claimedAt = now();

  const claimedBooking = await BookingModel.findOneAndUpdate(
    confirmedBookingFilter({
      bookingId,
      documentId,
      eligibleStatuses: ["not_requested"],
    }),
    {
      $set: {
        "serviceDocuments.$.delivery.email.status": "sending",
        "serviceDocuments.$.delivery.email.claimedAt": claimedAt,
        "serviceDocuments.$.delivery.email.claimId": emailClaimId,
        "serviceDocuments.$.delivery.email.error": "",
        "serviceDocuments.$.delivery.email.deliveryType": "automatic",
      },
      $inc: { "serviceDocuments.$.delivery.email.attempts": 1 },
    },
    { new: true, runValidators: true },
  );

  if (!claimedBooking) {
    const current = await BookingModel.findOne({ _id: bookingId, isDeleted: false })
      .select("bookingStatus confirmedAt serviceDocuments");
    const document = current?.serviceDocuments?.find(
      (item) => String(item._id) === String(documentId) && item.documentType === "confirmation",
    );
    const status = document?.delivery?.email?.status;
    return {
      skipped: true,
      reason: status === "sent"
        ? "ALREADY_SENT"
        : status === "sending"
          ? "DELIVERY_OUTCOME_UNCERTAIN"
          : "CONFIRMATION_DOCUMENT_UNAVAILABLE",
    };
  }

  const document = claimedBooking.serviceDocuments?.find(
    (item) => String(item._id) === String(documentId) && item.documentType === "confirmation",
  );
  if (!document) {
    return { skipped: true, reason: "CONFIRMATION_DOCUMENT_UNAVAILABLE" };
  }

  let outcome;
  try {
    const result = await deliverDocuments({
      booking: claimedBooking,
      documents: [document],
      channels: ["email"],
      emailContent: buildConfirmationEmailContent({ booking: claimedBooking, locale }),
      ...(dependencies.deliveryDependencies || {}),
    });
    outcome = result?.email || {
      status: "failed",
      sentAt: null,
      error: "Email delivery did not return a result",
    };
  } catch (error) {
    outcome = {
      status: "failed",
      sentAt: null,
      error: sanitizeFailureReason(error?.message, "Email delivery failed"),
    };
  }

  const status = outcome.status === "sent"
    ? "sent"
    : outcome.status === "sending"
      ? "sending"
      : "failed";
  const keepsUncertainClaim = status === "sending";
  const completed = await BookingModel.findOneAndUpdate(
    {
      _id: bookingId,
      isDeleted: false,
      serviceDocuments: {
        $elemMatch: {
          _id: documentId,
          documentType: "confirmation",
          "delivery.email.status": "sending",
          "delivery.email.claimId": emailClaimId,
        },
      },
    },
    {
      $set: {
        "serviceDocuments.$.delivery.email.status": status,
        "serviceDocuments.$.delivery.email.sentAt": status === "sent" ? outcome.sentAt || now() : null,
        "serviceDocuments.$.delivery.email.error": status === "sent"
          ? ""
          : sanitizeFailureReason(outcome.error, "Email delivery failed"),
        "serviceDocuments.$.delivery.email.claimedAt": keepsUncertainClaim ? claimedAt : null,
        "serviceDocuments.$.delivery.email.claimId": keepsUncertainClaim ? emailClaimId : "",
        "serviceDocuments.$.delivery.email.deliveryType": "automatic",
      },
    },
    { new: true, runValidators: true },
  );

  if (!completed) {
    logger.error("booking_confirmation_email_delivery_outcome_unrecorded", safeErrorContext(
      new Error("Email provider outcome could not be recorded"),
      { bookingId, operation: "booking_confirmation_email_delivery" },
    ));
    return { unknown: true, reason: "DELIVERY_OUTCOME_UNRECORDED" };
  }

  return { skipped: false, status, document };
};

const recordDelivery = async ({
  booking,
  documents,
  channels,
  req,
  results,
  deliveryType = "manual",
  deliveryMetadata = {},
}) => {
  for (const document of documents) {
    for (const channel of channels) {
      document.delivery[channel] = {
        ...(document.delivery?.[channel]?.toObject?.() || document.delivery?.[channel] || {}),
        ...results[channel],
        claimedAt: null,
        claimId: "",
        deliveryType,
      };
    }
  }
  booking.markModified("serviceDocuments");
  await booking.save();

  await Promise.all([
    BookingLog.create({
      booking: booking._id,
      action: "service_documents_delivered",
      messageAr: "تم رفع أو إرسال مستندات الخدمة النهائية",
      messageEn: "Final service documents were uploaded or delivered",
      newValue: {
        documentIds: documents.map((document) => document._id),
        channels,
        results,
      },
      performedBy: req?.user?._id || null,
      role: req?.user?.role || "",
    }),
    createAuditLog({
      req,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.BOOKING,
      entityId: booking._id,
      after: {
        serviceDocuments: documents.map(serializeServiceDocument),
        deliveryResults: results,
      },
      metadata: { module: "service_document_delivery", ...deliveryMetadata },
    }),
    createNotificationBestEffort({
      user: booking.user,
      booking: booking._id,
      titleAr: "مستندات الحجز جاهزة",
      titleEn: "Booking documents are ready",
      messageAr: `تمت إضافة مستندات جديدة للحجز ${booking.bookingNumber}.`,
      messageEn: `New documents were added to booking ${booking.bookingNumber}.`,
      type: NOTIFICATION_TYPES.DOCUMENTS_READY,
      metadata: { bookingNumber: booking.bookingNumber, documentIds: documents.map((item) => item._id) },
      createdBy: req?.user?._id || null,
      deduplicationKey: `booking:${booking._id}:service-documents:${documents.map((item) => item._id).join("-")}`,
    }),
  ]);
  return results;
};

export const uploadBookingServiceDocumentsService = async ({
  bookingId,
  files = [],
  data = {},
  userId,
  req,
}) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  if (!files.length) throw new AppError("FILE_REQUIRED", 400, "documents");
  const documentType = String(data.documentType || "other").trim().toLowerCase();
  if (!DOCUMENT_TYPES.has(documentType)) throw new AppError("INVALID_SERVICE_DOCUMENT_TYPE", 400, "documentType");
  const booking = await Booking.findOne({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");

  const created = files.map((file) => ({
    documentType,
    titleAr: String(data.titleAr || "").trim(),
    titleEn: String(data.titleEn || "").trim(),
    note: String(data.note || "").trim(),
    originalName: file.originalname || file.filename,
    storageName: file.filename,
    url: "",
    mimeType: file.mimetype || "",
    size: Number(file.size || 0),
    uploadedAt: new Date(),
    uploadedBy: userId || null,
  }));
  booking.serviceDocuments.push(...created);
  const stored = booking.serviceDocuments.slice(-created.length);
  stored.forEach((document) => {
    document.url = `/api/private-files/service-documents/${booking._id}/${document._id}`;
  });
  await booking.save();

  const channels = [
    ...(asBoolean(data.sendEmail) ? ["email"] : []),
    ...(asBoolean(data.sendWhatsapp) ? ["whatsapp"] : []),
  ];
  const results = channels.length ? await deliverServiceDocuments({ booking, documents: stored, channels }) : {};
  await recordDelivery({ booking, documents: stored, channels, req, results, deliveryType: "manual" });
  return { documents: stored.map(serializeServiceDocument), delivery: results };
};

export const redeliverBookingServiceDocumentsService = async ({
  bookingId,
  documentIds = [],
  channels = [],
  acknowledgePriorEmailDelivery = false,
  req,
}) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  const normalizedChannels = [...new Set(channels.map((item) => String(item).toLowerCase()))];
  if (!normalizedChannels.length || normalizedChannels.some((item) => !DELIVERY_CHANNELS.has(item))) {
    throw new AppError("INVALID_DOCUMENT_DELIVERY_CHANNEL", 400, "channels");
  }
  const booking = await Booking.findOne({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  const requested = new Set(documentIds.map(String));
  const documents = booking.serviceDocuments.filter((item) => requested.has(String(item._id)));
  if (!documents.length) throw new AppError("SERVICE_DOCUMENT_NOT_FOUND", 404, "documentIds");
  const requiresAmbiguousDeliveryAcknowledgement = normalizedChannels.includes("email") && documents.some(
    (document) => document.documentType === "confirmation" && document.delivery?.email?.status === "sending",
  );
  if (requiresAmbiguousDeliveryAcknowledgement && acknowledgePriorEmailDelivery !== true) {
    throw new AppError("CONFIRMATION_EMAIL_RESEND_ACKNOWLEDGEMENT_REQUIRED", 409, "acknowledgePriorEmailDelivery");
  }
  const results = await deliverServiceDocuments({ booking, documents, channels: normalizedChannels });
  await recordDelivery({
    booking,
    documents,
    channels: normalizedChannels,
    req,
    results,
    deliveryType: "manual",
    deliveryMetadata: requiresAmbiguousDeliveryAcknowledgement
      ? { acknowledgedPriorEmailDelivery: true }
      : {},
  });
  return { documents: documents.map(serializeServiceDocument), delivery: results };
};

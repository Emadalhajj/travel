import crypto from "node:crypto";
import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import AppError from "../../utils/AppError.js";
import {
  buildDocumentIssuerIdentitySnapshot,
  getDocumentIssuerIdentityService,
} from "../document-branding-service.js";
import { generateVoucherPdf } from "../voucher-pdf-service.js";
import { registerGeneratedServiceDocumentService } from "../operations/booking-service-document-service.js";
import { operationalLogger, safeErrorContext } from "../../utils/operational-logger.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import {
  assertServiceDocumentRepairStorageReady,
  removeUnregisteredServiceDocumentFile,
  serviceDocumentFileExists,
} from "../operations/service-document-storage-service.js";

const ADMIN_ROLES = new Set(["admin", "superAdmin"]);
const REPAIR_CLAIM_STALE_MS = 30 * 60 * 1000;

const validConfirmationDate = (value) => {
  if (!value) return false;
  const date = value instanceof Date ? value : new Date(value);
  return !Number.isNaN(date.getTime());
};

export const buildBookingConfirmationDocumentGenerationIntent = ({
  bookingId,
  now = new Date(),
  brandingSnapshot = null,
}) => ({
  event: "booking_confirmation_document",
  eventId: String(bookingId),
  status: "pending",
  claimId: "",
  claimedAt: null,
  generatedAt: null,
  nextAttemptAt: now,
  attempts: 0,
  lastError: "",
  ...(brandingSnapshot ? { brandingSnapshot } : {}),
  createdAt: now,
});

export const captureBookingConfirmationBrandingSnapshot = async ({
  dependencies = {},
} = {}) => {
  const resolveIssuer =
    dependencies.getDocumentIssuerIdentity || getDocumentIssuerIdentityService;
  return buildDocumentIssuerIdentitySnapshot(await resolveIssuer());
};

export const isBookingConfirmationEligible = (booking) =>
  String(booking?.bookingStatus || "").toLowerCase() === "confirmed" &&
  validConfirmationDate(booking?.confirmedAt);

const removeGeneratedConfirmationFile = async ({ storageName }) => {
  const referenced = await Booking.exists({
    "serviceDocuments.storageName": storageName,
  });
  if (referenced) return false;
  try {
    return await removeUnregisteredServiceDocumentFile({ storageName });
  } catch (error) {
    if (error?.code === "DOCUMENT_NOT_FOUND") return false;
    throw error;
  }
};

const defaultWithTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
};

const repairAuditProjection = (document) => ({
  id: document?._id,
  documentType: document?.documentType,
  storageName: document?.storageName || "",
  size: Number(document?.size || 0),
  uploadedAt: document?.uploadedAt || null,
  repair: document?.repair || null,
});

const normalizeRepairReason = (reason) => {
  const normalized = String(reason || "").trim();
  if (!normalized) throw new AppError("CONFIRMATION_REPAIR_REASON_REQUIRED", 400, "reason");
  if (normalized.length > 500) throw new AppError("CONFIRMATION_REPAIR_REASON_TOO_LONG", 400, "reason");
  return normalized;
};

const confirmationDocument = (booking, documentId) => {
  const confirmations = (booking?.serviceDocuments || []).filter(
    (document) => document?.documentType === "confirmation",
  );
  if (confirmations.length !== 1) {
    throw new AppError("CONFIRMATION_DOCUMENT_NOT_AVAILABLE", 409, "documentId");
  }
  const document = confirmations[0];
  if (String(document._id) !== String(documentId)) {
    throw new AppError("SERVICE_DOCUMENT_NOT_FOUND", 404, "documentId");
  }
  return document;
};

const activeRepair = (document) =>
  document?.repair?.status === "repairing" && String(document?.repair?.claimId || "").trim();

/**
 * Creates the immutable, private confirmation document for an already confirmed
 * booking. It deliberately does not send notifications or mutate booking/payment
 * state; callers can safely retry it after callbacks or recovery work.
 */
export const ensureBookingConfirmationDocument = async ({
  bookingId,
  userId = null,
  locale = null,
  generationClaimId = "",
  dependencies = {},
}) => {
  const findBooking = dependencies.findBooking || ((filter) =>
    Booking.findOne(filter).select("+confirmationDocumentGenerationIntent"));
  const renderPdf = dependencies.generatePdf || generateVoucherPdf;
  const registerDocument = dependencies.registerServiceDocument || registerGeneratedServiceDocumentService;
  const removeFile = dependencies.removeGeneratedFile || removeGeneratedConfirmationFile;

  const booking = await findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (!isBookingConfirmationEligible(booking)) {
    throw new AppError("BOOKING_CONFIRMATION_NOT_AVAILABLE", 409, "bookingStatus");
  }

  const existing = booking.serviceDocuments?.find(
    (document) => document.documentType === "confirmation",
  );
  if (existing) return { document: existing, reused: true };

  // The legal-consent locale is the persisted language choice for this
  // historical booking.  A caller may still explicitly request a locale for
  // an administrative re-generation; never infer it from mutable product data.
  const documentLocale = String(
    locale || booking.termsAcceptance?.locale || "ar",
  ).toLowerCase().startsWith("en") ? "en" : "ar";

  const fileReference = `booking-confirmation-${booking._id}-${crypto.randomUUID()}`;
  const expectedStorageName = `${fileReference}.pdf`;
  let generated = null;

  try {
    const issuerIdentity = booking.confirmationDocumentGenerationIntent?.brandingSnapshot;
    // Durable workers must never render an old pending intent with today's
    // company identity. The explicit missing-file repair flow remains the only
    // acknowledged path that may use current Branding.
    if (!issuerIdentity || typeof issuerIdentity !== "object") {
      throw new AppError("BOOKING_CONFIRMATION_BRANDING_SNAPSHOT_MISSING", 409, "confirmation");
    }
    generated = await renderPdf({
      voucherNumber: fileReference,
      booking,
      locale: documentLocale,
      privateDocument: true,
      issuerIdentity,
      documentKind: "confirmation",
      originalName: `booking-confirmation-${booking.bookingNumber}.pdf`,
    });
    if (!generated?.storageName || generated.storageName !== expectedStorageName) {
      throw new AppError("BOOKING_CONFIRMATION_GENERATION_FAILED", 500, "confirmation");
    }

    const document = await registerDocument({
      booking,
      documentType: "confirmation",
      originalName: generated.originalName,
      storageName: generated.storageName,
      mimeType: generated.mimeType,
      size: generated.size,
      titleAr: "تأكيد الحجز",
      titleEn: "Booking confirmation",
      userId,
      ...(generationClaimId ? {
        claimFilter: {
          "confirmationDocumentGenerationIntent.event": "booking_confirmation_document",
          "confirmationDocumentGenerationIntent.status": "generating",
          "confirmationDocumentGenerationIntent.claimId": generationClaimId,
        },
        completionUpdate: {
          $set: {
            "confirmationDocumentGenerationIntent.status": "generated",
            "confirmationDocumentGenerationIntent.claimId": "",
            "confirmationDocumentGenerationIntent.claimedAt": null,
            "confirmationDocumentGenerationIntent.generatedAt": new Date(),
            "confirmationDocumentGenerationIntent.nextAttemptAt": null,
            "confirmationDocumentGenerationIntent.lastError": "",
          },
        },
      } : {}),
    });
    if (!document) {
      if (generationClaimId) {
        throw new AppError("BOOKING_CONFIRMATION_GENERATION_CLAIM_LOST", 409, "confirmation");
      }
      throw new AppError("BOOKING_CONFIRMATION_REGISTRATION_FAILED", 500, "confirmation");
    }

    const reused = String(document.storageName) !== String(generated.storageName);
    if (reused) await removeFile({ storageName: generated.storageName });
    return { document, reused };
  } catch (error) {
    await removeFile({ storageName: generated?.storageName || expectedStorageName })
      .catch(() => undefined);
    throw error;
  }
};

/**
 * Reissues only the missing private file behind an existing confirmation
 * document. The original document id and delivery history remain unchanged;
 * callers must never use this as a substitute for the normal confirmation
 * generation or delivery flow.
 */
export const repairMissingBookingConfirmationFile = async ({
  bookingId,
  documentId,
  reason,
  acknowledgeCurrentBranding = false,
  takeOverStaleClaim = false,
  userId = null,
  req = null,
  dependencies = {},
}) => {
  if (!ADMIN_ROLES.has(String(req?.user?.role || ""))) {
    throw new AppError("FORBIDDEN", 403);
  }
  if (acknowledgeCurrentBranding !== true) {
    throw new AppError("CONFIRMATION_REPAIR_BRANDING_ACKNOWLEDGEMENT_REQUIRED", 400, "acknowledgeCurrentBranding");
  }
  const repairReason = normalizeRepairReason(reason);
  const BookingModel = dependencies.BookingModel || Booking;
  const renderPdf = dependencies.generatePdf || generateVoucherPdf;
  const resolveIssuer = dependencies.getDocumentIssuerIdentity || getDocumentIssuerIdentityService;
  const fileExists = dependencies.fileExists || serviceDocumentFileExists;
  const assertStorageReady = dependencies.assertStorageReady || assertServiceDocumentRepairStorageReady;
  const removeFile = dependencies.removeGeneratedFile || removeGeneratedConfirmationFile;
  const withTransaction = dependencies.withTransaction || defaultWithTransaction;
  const createAudit = dependencies.createAudit || createAuditLog;
  const createBookingLog = dependencies.createBookingLog || ((data, session) => (
    BookingLog.create([data], { session })
  ));
  const now = dependencies.now || (() => new Date());

  assertStorageReady();
  const booking = await BookingModel.findOne({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (!isBookingConfirmationEligible(booking)) {
    throw new AppError("BOOKING_CONFIRMATION_NOT_AVAILABLE", 409, "bookingStatus");
  }
  const existing = confirmationDocument(booking, documentId);
  const oldStorageName = String(existing.storageName || "");
  if (!oldStorageName) throw new AppError("UNSAFE_SERVICE_DOCUMENT_STORAGE", 409, "storageName");
  if (await fileExists({ storageName: oldStorageName })) {
    throw new AppError("CONFIRMATION_FILE_ALREADY_EXISTS", 409, "storageName");
  }

  const claimedAt = now();
  const staleBefore = new Date(claimedAt.getTime() - REPAIR_CLAIM_STALE_MS);
  if (activeRepair(existing) && !takeOverStaleClaim) {
    throw new AppError("CONFIRMATION_REPAIR_IN_PROGRESS", 409, "confirmation");
  }
  if (
    activeRepair(existing) &&
    (!existing.repair.claimedAt || new Date(existing.repair.claimedAt) > staleBefore)
  ) {
    throw new AppError("CONFIRMATION_REPAIR_IN_PROGRESS", 409, "confirmation");
  }

  const claimId = crypto.randomUUID();
  const claimFilter = {
    _id: booking._id,
    isDeleted: false,
    bookingStatus: "confirmed",
    confirmedAt: { $type: "date" },
    serviceDocuments: {
      $elemMatch: {
        _id: existing._id,
        documentType: "confirmation",
        storageName: oldStorageName,
        $or: [
          { "repair.status": { $ne: "repairing" } },
          ...(takeOverStaleClaim
            ? [{ "repair.status": "repairing", "repair.claimedAt": { $lte: staleBefore } }]
            : []),
        ],
      },
    },
  };
  const claimed = await BookingModel.findOneAndUpdate(
    claimFilter,
    {
      $set: {
        "serviceDocuments.$.repair.status": "repairing",
        "serviceDocuments.$.repair.claimId": claimId,
        "serviceDocuments.$.repair.claimedAt": claimedAt,
        "serviceDocuments.$.repair.reason": repairReason,
        "serviceDocuments.$.repair.error": "",
      },
    },
    { new: true, runValidators: true },
  );
  if (!claimed) {
    if (takeOverStaleClaim) {
      throw new AppError("CONFIRMATION_REPAIR_CLAIM_CHANGED", 409, "confirmation");
    }
    throw new AppError("CONFIRMATION_REPAIR_IN_PROGRESS", 409, "confirmation");
  }

  let generated = null;
  try {
    // Re-check after the claim. A concurrent/manual restoration must never be
    // overwritten by this recovery operation.
    if (await fileExists({ storageName: oldStorageName })) {
      throw new AppError("CONFIRMATION_FILE_ALREADY_EXISTS", 409, "storageName");
    }
    const documentLocale = String(
      claimed.termsAcceptance?.locale || "ar",
    ).toLowerCase().startsWith("en") ? "en" : "ar";
    const fileReference = `booking-confirmation-${claimed._id}-${crypto.randomUUID()}`;
    const issuerIdentity = await resolveIssuer();
    generated = await renderPdf({
      voucherNumber: fileReference,
      booking: claimed,
      locale: documentLocale,
      privateDocument: true,
      issuerIdentity,
      documentKind: "confirmation",
      originalName: existing.originalName || `booking-confirmation-${claimed.bookingNumber}.pdf`,
    });
    if (!generated?.storageName || generated.storageName !== `${fileReference}.pdf`) {
      throw new AppError("BOOKING_CONFIRMATION_GENERATION_FAILED", 500, "confirmation");
    }
    if (!(await fileExists({ storageName: generated.storageName }))) {
      throw new AppError("BOOKING_CONFIRMATION_GENERATION_FAILED", 500, "confirmation");
    }

    const repaired = await withTransaction(async (session) => {
      const updated = await BookingModel.findOneAndUpdate(
        {
          _id: claimed._id,
          isDeleted: false,
          bookingStatus: "confirmed",
          confirmedAt: { $type: "date" },
          serviceDocuments: {
            $elemMatch: {
              _id: existing._id,
              documentType: "confirmation",
              storageName: oldStorageName,
              "repair.status": "repairing",
              "repair.claimId": claimId,
            },
          },
        },
        {
          $set: {
            "serviceDocuments.$.storageName": generated.storageName,
            "serviceDocuments.$.mimeType": generated.mimeType || "application/pdf",
            "serviceDocuments.$.size": Number(generated.size || 0),
            "serviceDocuments.$.repair.status": "repaired",
            "serviceDocuments.$.repair.claimId": "",
            "serviceDocuments.$.repair.claimedAt": null,
            "serviceDocuments.$.repair.lastReissuedAt": claimedAt,
            "serviceDocuments.$.repair.lastReissuedBy": userId || req?.user?._id || null,
            "serviceDocuments.$.repair.reason": repairReason,
            "serviceDocuments.$.repair.previousStorageName": oldStorageName,
            "serviceDocuments.$.repair.usedCurrentBranding": true,
            "serviceDocuments.$.repair.error": "",
          },
        },
        { new: true, runValidators: true, session },
      );
      if (!updated) {
        throw new AppError("CONFIRMATION_REPAIR_CLAIM_LOST", 409, "confirmation");
      }
      const repairedDocument = updated.serviceDocuments.find(
        (item) => String(item._id) === String(existing._id),
      );
      await createBookingLog({
        booking: updated._id,
        action: "confirmation_file_reissued",
        messageAr: "تمت إعادة إصدار ملف تأكيد الحجز بعد فقدان الملف السابق",
        messageEn: "The missing booking confirmation file was reissued",
        oldValue: { storageName: oldStorageName },
        newValue: { storageName: generated.storageName, documentId: repairedDocument._id },
        performedBy: userId || req?.user?._id || null,
        role: req?.user?.role || "",
      }, session);
      await createAudit({
        req,
        action: AUDIT_ACTIONS.UPDATE,
        entity: AUDIT_ENTITIES.BOOKING,
        entityId: updated._id,
        before: { confirmation: repairAuditProjection(existing) },
        after: { confirmation: repairAuditProjection(repairedDocument) },
        metadata: {
          module: "booking_confirmation_storage_repair",
          reason: repairReason,
          documentId: String(repairedDocument._id),
          previousStorageName: oldStorageName,
          replacementStorageName: generated.storageName,
          usedCurrentBranding: true,
        },
        session,
      });
      return repairedDocument;
    });
    return { document: repaired, repaired: true, deliveryTriggered: false };
  } catch (error) {
    // A commit acknowledgement may be lost after MongoDB has committed the
    // document update and audit record. Re-read before reporting failure or
    // deleting anything so an administrator cannot blindly issue a duplicate
    // repair request.
    if (generated?.storageName) {
      const latest = await BookingModel.findOne({
        _id: claimed._id,
        isDeleted: false,
      }).catch(() => null);
      const stored = latest?.serviceDocuments?.find(
        (item) => String(item._id) === String(existing._id),
      );
      if (
        stored &&
        String(stored.storageName) === String(generated.storageName) &&
        stored.repair?.status === "repaired"
      ) {
        return { document: stored, repaired: true, deliveryTriggered: false, recoveredOutcome: true };
      }
    }
    if (generated?.storageName) {
      await removeFile({ storageName: generated.storageName }).catch(() => undefined);
    }
    // A failed owner clears only its own claim. A stale takeover fences this
    // process, so it can never erase or replace a newer repair's state.
    await BookingModel.updateOne(
      {
        _id: claimed._id,
        "serviceDocuments": {
          $elemMatch: {
            _id: existing._id,
            "repair.status": "repairing",
            "repair.claimId": claimId,
          },
        },
      },
      {
        $set: {
          "serviceDocuments.$.repair.status": "failed",
          "serviceDocuments.$.repair.claimId": "",
          "serviceDocuments.$.repair.claimedAt": null,
          "serviceDocuments.$.repair.error": String(error?.code || error?.message || "repair_failed").slice(0, 500),
        },
      },
    ).catch(() => undefined);
    throw error;
  }
};

/**
 * Runs confirmation-document generation as a monitored, best-effort post-
 * confirmation task. It is deliberately awaited by callers so a request does
 * not leave an unobserved promise behind, but a PDF/storage failure must never
 * reverse an already persisted booking or payment confirmation. Email delivery
 * is intentionally deferred to the durable recovery worker after registration.
 */
export const ensureBookingConfirmationDocumentBestEffort = async ({
  booking,
  bookingId = booking?._id,
  userId = null,
  locale = null,
  source = "booking_confirmation",
  dependencies = {},
}) => {
  if (!isBookingConfirmationEligible(booking)) {
    return { skipped: true, reason: "BOOKING_NOT_CONFIRMED" };
  }

  const ensureDocument = dependencies.ensureDocument || ensureBookingConfirmationDocument;
  const logger = dependencies.logger || operationalLogger;
  let result;
  try {
    result = await ensureDocument({
      bookingId,
      userId,
      locale,
      dependencies: dependencies.documentDependencies || {},
    });
  } catch (error) {
    logger.error("booking_confirmation_document_generation_failed", safeErrorContext(error, {
      bookingId,
      operation: `booking_confirmation_document:${source}`,
    }));
    return { failed: true, reused: false, skipped: false };
  }

  return {
    ...result,
    delivery: { deferred: Boolean(result?.document?._id), reason: "WORKER_DELIVERY" },
    skipped: false,
  };
};

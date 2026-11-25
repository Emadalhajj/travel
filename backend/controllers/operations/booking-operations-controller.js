import asyncHandler from "../../middleware/asyncHandler.js";
import {
  getBookingOperationsDetailsService,
  listBookingOperationsService,
} from "../../services/operations/booking-operations-service.js";
import { updateBookingFulfillmentService } from "../../services/operations/booking-fulfillment-service.js";
import {
  updateComponentFulfillmentService,
  recordCancellationCostEvidenceService,
} from "../../services/booking/component-cancellation-foundation-service.js";
import { calculateAndPersistCancellationDecisionService } from
  "../../services/booking/cancellation-entitlement-service.js";
import { executeCancellationSettlementService } from
  "../../services/booking/cancellation-settlement-service.js";
import { approveBookingCancellationService, recalculatePendingCancellationEntitlementService,
  rejectBookingCancellationService } from "../../services/booking/cancellation-approval-service.js";
import {
  redeliverBookingServiceDocumentsService,
  uploadBookingServiceDocumentsService,
} from "../../services/operations/booking-service-document-service.js";
import {
  getConfirmationRecoveryReportService,
  recoverMissingConfirmationDocumentsService,
} from "../../services/payment/payment-recovery-service.js";
import { repairMissingBookingConfirmationFile } from "../../services/booking/booking-confirmation-document-service.js";
import { scanOrphanConfirmationFileCandidates } from "../../services/operations/service-document-storage-service.js";
import { deleteLocalUpload } from "../../utils/deleteLocalUpload.js";

export const getBookingOperationsDetails = asyncHandler(async (req, res) => {
  const data = await getBookingOperationsDetailsService({
    bookingId: req.params.bookingId,
    req,
  });
  res.status(200).json({ success: true, data });
});

export const listBookingOperations = asyncHandler(async (req, res) => {
  const data = await listBookingOperationsService(req.query);
  res.status(200).json({ success: true, ...data });
});

export const updateBookingFulfillment = asyncHandler(async (req, res) => {
  const fulfillment = await updateBookingFulfillmentService({
    bookingId: req.params.bookingId,
    nextStep: req.body?.currentStep,
    status: req.body?.status,
    actionRequiredReason: req.body?.actionRequiredReason,
    userId: req.user?._id,
    req,
  });
  res.status(200).json({ success: true, data: { fulfillment } });
});

export const updateBookingComponentFulfillment = asyncHandler(async (req, res) => {
  const componentFulfillment = await updateComponentFulfillmentService({
    bookingId: req.params.bookingId,
    sourceType: req.params.sourceType,
    sourceId: req.params.sourceId,
    nextStep: req.body?.currentStep,
    status: req.body?.status,
    userId: req.user?._id,
    req,
  });
  res.status(200).json({ success: true, data: { componentFulfillment } });
});

export const recordCancellationCostEvidence = asyncHandler(async (req, res) => {
  const evidence = await recordCancellationCostEvidenceService({
    bookingId: req.params.bookingId,
    sourceType: req.body?.sourceType,
    sourceId: req.body?.sourceId,
    assessmentStatus: req.body?.assessmentStatus,
    externalFees: req.body?.externalFees,
    supplierCosts: req.body?.supplierCosts,
    currency: req.body?.currency,
    evidenceReference: req.body?.evidenceReference,
    operationKey: req.body?.operationKey,
    userId: req.user?._id,
    req,
  });
  res.status(200).json({ success: true, data: { evidence } });
});

export const calculateCancellationEntitlement = asyncHandler(async (req, res) => {
  const cancellationDecision = await calculateAndPersistCancellationDecisionService({
    bookingId: req.params.bookingId,
    origin: req.body?.origin,
    reason: req.body?.reason,
    noShow: req.body?.noShow === true,
    approvedResolution: req.body?.approvedResolution,
    req,
  });
  res.status(200).json({ success: true, data: { cancellationDecision } });
});

export const executeCancellationSettlement = asyncHandler(async (req, res) => {
  const data = await executeCancellationSettlementService({
    bookingId: req.params.bookingId,
    userId: req.user?._id,
    req,
  });
  res.status(200).json({ success: true, data });
});

export const approveCancellationReview = asyncHandler(async (req, res) => {
  const data = await approveBookingCancellationService({ bookingId: req.params.bookingId,
    userId: req.user?._id, approvedRefundAmount: req.body?.approvedRefundAmount,
    approvedRetainedAmount: req.body?.approvedRetainedAmount,
    overrideReason: req.body?.overrideReason, reviewNote: req.body?.reviewNote, req });
  res.status(200).json({ success: true, data });
});

export const rejectCancellationReview = asyncHandler(async (req, res) => {
  const cancellationDecision = await rejectBookingCancellationService({ bookingId: req.params.bookingId,
    userId: req.user?._id, reviewNote: req.body?.reviewNote, req });
  res.status(200).json({ success: true, data: { cancellationDecision } });
});

export const recalculatePendingCancellationEntitlement = asyncHandler(async (req, res) => {
  const data = await recalculatePendingCancellationEntitlementService({
    bookingId: req.params.bookingId,
    req,
  });
  res.status(200).json({ success: true, data });
});

export const uploadBookingServiceDocuments = asyncHandler(async (req, res) => {
  try {
    const data = await uploadBookingServiceDocumentsService({
      bookingId: req.params.bookingId,
      files: req.files || [],
      data: req.body || {},
      userId: req.user?._id,
      req,
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    await Promise.all((req.files || []).map((file) => deleteLocalUpload({
      filePath: String(file.path || "").replace(/\\/g, "/"),
      allowedFolder: "private-uploads/service-documents",
    })));
    throw error;
  }
});

export const redeliverBookingServiceDocuments = asyncHandler(async (req, res) => {
  const data = await redeliverBookingServiceDocumentsService({
    bookingId: req.params.bookingId,
    documentIds: Array.isArray(req.body?.documentIds) ? req.body.documentIds : [],
    channels: Array.isArray(req.body?.channels) ? req.body.channels : [],
    acknowledgePriorEmailDelivery: req.body?.acknowledgePriorEmailDelivery === true,
    req,
  });
  res.status(200).json({ success: true, data });
});

export const getConfirmationRecoveryReport = asyncHandler(async (req, res) => {
  const data = await getConfirmationRecoveryReportService({
    cursor: req.query?.cursor,
    limit: req.query?.limit,
  });
  res.status(200).json({ success: true, data });
});

export const recoverMissingConfirmationDocuments = asyncHandler(async (req, res) => {
  const data = await recoverMissingConfirmationDocumentsService({
    cursor: req.body?.cursor,
    limit: req.body?.limit,
    dryRun: req.body?.dryRun === true,
    locale: req.body?.locale === "en" ? "en" : "ar",
    userId: req.user?._id || null,
  });
  res.status(200).json({ success: true, data });
});

export const repairMissingConfirmationFile = asyncHandler(async (req, res) => {
  const data = await repairMissingBookingConfirmationFile({
    bookingId: req.params.bookingId,
    documentId: req.params.documentId,
    reason: req.body?.reason,
    acknowledgeCurrentBranding: req.body?.acknowledgeCurrentBranding === true,
    takeOverStaleClaim: req.body?.takeOverStaleClaim === true,
    userId: req.user?._id || null,
    req,
  });
  res.status(200).json({ success: true, data });
});

export const getOrphanConfirmationFileReport = asyncHandler(async (req, res) => {
  const data = await scanOrphanConfirmationFileCandidates({
    cursor: req.query?.cursor,
    limit: req.query?.limit,
  });
  res.status(200).json({ success: true, data });
});

// controllers/draft-bookings/draft-booking-controller.js

/*
=====================================================
Draft Booking Controller
=====================================================

هذا الملف يستقبل طلبات Draft Booking من route.

مسؤول عن:
-----------------------------------------------------
- قراءة req.body
- قراءة req.params
- قراءة req.query
- قراءة req.user
- استدعاء service المناسب
- إرجاع response للواجهة

ملاحظة:
-----------------------------------------------------
لا نضع business logic داخل controller.
=====================================================
*/

import {
  createDraftBooking,
  updateDraftBooking,
  updateDraftCartService,
  getDraftBookingById,
  getMyDraftBookings,
  getAllDraftBookings,
  cancelDraftBooking,
  convertOwnedDraftToBooking,
  expireOldDraftBookings,
  softDeleteDraftBooking,
  applyDraftCouponService,
  removeDraftCouponService,
  acceptDraftTermsService,
  acceptDraftPriceChangeService,
  createDraftPaymentCurrencyQuoteService,
  acceptDraftPaymentCurrencyQuoteService,
  resumeDraftBookingService,
  setDraftAdminDiscountService,
} from "../../services/draft-bookings/draft-booking-service.js";
import { buildPublicPolicyContract } from "../../services/policies/cancellation-policy-service.js";
import AppError from "../../utils/AppError.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PrivateDocument from "../../models/private-document-model.js";
import { deleteLocalUpload } from "../../utils/deleteLocalUpload.js";
import { validateFileSignature } from "../../utils/validateFileSignature.js";
import { createAuditLog } from "../../services/audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const DRAFT_DOCUMENT_TYPES = new Set([
  "PASSPORT", "PERSONAL_PHOTO", "VACCINATION_CERTIFICATE", "VISA_ATTACHMENT",
  "HOST_ID", "HOST_NATIONAL_ADDRESS",
]);

export const authorizeDraftDocumentUpload = async (req, _res, next) => {
  try {
    const draft = await DraftBooking.findOne({
      _id: req.params.id,
      user: req.user?._id,
      status: "draft",
      isDeleted: false,
    }).select("_id user status");
    if (!draft) throw new AppError("DRAFT_ATTACHMENT_FORBIDDEN", 403);
    req.authorizedDraft = draft;
    next();
  } catch (error) { next(error); }
};

/*
=====================================================
createDraft
=====================================================

إنشاء مسودة جديدة.
=====================================================
*/

export const createDraft = async (req, res, next) => {
  try {
    const draft = await createDraftBooking({
      data: req.body,
      userId: req.user?._id,
      actor: req.user,
      req,
    });

    res.status(201).json({
      success: true,
      message: "Draft booking created successfully",
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};

export const uploadDraftDocument = async (req, res, next) => {
  try {
    if (!req.file) {
      throw new AppError("FILE_REQUIRED", 400);
    }
    if (!(await validateFileSignature(req.file.path))) {
      throw new AppError("INVALID_FILE_CONTENT", 400, "document");
    }

    const documentType = String(req.body?.documentType || "").trim().toUpperCase();
    if (!DRAFT_DOCUMENT_TYPES.has(documentType)) {
      throw new AppError("INVALID_DOCUMENT_TYPE", 400, "documentType");
    }

    let document;
    try {
      document = await PrivateDocument.create({
        ownerType: "DRAFT_BOOKING",
        ownerId: req.authorizedDraft._id,
        storageName: req.file.filename,
        originalName: req.file.originalname,
        documentType,
        mimeType: req.file.mimetype,
        size: req.file.size,
        uploadedBy: req.user._id,
      });
      req.privateDocumentPersisted = true;
      await createAuditLog({
        req,
        action: AUDIT_ACTIONS.TRAVELER_DOCUMENT_UPLOADED,
        entity: AUDIT_ENTITIES.DRAFT_BOOKING,
        entityId: req.authorizedDraft._id,
        metadata: { documentId: document._id, documentType },
      });
    } catch (error) {
      await deleteLocalUpload({
        filePath: String(req.file.path || "").replace(/\\/g, "/"),
        allowedFolder: "private-uploads/draft-bookings",
      });
      throw error;
    }

    res.status(201).json({
      success: true,
      data: {
        name: req.file.originalname,
        documentId: document._id,
        documentType,
        url: `/api/private-files/draft-documents/${document._id}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
      },
    });
  } catch (error) {
    if (req.file && !req.privateDocumentPersisted) {
      await deleteLocalUpload({
        filePath: String(req.file.path || "").replace(/\\/g, "/"),
        allowedFolder: "private-uploads/draft-bookings",
      }).catch(() => {});
    }
    next(error);
  }
};

/*
=====================================================
updateDraft
=====================================================

تحديث مسودة موجودة.
=====================================================
*/

export const updateDraft = async (req, res, next) => {
  try {
    const draft = await updateDraftBooking({
      draftId: req.params.id,
      data: req.body,
      userId: req.user?._id,
      expectedVersion: req.body.expectedVersion,
    });

    res.status(200).json({
      success: true,
      message: "Draft booking updated successfully",
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};

export const updateDraftCart = async (req, res, next) => {
  try {
    const draft = await updateDraftCartService({ ...req.body, draftId: req.params.id, userId: req.user?._id });
    res.status(200).json({ success: true, data: draft });
  } catch (error) { next(error); }
};

export const applyDraftCoupon = async (req, res, next) => {
  try {
    const pricing = await applyDraftCouponService({
      draftId: req.params.id,
      code: req.body?.couponCode,
      userId: req.user?._id,
    });
    res.json({ success: true, data: { pricing } });
  } catch (error) { next(error); }
};

export const removeDraftCoupon = async (req, res, next) => {
  try {
    const pricing = await removeDraftCouponService({
      draftId: req.params.id,
      userId: req.user?._id,
    });
    res.json({ success: true, data: { pricing } });
  } catch (error) { next(error); }
};

export const setDraftAdminDiscount = async (req, res, next) => {
  try {
    const pricing = await setDraftAdminDiscountService({ draftId: req.params.id, discount: req.body?.discount ?? null, reason: req.body?.reason, req });
    res.json({ success: true, data: { pricing } });
  } catch (error) { next(error); }
};

/*
=====================================================
getDraft
=====================================================

جلب مسودة واحدة.
=====================================================
*/

export const getDraft = async (req, res, next) => {
  try {
    const draft = await getDraftBookingById({
      draftId: req.params.id,
      userId: req.user?._id,
    });

    res.status(200).json({
      success: true,
      data: {
        ...(draft.toObject?.() || draft),
        policyContract: await buildPublicPolicyContract(draft),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const acceptDraftPriceChange = async (req, res, next) => {
  try {
    const draft = await acceptDraftPriceChangeService({ draftId: req.params.id, userId: req.user?._id, accepted: req.body?.accepted, pricingFingerprint: req.body?.pricingFingerprint });
    res.json({ success: true, data: { pricing: draft.pricing, priceChangeConsent: draft.priceChangeConsent } });
  } catch (error) { next(error); }
};

export const createDraftPaymentCurrencyQuote = async (req, res, next) => {
  try {
    const draft = await createDraftPaymentCurrencyQuoteService({ draftId: req.params.id, userId: req.user?._id, expectedVersion: req.body?.expectedVersion, paymentCurrency: req.body?.paymentCurrency });
    res.json({ success: true, data: { paymentCurrencyQuote: draft.paymentCurrencyQuote, version: draft.__v } });
  } catch (error) { next(error); }
};

export const acceptDraftPaymentCurrencyQuote = async (req, res, next) => {
  try {
    const draft = await acceptDraftPaymentCurrencyQuoteService({ draftId: req.params.id, userId: req.user?._id, expectedVersion: req.body?.expectedVersion, fingerprint: req.body?.fingerprint, accepted: req.body?.accepted });
    res.json({ success: true, data: { paymentCurrencyQuote: draft.paymentCurrencyQuote, version: draft.__v } });
  } catch (error) { next(error); }
};

export const resumeDraft = async (req, res, next) => {
  try {
    const draft = await resumeDraftBookingService({ draftId: req.params.id, userId: req.user?._id });
    res.json({ success: true, data: { ...(draft.toObject?.() || draft), policyContract: await buildPublicPolicyContract(draft) } });
  } catch (error) { next(error); }
};

export const acceptDraftTerms = async (req, res, next) => {
  try {
    const result = await acceptDraftTermsService({
      draftId: req.params.id,
      userId: req.user?._id,
      accepted: req.body?.accepted,
      locale: req.body?.locale,
      termsVersion: req.body?.termsVersion,
      privacyVersion: req.body?.privacyVersion,
      cancellationPolicyVersions: req.body?.cancellationPolicyVersions,
      req,
    });
    res.status(200).json({
      success: true,
      data: {
        ...(result.draft.toObject?.() || result.draft),
        policyContract: result.policyContract,
      },
    });
  } catch (error) { next(error); }
};

/*
=====================================================
getMyDrafts
=====================================================

جلب مسودات المستخدم الحالي.
=====================================================
*/

export const getMyDrafts = async (req, res, next) => {
  try {
    const result = await getMyDraftBookings({
      userId: req.user?._id,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 10,
      status: req.query.status,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

/*
=====================================================
getAllDrafts
=====================================================

جلب كل المسودات للإدارة.
=====================================================
*/

export const getAllDrafts = async (req, res, next) => {
  try {
    const result = await getAllDraftBookings({
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 10,
      status: req.query.status,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

/*
=====================================================
cancelDraft
=====================================================

إلغاء مسودة.
=====================================================
*/

export const cancelDraft = async (req, res, next) => {
  try {
  const draft = await cancelDraftBooking({
  draftId: req.params.id,
  userId: req.user?._id,
  req,
});

    res.status(200).json({
      success: true,
      message: "Draft booking cancelled successfully",
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};

/*
=====================================================
completeDraft
=====================================================

تحويل المسودة إلى حجز فعلي.
=====================================================
*/

export const completeDraft = async (req, res, next) => {
  try {
    const result = await convertOwnedDraftToBooking({
  draftId: req.params.id,
  userId: req.user?._id,
  req,
});

    res.status(201).json({
      success: true,
      message: "Draft booking converted to booking successfully",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/*
=====================================================
expireDrafts
=====================================================

تحديث المسودات القديمة إلى expired.

غالبًا يستخدم للإدارة أو cron job.
=====================================================
*/

export const expireDrafts = async (req, res, next) => {
  try {
    const result = await expireOldDraftBookings();

    res.status(200).json({
      success: true,
      message: "Old draft bookings expired successfully",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

/*
=====================================================
deleteDraft
=====================================================

حذف ناعم لمسودة.
=====================================================
*/

export const deleteDraft = async (req, res, next) => {
  try {
    const draft = await softDeleteDraftBooking({
      draftId: req.params.id,
      userId: req.user?._id,
    });

    res.status(200).json({
      success: true,
      message: "Draft booking deleted successfully",
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};

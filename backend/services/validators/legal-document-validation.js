import Joi from "joi";
import { LEGAL_DOCUMENT_SECTION_VALUES, LEGAL_DOCUMENT_TYPE_VALUES } from "../../constants/legal/legal-document-constants.js";

const NOTICE_TYPES = ["CANCELLATION_NOTICE", "REFUND_NOTICE"];
const fields = {
  sectionCode: Joi.string().uppercase().valid(...LEGAL_DOCUMENT_SECTION_VALUES),
  documentType: Joi.string().uppercase().valid(...LEGAL_DOCUMENT_TYPE_VALUES),
  titleAr: Joi.string().trim().min(2).max(250),
  titleEn: Joi.string().trim().min(2).max(250),
  contentAr: Joi.string().trim().min(2).max(50000),
  contentEn: Joi.string().trim().min(2).max(50000),
  legalClausesAr: Joi.string().trim().max(20000).allow(""),
  legalClausesEn: Joi.string().trim().max(20000).allow(""),
  cancellationPolicyId: Joi.string().trim().hex().length(24),
  version: Joi.string().trim().min(1).max(100),
  publicationStatus: Joi.string().valid("DRAFT", "PUBLISHED", "LEGACY_REVIEW"),
  publishedAt: Joi.date().iso(),
  isActive: Joi.boolean(),
  effectiveFrom: Joi.date().iso(),
  effectiveUntil: Joi.date().iso().allow(null),
};

const requireManualContentUnlessNotice = (schema) => schema.when("documentType", {
  is: Joi.valid(...NOTICE_TYPES),
  then: Joi.optional(),
  otherwise: schema.required(),
});

export const createLegalDocumentValidation = Joi.object({
  sectionCode: fields.sectionCode.required(),
  documentType: fields.documentType.required(),
  titleAr: requireManualContentUnlessNotice(fields.titleAr),
  titleEn: requireManualContentUnlessNotice(fields.titleEn),
  contentAr: requireManualContentUnlessNotice(fields.contentAr),
  contentEn: requireManualContentUnlessNotice(fields.contentEn),
  legalClausesAr: fields.legalClausesAr.optional(),
  legalClausesEn: fields.legalClausesEn.optional(),
  cancellationPolicyId: fields.cancellationPolicyId.when("documentType", {
    is: Joi.valid(...NOTICE_TYPES), then: fields.cancellationPolicyId.required(), otherwise: Joi.forbidden(),
  }),
  version: Joi.forbidden(),
  publicationStatus: Joi.forbidden(),
  publishedAt: Joi.forbidden(),
  isActive: fields.isActive.optional(),
  effectiveFrom: fields.effectiveFrom.required(),
  effectiveUntil: fields.effectiveUntil.optional(),
});

export const previewLegalDocumentNoticeValidation = Joi.object({
  sectionCode: fields.sectionCode.required(),
  documentType: Joi.string().uppercase().valid(...NOTICE_TYPES).required(),
  cancellationPolicyId: fields.cancellationPolicyId.required(),
  legalClausesAr: fields.legalClausesAr.optional(),
  legalClausesEn: fields.legalClausesEn.optional(),
  effectiveFrom: fields.effectiveFrom.required(),
});

export const updateLegalDocumentValidation = Joi.object({
  ...fields,
  version: Joi.forbidden(),
  publicationStatus: Joi.forbidden(),
  publishedAt: Joi.forbidden(),
}).min(1);
export const publicLegalDocumentValidation = Joi.object({
  sectionCode: fields.sectionCode.required(),
});

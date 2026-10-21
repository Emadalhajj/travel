import Joi from "joi";
import { LEGAL_DOCUMENT_SECTION_VALUES, LEGAL_DOCUMENT_TYPE_VALUES } from "../../constants/legal/legal-document-constants.js";

const fields = {
  sectionCode: Joi.string().uppercase().valid(...LEGAL_DOCUMENT_SECTION_VALUES),
  documentType: Joi.string().uppercase().valid(...LEGAL_DOCUMENT_TYPE_VALUES),
  titleAr: Joi.string().trim().min(2).max(250),
  titleEn: Joi.string().trim().min(2).max(250),
  contentAr: Joi.string().trim().min(2).max(50000),
  contentEn: Joi.string().trim().min(2).max(50000),
  version: Joi.string().trim().min(1).max(100),
  isActive: Joi.boolean(),
  effectiveFrom: Joi.date().iso(),
  effectiveUntil: Joi.date().iso().allow(null),
};

export const createLegalDocumentValidation = Joi.object(Object.fromEntries(
  Object.entries(fields).map(([key, schema]) => [key, ["effectiveUntil", "isActive"].includes(key) ? schema.optional() : schema.required()]),
));
export const updateLegalDocumentValidation = Joi.object(fields).min(1);
export const publicLegalDocumentValidation = Joi.object({
  sectionCode: fields.sectionCode.required(),
});


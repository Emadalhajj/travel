import Joi from "joi";
import {
  CANCELLATION_POLICY_ANCHORS,
  CANCELLATION_POLICY_REFUND_TYPES,
  CANCELLATION_POLICY_RESOLUTIONS,
  CANCELLATION_POLICY_SECTION_VALUES,
  CANCELLATION_POLICY_SERVICE_VALUES,
} from "../../constants/cancellation/cancellation-policy-constants.js";

const objectId = Joi.string().hex().length(24).allow(null, "");
const ruleFields = {
  refundType: Joi.string().valid(...CANCELLATION_POLICY_REFUND_TYPES).required(),
  refundValue: Joi.when("refundType", { is: "PERCENTAGE", then: Joi.number().min(0).max(100).required(), otherwise: Joi.number().min(0).max(100).optional() }),
  deductVerifiedExternalFees: Joi.boolean().default(false),
  step: Joi.string().trim().max(100).allow("").optional(),
};
const windowRule = Joi.object({ minimumHoursBefore: Joi.number().min(0).required(), ...ruleFields });
const conditionalRule = Joi.object({ minimumHoursBefore: Joi.number().min(0).optional(), ...ruleFields });
export const createCancellationPolicyValidation = Joi.object({
  code: Joi.forbidden(),
  nameAr: Joi.string().trim().min(2).max(250).required(),
  nameEn: Joi.string().trim().min(2).max(250).required(),
  version: Joi.string().trim().min(1).max(100).required(),
  isActive: Joi.boolean().default(true),
  sectionCode: Joi.string().valid(...CANCELLATION_POLICY_SECTION_VALUES).required(),
  serviceType: Joi.string().valid(...CANCELLATION_POLICY_SERVICE_VALUES).required(),
  countryCode: Joi.string().trim().uppercase().length(2).allow("").default(""),
  supplierId: objectId,
  productId: objectId,
  effectiveFrom: Joi.date().iso().required(),
  effectiveTo: Joi.date().iso().allow(null).optional(),
  anchor: Joi.string().valid(...CANCELLATION_POLICY_ANCHORS).required(),
  timezone: Joi.string().trim().max(100).required(),
  windows: Joi.array().items(windowRule).max(20).default([]),
  noShow: conditionalRule.optional(),
  fulfillmentStarted: conditionalRule.optional(),
  beforeFulfillmentStep: conditionalRule.optional(),
  atOrAfterFulfillmentStep: conditionalRule.optional(),
  deductions: Joi.object({ irreversibleSupplierCostsAllowed: Joi.boolean().default(false) }).default(),
  supplierCancellation: Joi.object({
    resolutions: Joi.array().items(Joi.string().valid(...CANCELLATION_POLICY_RESOLUTIONS)).unique().default(["FULL_REFUND"]),
    customerApprovalRequiredForAlternatives: Joi.boolean().default(true),
  }).default(),
});
export const cloneCancellationPolicyValidation = Joi.object({
  version: Joi.string().trim().min(1).max(100).required(),
  effectiveFrom: Joi.date().iso().required(),
  effectiveTo: Joi.date().iso().allow(null).optional(),
  isActive: Joi.boolean().default(true),
  nameAr: Joi.string().trim().min(2).max(250).optional(),
  nameEn: Joi.string().trim().min(2).max(250).optional(),
  anchor: Joi.string().valid(...CANCELLATION_POLICY_ANCHORS).optional(),
  timezone: Joi.string().trim().max(100).optional(),
  windows: Joi.array().items(windowRule).max(20).optional(),
  noShow: conditionalRule.allow(null).optional(),
  fulfillmentStarted: conditionalRule.allow(null).optional(),
  beforeFulfillmentStep: conditionalRule.allow(null).optional(),
  atOrAfterFulfillmentStep: conditionalRule.allow(null).optional(),
  deductions: Joi.object({ irreversibleSupplierCostsAllowed: Joi.boolean().required() }).optional(),
  supplierCancellation: Joi.object({
    resolutions: Joi.array().items(Joi.string().valid(...CANCELLATION_POLICY_RESOLUTIONS)).unique().required(),
    customerApprovalRequiredForAlternatives: Joi.boolean().required(),
  }).optional(),
});
export const cancellationPolicyStatusValidation = Joi.object({ isActive: Joi.boolean().required() });

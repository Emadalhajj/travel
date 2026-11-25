import Joi from "joi";

import { SUPPORTED_CURRENCIES } from "../../../constants/currencies.js";
import {
  CREDIT_MAX_LIMIT,
  CREDIT_MAX_TERMS_DAYS,
} from "../../../constants/payments/credit-constants.js";
import {
  AGENT_APPROVAL_STATUS_VALUES,
  COMMERCIAL_ACCOUNT_TYPE_VALUES,
  CREDIT_SECTION_GRANT_MODE_VALUES,
  CREDIT_LIMIT_MODE_VALUES,
} from "../../../constants/payments/credit-eligibility-constants.js";

export const updateCommercialProfileSchema = Joi.object({
  accountType: Joi.string()
    .trim()
    .uppercase()
    .valid(...COMMERCIAL_ACCOUNT_TYPE_VALUES)
    .required(),
  agentApprovalStatus: Joi.string()
    .trim()
    .uppercase()
    .valid(...AGENT_APPROVAL_STATUS_VALUES)
    .optional(),
});

export const updateCreditSectionGrantSchema = Joi.object({
  mode: Joi.string()
    .trim()
    .uppercase()
    .valid(...CREDIT_SECTION_GRANT_MODE_VALUES)
    .required(),
  limitMode: Joi.string().trim().uppercase().valid(...CREDIT_LIMIT_MODE_VALUES),
  creditLimit: Joi.number().min(0).max(CREDIT_MAX_LIMIT).precision(2),
  termsDays: Joi.number().integer().min(1).max(CREDIT_MAX_TERMS_DAYS),
  currency: Joi.string().trim().uppercase().valid(...SUPPORTED_CURRENCIES),
}).custom((value, helpers) => {
  if (value.mode !== "CUSTOM") return value;
  if (value.limitMode !== "UNLIMITED" && value.creditLimit === undefined) return helpers.error("grant.creditLimit");
  if (value.termsDays === undefined) return helpers.error("grant.termsDays");
  if (!value.currency) return helpers.error("grant.currency");
  return value;
}).messages({
  "grant.creditLimit": "creditLimit is required for a CUSTOM grant",
  "grant.termsDays": "termsDays is required for a CUSTOM grant",
  "grant.currency": "currency is required for a CUSTOM grant",
});

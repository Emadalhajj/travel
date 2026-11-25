import Joi from "joi";

import { SUPPORTED_CURRENCIES } from "../../../constants/currencies.js";
import {
  CREDIT_MAX_LIMIT,
  CREDIT_MAX_TERMS_DAYS,
} from "../../../constants/payments/credit-constants.js";
import { CREDIT_LIMIT_MODE_VALUES } from "../../../constants/payments/credit-eligibility-constants.js";

// usedAmount غير قابل للإرسال: يُدار بالخدمة الذرية فقط (stripUnknown يحذفه).
export const updateCreditAccountSchema = Joi.object({
  enabled: Joi.boolean(),
  limitMode: Joi.string().trim().uppercase().valid(...CREDIT_LIMIT_MODE_VALUES),
  creditLimit: Joi.number().min(0).max(CREDIT_MAX_LIMIT).precision(2),
  currency: Joi.string()
    .trim()
    .uppercase()
    .valid(...SUPPORTED_CURRENCIES),
  defaultTermsDays: Joi.number().integer().min(1).max(CREDIT_MAX_TERMS_DAYS),
}).min(1);

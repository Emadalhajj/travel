import Joi from "joi";
import { productPricingPolicyValidation } from "./pricing/product-pricing-policy-validation.js";

const normalizeCountryCode = (value) => String(value || "").trim().toUpperCase();

// Country names are never accepted from the client as a source of truth.
// Intl supplies the authoritative localized display names for the ISO code sent by the form.
export const resolveVisaCountry = (value) => {
  const countryCode = normalizeCountryCode(value);
  if (!/^[A-Z]{2}$/.test(countryCode)) return null;

  try {
    const ar = new Intl.DisplayNames(["ar"], { type: "region" }).of(countryCode);
    const en = new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode);
    if (!ar || !en || ar === countryCode || en === countryCode) return null;
    return { code: countryCode, ar, en };
  } catch {
    return null;
  }
};

const visaCountryCode = Joi.string()
  .trim()
  .uppercase()
  .length(2)
  .custom((value, helpers) =>
    resolveVisaCountry(value) ? normalizeCountryCode(value) : helpers.error("any.invalid"),
  )
  .messages({
    "string.length": "رمز الدولة يجب أن يتكون من حرفين",
    "any.invalid": "رمز الدولة غير صالح",
  });

// ✅ مخطط التحقق عند إنشاء تأشيرة جديدة
export const createVisaSchema = Joi.object({
  name: Joi.object({
    ar: Joi.string().min(3).max(100).required().messages({
      "any.required": "اسم التأشيرة بالعربية مطلوب",
      "string.empty": "اسم التأشيرة بالعربية مطلوب",
    }),
    en: Joi.string().min(3).max(100).required().messages({
      "any.required": "اسم التأشيرة بالإنجليزية مطلوب",
      "string.empty": "اسم التأشيرة بالإنجليزية مطلوب",
    }),
  }).required(),

  description: Joi.object({
    ar: Joi.string().min(5).max(1000).required().messages({
      "any.required": "الوصف بالعربية مطلوب",
      "string.empty": "الوصف بالعربية مطلوب",
    }),
    en: Joi.string().min(5).max(1000).required().messages({
      "any.required": "الوصف بالإنجليزية مطلوب",
      "string.empty": "الوصف بالإنجليزية مطلوب",
    }),
  }).required(),

  visaType: Joi.string().hex().length(24).required().messages({
    "any.required": "نوع التأشيرة مطلوب",
  }),

  price: Joi.number().positive().required().messages({
    "number.base": "يجب أن يكون السعر رقمًا",
    "number.positive": "السعر يجب أن يكون موجبًا",
    "any.required": "السعر مطلوب",
  }),
  estimatedExternalFees: Joi.number().min(0).precision(2).empty("").optional(),
  duration: Joi.string().required().max(365),
  validity: Joi.string().required().max(365),

  countryCode: visaCountryCode.required().messages({
    "any.required": "الدولة مطلوبة",
  }),
  // Drop stale form state; the controller derives country.ar/en from countryCode.
  country: Joi.any().strip(),

  isActive: Joi.boolean().default(true),
  isAlwaysAvailable: Joi.boolean().default(true),
  pricingPolicy: productPricingPolicyValidation.optional(),

  // ✅ حقل الصورة (اختياري)
  image: Joi.string().allow("", null).messages({
    "string.base": "رابط الصورة يجب أن يكون نصًا",
  }),
});

export const updateVisaSchema = Joi.object({
  name: Joi.object({
    ar: Joi.string().min(3).max(100),
    en: Joi.string().min(3).max(100),
  }),
  description: Joi.object({
    ar: Joi.string().min(5).max(1000),
    en: Joi.string().min(5).max(1000),
  }),
  visaType: Joi.string().hex().length(24),
  price: Joi.number().positive(),
  estimatedExternalFees: Joi.number().min(0).precision(2).empty(""),
  duration: Joi.string().max(365),
  validity: Joi.string().max(365),
  countryCode: visaCountryCode,
  country: Joi.any().strip(),
  isActive: Joi.boolean(),
  isAlwaysAvailable: Joi.boolean(),
  pricingPolicy: productPricingPolicyValidation.optional(),
  "imagesDeleted[]": Joi.alternatives()
    .try(Joi.array().items(Joi.string()), Joi.string())
    .optional(),
  image: Joi.string().allow("", null),
}).min(1); // على الأقل حقل واحد

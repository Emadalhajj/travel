// services/validators/umrah-programs/umrah-program-validation.js

/*
=====================================================
Umrah Program Validation
=====================================================

هذا الملف مسؤول عن التحقق من بيانات برنامج العمرة
قبل وصولها إلى controller أو service.

الهدف:
-----------------------------------------------------
- منع البيانات الناقصة
- منع القيم غير الصحيحة
- توحيد شكل البيانات المرسلة
=====================================================
*/

import Joi from "joi";
import { arabicTextSchema, englishTextSchema } from "../../../utils/validation/text-language.js";
import { productPricingPolicyValidation } from "../pricing/product-pricing-policy-validation.js";

import {
  UMRAH_PROGRAM_STATUS,
} from "../../../constants/umrah-programs/umrah-program-status.js";

import {
  UMRAH_PROGRAM_TYPES_LIST,
} from "../../../constants/umrah-programs/umrah-program-types.js";

/*
=====================================================
createUmrahProgramValidation
=====================================================

التحقق عند إنشاء برنامج جديد.

الحقول المطلوبة:
-----------------------------------------------------
- nameAr
- nameEn
- startDate
- endDate
- durationDays
- pricing.basePrice
- pricing.totalPrice
- capacity.totalSeats
=====================================================
*/

export const createUmrahProgramValidation = Joi.object({
  nameAr: arabicTextSchema().required(),
  nameEn: englishTextSchema().required(),

  descriptionAr: arabicTextSchema().allow("", null),
  descriptionEn: englishTextSchema().allow("", null),
  shortDescriptionAr: Joi.string().allow("", null),
  shortDescriptionEn: Joi.string().allow("", null),
  serviceLevel: Joi.string()
    .valid("economy", "deluxe", "premium", "vip", "")
    .optional(),

  type: Joi.string()
    .valid(...UMRAH_PROGRAM_TYPES_LIST)
    .optional(),

  startDate: Joi.date().required(),
  endDate: Joi.date().required(),

  durationDays: Joi.number().min(1).required(),
  makkahNights: Joi.number().min(0).optional(),
  madinahNights: Joi.number().min(0).optional(),

  pricing: Joi.object({
    mode: Joi.string().valid("AUTO", "MARKUP", "FIXED").optional(),
    markup: Joi.object({
      type: Joi.string().valid("AMOUNT", "PERCENTAGE").required(),
      value: Joi.number().min(0).required(),
    }).when("mode", {
      is: "MARKUP",
      then: Joi.required(),
      otherwise: Joi.optional(),
    }),
    basePrice: Joi.number().min(0).required(),
    tax: Joi.number().min(0).optional(),
    discount: Joi.number().min(0).optional(),
    totalPrice: Joi.number().min(0).required(),
    finalPrice: Joi.number().min(0).optional(),
    discountType: Joi.string()
      .valid("none", "percentage", "fixed", "")
      .optional(),
    discountPercentage: Joi.number().min(0).max(100).optional(),
    discountAmount: Joi.number().min(0).optional(),
    discountExpiresAt: Joi.date().allow(null).optional(),
    currency: Joi.string().optional(),
  }).required(),

  pricingPolicy: productPricingPolicyValidation.optional(),

  capacity: Joi.object({
    totalSeats: Joi.number().min(1).required(),
  }).required().unknown(false),

  hotel: Joi.object({
    hotelId: Joi.string().allow(null),
    nameAr: Joi.string().allow("", null),
    nameEn: Joi.string().allow("", null),
    city: Joi.string().valid("makkah", "madinah", "both", "").optional(),
    stars: Joi.number().min(0).max(5).optional(),
    roomType: Joi.string().allow("", null),
    distanceToHaram: Joi.string().allow("", null),
  }).optional(),

  transport: Joi.object({
    transportId: Joi.string().allow(null),
    type: Joi.string()
      .valid("bus", "private_car", "flight", "train", "")
      .optional(),
    fromCity: Joi.string().allow("", null),
    toCity: Joi.string().allow("", null),
    includesAirportPickup: Joi.boolean().optional(),
  }).optional(),

  visa: Joi.object({
    included: Joi.boolean().optional(),
    type: Joi.string().allow("", null),
    notes: Joi.string().allow("", null),
  }).optional(),

  includes: Joi.array().items(Joi.string()).optional(),
  excludes: Joi.array().items(Joi.string()).optional(),

  items: Joi.array()
    .items(
      Joi.object({
        productId: Joi.string().allow(null, ""),
        category: Joi.string().allow("", null),
        categoryLabel: Joi.string().allow("", null),
        nameAr: Joi.string().allow("", null),
        nameEn: Joi.string().allow("", null),
        descriptionAr: Joi.string().allow("", null),
        descriptionEn: Joi.string().allow("", null),
        image: Joi.any().allow(null),
        priceAtTime: Joi.number().min(0).optional(),
        refundAllocationWeight: Joi.number().min(0).max(100).allow(null).optional(),
        quantity: Joi.number().min(1).optional(),
        currency: Joi.string().default("SAR"),
        productSnapshot: Joi.object().unknown(true).allow(null),
      }),
    )
    .optional(),

  availabilityPeriod: Joi.object({
    startDate: Joi.date().allow(null),
    endDate: Joi.date().allow(null),
  }).optional(),

  termsAr: Joi.string().allow("", null),
  termsEn: Joi.string().allow("", null),

  images: Joi.array()
    .items(
      Joi.object({
        url: Joi.string().required(),
        publicId: Joi.string().allow(null),
      }),
    )
    .optional(),

  isFeatured: Joi.boolean().optional(),
});

export const previewUmrahProgramPricingValidation = Joi.object({
  startDate: Joi.date().required(),
  endDate: Joi.date().greater(Joi.ref("startDate")).required(),
  capacity: Joi.object({
    totalSeats: Joi.number().integer().min(1).required(),
  }).required().unknown(false),
  pricing: Joi.object({
    mode: Joi.string().valid("AUTO", "MARKUP", "FIXED").default("AUTO"),
    markup: Joi.object({
      type: Joi.string().valid("AMOUNT", "PERCENTAGE").required(),
      value: Joi.number().min(0).required(),
    }).when("mode", {
      is: "MARKUP",
      then: Joi.required(),
      otherwise: Joi.optional(),
    }),
    basePrice: Joi.number().min(0).default(0),
    discountType: Joi.string().valid("none", "percentage", "fixed", "").default("none"),
    discountPercentage: Joi.number().min(0).max(100).default(0),
    discountAmount: Joi.number().min(0).default(0),
    discountExpiresAt: Joi.date().allow(null).optional(),
    currency: Joi.string().default("SAR"),
  }).required(),
  pricingPolicy: productPricingPolicyValidation.optional(),
  items: Joi.array().items(
    Joi.object({
      productId: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required(),
      category: Joi.string().required(),
    }).unknown(true),
  ).min(1).required(),
}).unknown(false);

/*
=====================================================
updateUmrahProgramValidation
=====================================================

التحقق عند تحديث برنامج.

كل الحقول اختيارية لأن المستخدم قد يعدل جزءًا واحدًا فقط.
=====================================================
*/

export const updateUmrahProgramValidation = createUmrahProgramValidation
  .fork(
    [
      "nameAr",
      "nameEn",
      "startDate",
      "endDate",
      "durationDays",
      "pricing",
      "capacity",
    ],
    (schema) => schema.optional(),
  );

/*
=====================================================
umrahProgramIdValidation
=====================================================

التحقق من id البرنامج.
=====================================================
*/

export const umrahProgramIdValidation = Joi.object({
  id: Joi.string().pattern(/^[0-9a-fA-F]{24}$/).required().messages({
    "string.empty": "Umrah Program ID is required",
    "string.pattern.base": "Invalid Umrah Program ID",
    "any.required": "Umrah Program ID is required",
  }),
});

export const updateUmrahProgramStatusValidation = Joi.object({
  status: Joi.string()
    .valid(UMRAH_PROGRAM_STATUS.ACTIVE, UMRAH_PROGRAM_STATUS.INACTIVE)
    .required(),
}).unknown(false);

import Joi from "joi";
import {
  arabicTextSchema,
  englishTextSchema,
} from "../../utils/validation/text-language.js";

export const createHotelSchema = (lang = "ar") => {
  const isArabic = lang === "ar";

  return Joi.object({
    nameEn: englishTextSchema()
      .min(3)
      .max(70)
      .required()
      .messages({
        "string.empty": isArabic
          ? "الاسم بالإنجليزية مطلوب"
          : "English name is required",
        "any.required": isArabic
          ? "الاسم بالإنجليزية مطلوب"
          : "English name is required",
      }),

    nameAr: arabicTextSchema()
      .min(3)
      .max(70)
      .required()
      .messages({
        "string.empty": isArabic
          ? "الاسم العربي مطلوب"
          : "Arabic name is required",
        "any.required": isArabic
          ? "الاسم العربي مطلوب"
          : "Arabic name is required",
      }),

    descriptionEn: englishTextSchema().allow("").max(2000).optional(),
    descriptionAr: arabicTextSchema().allow("").max(2000).optional(),

    stars: Joi.number()
      .messages({
        "number.base": isArabic
          ? "يجب أن يكون عدد النجوم رقماً"
          : "Number of stars must be a number",
        "any.required": isArabic
          ? "عدد النجوم مطلوب"
          : "Number of stars is required",
      })
      .required(),

    hotelType: Joi.string()
      .valid(
        "hotel",
        "resort",
        "apartment",
        "hostel",
        "villa",
        "ryokan",
        "motel",
      )
      .required()
      .messages({
        "any.only": isArabic ? "نوع الفندق غير صالح" : "Invalid hotel type",
        "any.required": isArabic
          ? "نوع الفندق مطلوب"
          : "Hotel type is required",
        "string.empty": isArabic
          ? "نوع الفندق مطلوب"
          : "Hotel type is required",
      }),

    location: Joi.object({
      country: Joi.object({
        ar: Joi.string().allow(""),
        en: Joi.string().allow(""),
        code: Joi.string().allow(""),
      }).default({}),

      city: Joi.object({
        ar: Joi.string().allow(""),
        en: Joi.string().allow(""),
      }).default({}),

      area: Joi.string().allow("").default(""),
      address: Joi.object({
        ar: Joi.string().allow(""),
        en: Joi.string().allow(""),
      }).default({}),

      coordinates: Joi.object({
        lat: Joi.number().min(-90).max(90).allow(null, ""),
        lng: Joi.number().min(-180).max(180).allow(null, ""),
      }).default({}),

      googleMapsLink: Joi.string().allow("").default(""),
    }).default({}),

    distanceFromHaram: Joi.object({
      value: Joi.number().min(0).allow(null, ""),
      unit: Joi.string().valid("m", "km").default("m"),
    }).default({}),

    contact: Joi.object({
      phone: Joi.string().allow(""),

      // .messages({
      //   "string.empty": isArabic
      //     ? "رقم الهاتف مطلوب"
      //     : "Phone number is required",
      //   "any.required": isArabic
      //     ? "رقم الهاتف مطلوب"
      //     : "Phone number is required",
      // })
      email: Joi.string().allow("").email(),

      // .messages({
      //   "string.empty": isArabic
      //     ? "البريد الإلكتروني مطلوب"
      //     : "Email is required",
      //   "string.email": isArabic
      //     ? "البريد الإلكتروني غير صحيح"
      //     : "Invalid email",
      //   "any.required": isArabic
      //     ? "البريد الإلكتروني مطلوب"
      //     : "Email is required",
      // })
      website: Joi.string().allow(""),
      whatsapp: Joi.string().allow(""),
    }).default({}),

    facilities: Joi.alternatives()
      .try(Joi.array().items(Joi.alternatives().try(
        Joi.string(),
        Joi.object({ nameAr: Joi.string().trim().min(1).required(), nameEn: Joi.string().trim().min(1).required() }),
      )), Joi.string(), Joi.allow(null))
      .default([]), // ← default([])

    roomTypes: Joi.array().items(Joi.string()).default([]),

    policies: Joi.object({
      checkIn: Joi.string().allow("").default(""),
      checkOut: Joi.string().allow("").default(""),
      cancellationDays: Joi.number().min(0).allow(null).default(0),
      childPolicy: Joi.string().allow("").default(""),
      petPolicy: Joi.string().allow("").default(""),
    }).default({}),

    isActive: Joi.boolean().default(true),
    isFeatured: Joi.boolean().default(false),
    newImages: Joi.array()
      .items(
        Joi.object({
          url: Joi.string().required(),
          alt: Joi.string().allow(""),
          isMain: Joi.boolean(),
        }),
      )
      .default([]),
    newAttachments: Joi.array()
      .items(
        Joi.object({
          fileName: Joi.string(),
          url: Joi.string().allow("").required(),
          originalName: Joi.string().allow(""),
        }),
      )
      .default([]),
    deleteImages: Joi.array().items(Joi.string()).default([]),
    deleteAttachments: Joi.array().items(Joi.string()).default([]),
  }).unknown(false);
};
// ====================== Update Schema ======================
export const updateHotelSchema = (lang = "ar") => {
  const baseSchema = createHotelSchema(lang);

  return baseSchema.fork(Object.keys(baseSchema.describe().keys), (schema) =>
    schema.optional(),
  );
};

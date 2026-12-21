const messages = Object.freeze({
  ar: Object.freeze({
    "any.required": "الحقل {{field}} مطلوب",
    "any.only": "قيمة الحقل {{field}} غير مسموحة",
    "any.invalid": "قيمة الحقل {{field}} غير صحيحة",
    "string.base": "الحقل {{field}} يجب أن يكون نصًا",
    "string.empty": "الحقل {{field}} لا يمكن أن يكون فارغًا",
    "string.min": "الحقل {{field}} يجب ألا يقل عن {{limit}} أحرف",
    "string.max": "الحقل {{field}} يجب ألا يزيد على {{limit}} أحرف",
    "string.pattern.base": "صيغة الحقل {{field}} غير صحيحة",
    "string.arabicText": "يرجى إدخال الحقل {{field}} باللغة العربية",
    "string.englishText": "يرجى إدخال الحقل {{field}} باللغة الإنجليزية",
    "number.base": "الحقل {{field}} يجب أن يكون رقمًا",
    "number.integer": "الحقل {{field}} يجب أن يكون رقمًا صحيحًا",
    "number.min": "الحقل {{field}} يجب ألا يقل عن {{limit}}",
    "number.max": "الحقل {{field}} يجب ألا يزيد على {{limit}}",
    "date.base": "الحقل {{field}} يجب أن يكون تاريخًا صحيحًا",
    "date.greater": "تاريخ الحقل {{field}} يجب أن يكون بعد {{limit}}",
    "boolean.base": "الحقل {{field}} يجب أن يكون قيمة منطقية",
    "array.base": "الحقل {{field}} يجب أن يكون قائمة",
    "object.base": "الحقل {{field}} يجب أن يكون كائنًا",
    "segment.invalidDates": "وقت وصول المقطع يجب أن يكون بعد وقت المغادرة",
    fallback: "قيمة الحقل {{field}} غير صحيحة",
  }),
  en: Object.freeze({
    "any.required": "{{field}} is required",
    "any.only": "{{field}} contains an unsupported value",
    "any.invalid": "{{field}} is invalid",
    "string.base": "{{field}} must be text",
    "string.empty": "{{field}} cannot be empty",
    "string.min": "{{field}} must contain at least {{limit}} characters",
    "string.max": "{{field}} must contain no more than {{limit}} characters",
    "string.pattern.base": "{{field}} has an invalid format",
    "string.arabicText": "{{field}} must be entered in Arabic",
    "string.englishText": "{{field}} must be entered in English",
    "number.base": "{{field}} must be a number",
    "number.integer": "{{field}} must be an integer",
    "number.min": "{{field}} must be greater than or equal to {{limit}}",
    "number.max": "{{field}} must be less than or equal to {{limit}}",
    "date.base": "{{field}} must be a valid date",
    "date.greater": "{{field}} must be after {{limit}}",
    "boolean.base": "{{field}} must be a boolean",
    "array.base": "{{field}} must be an array",
    "object.base": "{{field}} must be an object",
    "segment.invalidDates": "Segment arrival time must be after departure time",
    fallback: "{{field}} is invalid",
  }),
});

export const formatValidationPath = (path = []) =>
  path.reduce((result, part) =>
    typeof part === "number" ? `${result}[${part}]` : result ? `${result}.${part}` : part,
  "");

const interpolate = (template, params) =>
  template.replace(/{{(\w+)}}/g, (_, key) => String(params[key] ?? ""));

const labels = {
  nameAr: ["الاسم بالعربية", "Arabic name"], nameEn: ["الاسم بالإنجليزية", "English name"],
  hotel: ["الفندق", "Hotel"], price: ["السعر", "Price"], basePrice: ["السعر الأساسي", "Base price"],
  priority: ["الأولوية", "Priority"], periodType: ["نوع الفترة", "Period type"], days: ["الأيام", "Days"],
  startDate: ["تاريخ البداية", "Start date"], endDate: ["تاريخ النهاية", "End date"],
  pricingPeriods: ["فترات التسعير", "Pricing periods"], currency: ["العملة", "Currency"],
  value: ["القيمة", "Value"], rate: ["النسبة", "Rate"], type: ["النوع", "Type"],
  discount: ["الخصم", "Discount"], tax: ["الضريبة", "Tax"],
  descriptionAr: ["الوصف بالعربية", "Arabic description"], descriptionEn: ["الوصف بالإنجليزية", "English description"],
  stars: ["التصنيف", "Rating"], hotelType: ["نوع الفندق", "Property type"], city: ["المدينة", "City"], country: ["الدولة", "Country"],
  totalRooms: ["عدد الغرف", "Number of rooms"], maxAdults: ["البالغون", "Adults"], maxChildren: ["الأطفال", "Children"],
  bedType: ["نوع السرير", "Bed type"], mealPlan: ["خطة الوجبات", "Meal plan"], amenities: ["مرافق الغرفة", "Room amenities"], facilities: ["مرافق الفندق", "Hotel facilities"],
  code: ["رمز الكوبون", "Coupon code"], discountType: ["نوع الخصم", "Discount type"], expiresAt: ["تاريخ الانتهاء", "Expiry date"],
};

const displayValidationPath = (path, lang, fallback) => {
  const parts = Array.isArray(path) ? path : [];
  const last = [...parts].reverse().find((part) => typeof part === "string");
  if (!labels[last] && !parts.includes("pricing") && !parts.includes("pricingPolicy")) return `"${fallback}"`;
  const label = labels[last]?.[lang === "ar" ? 0 : 1] || (lang === "ar" ? "الحقل" : "Field");
  const periodIndex = parts.indexOf("pricingPeriods");
  const index = periodIndex >= 0 ? parts[periodIndex + 1] : undefined;
  return typeof index === "number" ? `${lang === "ar" ? "الفترة" : "Period"} ${index + 1} — ${label}` : label;
};

export const translateJoiError = (detail, language = "ar") => {
  const lang = language === "en" ? "en" : "ar";
  const field = formatValidationPath(detail?.path) || String(detail?.context?.key || "field");
  const limit = detail?.context?.limit;
  const renderedLimit = limit?.key
    ? displayValidationPath(limit.path || [limit.key], lang, formatValidationPath(limit.path || [limit.key]))
    : limit;

  return {
    field,
    message: interpolate(messages[lang][detail?.type] || messages[lang].fallback, {
      field: displayValidationPath(detail?.path, lang, field),
      limit: renderedLimit,
    }),
  };
};

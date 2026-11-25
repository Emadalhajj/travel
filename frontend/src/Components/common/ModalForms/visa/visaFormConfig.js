// src/config/visaFormConfig.js
import { createPricingPolicyFields } from "../shared/pricingPolicyFields";

const normalizeCountryCode = (value) => String(value || "").trim().toUpperCase();

const syncVisaCountry = (countryCode, next, countries = []) => {
  const country = countries.find((item) => item.code === countryCode);
  if (!country) return next;

  return {
    ...next,
    country: { ar: country.nameAr, en: country.nameEn },
  };
};

export const getVisaCountryCode = (visa = {}, countries = []) => {
  const persistedCode = normalizeCountryCode(visa.countryCode);
  const byCode = countries.find((country) => country.code === persistedCode);
  if (byCode || (persistedCode && countries.length === 0)) return persistedCode;

  const byName = countries.find(
    (country) =>
      country.nameAr === visa.country?.ar || country.nameEn === visa.country?.en,
  );
  return byName?.code || "";
};

export const visaFormConfig = (visaTypes = [], countries = []) => ({
  // conditionKey: undefined,   // لا يوجد حقل شرطي هنا (كل الحقول مشتركة)

  commonFields: [
    {
      name: "name.ar",
      labelAr: "الاسم بالعربي",
      labelEn: "Name (Arabic)",
      type: "text",
      col: 6,
      required: true,
      order: 1,
    },
    {
      name: "name.en",
      labelAr: "الاسم بالإنجليزي",
      labelEn: "Name (English)",
      type: "text",
      col: 6,
      required: true,
      order: 1,
    },
    {
      name: "description.ar",
      labelAr: "الوصف بالعربي",
      labelEn: "Description (Arabic)",
      type: "textarea",
      rows: 3,
      col: 6,
      required: true,
      order: 2,
    },
    {
      name: "description.en",
      labelAr: "الوصف بالإنجليزي",
      labelEn: "Description (English)",
      type: "textarea",
      rows: 3,
      col: 6,
      required: true,
      order: 2,
    },
    {
      name: "duration",
      labelAr: "المدة (مثال: 30 يوم)",
      labelEn: "Duration (e.g. 30 days)",
      type: "text",
      col: 4,
      required: true,
      order: 3,
    },
    {
      name: "validity",
      labelAr: "الصلاحية (مثال: 90 يوم)",
      labelEn: "Validity (e.g. 90 days)",
      type: "text",
      col: 4,
      required: true,
      order: 3,
    },
    {
      name: "price",
      labelAr: "السعر (ريال)",
      labelEn: "Price (SAR)",
      type: "number",
      col: 4,
      required: true,
      order: 3,
    },
    {
      name: "estimatedExternalFees",
      labelAr: "الرسوم الخارجية المقدرة للجهة المصدرة (اختياري)",
      labelEn: "Estimated issuer external fees (optional)",
      helpTextAr: "للاستخدام الإداري فقط؛ لا تدخل في سعر البيع أو الاسترداد. يُخصم فقط ما يُثبت فعليًا على الحجز.",
      helpTextEn: "Administrative estimate only; it does not affect the selling price or refund. Only fees confirmed on the booking may be deducted.",
      type: "number",
      min: 0,
      step: 0.01,
      col: 4,
      order: 3,
    },
    ...createPricingPolicyFields({ order: 4 }),

    {
      name: "countryCode",
      labelAr: "الدولة",
      labelEn: "Country",
      type: "select",
      col: 6,
      required: true,
      defaultValue: "SA",
      order: 5,
      options: countries.map((country) => ({
        value: country.code,
        labelAr: country.nameAr,
        labelEn: country.nameEn,
      })),
      onInitialValue: ({ value, initialData, next }) => {
        // Preserve historical names on edit; create forms need the default
        // country's bilingual values even before the user changes the select.
        if (initialData?.country?.ar && initialData?.country?.en) return next;
        return syncVisaCountry(value, next, countries);
      },
      onValueChange: ({ value, next }) => syncVisaCountry(value, next, countries),
    },

    {
      name: "visaType",
      labelAr: "نوع التأشيرة",
      labelEn: "Visa Type",
      type: "select",
      col: 6,
      required: true,
      order: 6,
      options: visaTypes.map((vt) => ({
        value: vt._id,
        labelAr: vt.name?.ar || vt.nameAr,
        labelEn: vt.name?.en || vt.nameEn,
      })),
    },
    {
  name: "isAlwaysAvailable",
  labelAr: "التأشيرة دائمة التوفر",
  labelEn: "Visa is always available",
  type: "checkbox",
  col: 6,
  defaultValue: true,
  order: 6,
},

    {
      name: "isActive",
      labelAr: "نشط",
      labelEn: "Active",
      type: "checkbox",
      col: 12,
      order: 7,
    },

    {
      name: "images",
      labelAr: "صور التأشيرة",
      labelEn: "Visa Images",
      type: "file",
      multiple: true,
      col: 12,
      order: 8,
    },
  ],

  // لا يوجد conditionalFields حالياً
  conditionalFields: {},
});

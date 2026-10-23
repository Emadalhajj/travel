import { PAYMENT_SECTION_OPTIONS } from "../../../constants/payments/paymentConfigurationConstants";

const options = (values) => values.map((value) => typeof value === "string"
  ? { value, labelAr: value, labelEn: value }
  : value);

export const cancellationPolicyServiceOptions = options([
  { value: "ACCOMMODATION", labelAr: "الإقامة / الفندق", labelEn: "Accommodation / Hotel" },
  { value: "TRIP", labelAr: "الرحلة", labelEn: "Trip" },
  { value: "ZIYARAT", labelAr: "الزيارات", labelEn: "Ziyarat" },
  { value: "VISA", labelAr: "التأشيرة", labelEn: "Visa" },
  { value: "EXTRA_SERVICE", labelAr: "الخدمة الإضافية", labelEn: "Extra service" },
]);

export const cancellationPolicyRefundOptions = options([
  { value: "PERCENTAGE", labelAr: "نسبة مئوية", labelEn: "Percentage" },
  { value: "ONE_NIGHT_PENALTY", labelAr: "خصم ليلة واحدة", labelEn: "One-night penalty" },
  { value: "LESS_EXTERNAL_FEES", labelAr: "بعد خصم الرسوم الخارجية", labelEn: "Less external fees" },
]);

export const cancellationPolicyAnchorOptions = options([
  { value: "CHECK_IN", labelAr: "موعد تسجيل الدخول", labelEn: "Check-in" },
  { value: "DEPARTURE_AT", labelAr: "موعد المغادرة", labelEn: "Departure time" },
  { value: "VISA_ISSUED", labelAr: "إصدار التأشيرة", labelEn: "Visa issued" },
  { value: "SERVICE_START", labelAr: "بدء الخدمة", labelEn: "Service start" },
]);

export const cancellationPolicySectionServices = Object.freeze({
  PROGRAM_BOOKING: ["ACCOMMODATION", "TRIP", "ZIYARAT", "VISA", "EXTRA_SERVICE"],
  CUSTOM_PACKAGE: ["ACCOMMODATION", "TRIP", "ZIYARAT", "VISA", "EXTRA_SERVICE"],
  VISA_BOOKING: ["VISA"], HOTEL_BOOKING: ["ACCOMMODATION"], FLIGHT_BOOKING: ["TRIP"],
  ZIYARAT_BOOKING: ["ZIYARAT"], EXTRA_SERVICE_BOOKING: ["EXTRA_SERVICE"], TRANSPORT_BOOKING: [],
});

export const cancellationPolicyServiceAnchors = Object.freeze({
  ACCOMMODATION: "CHECK_IN", TRIP: "DEPARTURE_AT", ZIYARAT: "DEPARTURE_AT",
  VISA: "VISA_ISSUED", EXTRA_SERVICE: "SERVICE_START",
});

const percentageOnly = cancellationPolicyRefundOptions.filter(({ value }) => value === "PERCENTAGE");
const accommodationWindowRefunds = cancellationPolicyRefundOptions
  .filter(({ value }) => ["PERCENTAGE", "ONE_NIGHT_PENALTY"].includes(value));
const externalFeesOnly = cancellationPolicyRefundOptions.filter(({ value }) => value === "LESS_EXTERNAL_FEES");

const clearCalculationRules = (state, serviceType = "") => ({
  ...state, serviceType, anchor: cancellationPolicyServiceAnchors[serviceType] || "", windows: [],
  noShowType: "", noShowValue: "", fulfillmentStartedType: "", fulfillmentStartedValue: "",
  beforeStep: "", beforeStepType: "", beforeStepValue: "", afterStep: "", afterStepType: "",
  afterStepValue: "", irreversibleSupplierCostsAllowed: false, productId: "",
});

const section = (name, labelAr, labelEn, helpTextAr, helpTextEn, order) => ({
  name, type: "section", labelAr, labelEn, helpTextAr, helpTextEn, col: 12, order,
});

const percentageRuleFields = (refundOptions) => [
  { name: "refundType", type: "select", labelAr: "نوع الاسترداد", labelEn: "Refund type", options: refundOptions, required: true, col: 4 },
  { name: "refundValue", type: "number", labelAr: "قيمة الاسترداد (%)", labelEn: "Refund value (%)", min: 0, max: 100, col: 4, condition: { field: "refundType", value: "PERCENTAGE" } },
];

const windowsField = (refundOptions = percentageOnly) => ({
  name: "windows", type: "array", labelAr: "نوافذ الإلغاء", labelEn: "Cancellation windows",
  itemLabelAr: "نافذة", itemLabelEn: "Window", required: true, col: 12, order: 110,
  fields: [
    { name: "minimumHoursBefore", type: "number", labelAr: "الحد الأدنى للساعات قبل الخدمة", labelEn: "Minimum hours before service", required: true, min: 0, col: 4 },
    ...percentageRuleFields(refundOptions),
  ],
});

const standardRules = (serviceType) => [
  section("rulesSection", "قواعد الاسترداد", "Refund rules", "رتّب النوافذ من الأكبر إلى الأصغر.", "Order windows from highest to lowest.", 100),
  windowsField(serviceType === "ACCOMMODATION" ? accommodationWindowRefunds : percentageOnly),
  { name: "noShowType", type: "select", labelAr: "قاعدة عدم الحضور", labelEn: "No-show rule", options: percentageOnly, required: true, col: 6, order: 120 },
  { name: "noShowValue", type: "number", labelAr: "نسبة استرداد عدم الحضور", labelEn: "No-show refund (%)", min: 0, max: 100, col: 6, order: 121, visibleWhen: (state) => state.noShowType === "PERCENTAGE" },
];

const fulfillmentStartedRules = [
  { name: "fulfillmentStartedType", type: "select", labelAr: "القاعدة عند بدء التنفيذ", labelEn: "Fulfillment-started rule", options: percentageOnly, required: true, col: 6, order: 130 },
  { name: "fulfillmentStartedValue", type: "number", labelAr: "نسبة الاسترداد بعد بدء التنفيذ", labelEn: "Refund after fulfillment starts (%)", min: 0, max: 100, col: 6, order: 131, visibleWhen: (state) => state.fulfillmentStartedType === "PERCENTAGE" },
];

const visaRules = [
  section("visaRulesSection", "قواعد حالة التأشيرة", "Visa fulfillment rules", "قواعد مالية مهيكلة مرتبطة بخطوة التنفيذ.", "Structured financial rules tied to fulfillment state.", 100),
  { name: "beforeStep", type: "text", labelAr: "خطوة التنفيذ", labelEn: "Fulfillment step", required: true, defaultValue: "VISA_ISSUED", disabled: true, col: 4, order: 110 },
  { name: "beforeStepType", type: "select", labelAr: "قبل الخطوة", labelEn: "Before step", options: externalFeesOnly, required: true, col: 4, order: 111 },
  { name: "beforeStepValue", type: "number", labelAr: "نسبة ما قبل الخطوة", labelEn: "Before-step value (%)", min: 0, max: 100, col: 4, order: 112, visibleWhen: (state) => state.beforeStepType === "PERCENTAGE" },
  { name: "afterStep", type: "text", labelAr: "عند/بعد خطوة التنفيذ", labelEn: "At/after fulfillment step", required: true, defaultValue: "VISA_ISSUED", disabled: true, col: 4, order: 120 },
  { name: "afterStepType", type: "select", labelAr: "قاعدة عند/بعد الخطوة", labelEn: "At/after-step rule", options: percentageOnly, required: true, col: 4, order: 121 },
  { name: "afterStepValue", type: "number", labelAr: "نسبة عند/بعد الخطوة", labelEn: "At/after-step value (%)", required: true, min: 0, max: 100, col: 4, order: 122, visibleWhen: (state) => state.afterStepType === "PERCENTAGE" },
];

export const createCancellationPolicyFormConfig = (mode = "create", productLookups = {}) => {
  const sameFamily = mode === "edit-as-new-version" || mode === "newVersion";
  return {
    conditionKey: "serviceType",
    commonFields: [
      section("identitySection", "هوية السياسة", "Policy identity", null, null, 0),
      { name: "version", type: "text", labelAr: sameFamily ? "الإصدار الجديد" : "الإصدار", labelEn: sameFamily ? "New version" : "Version", required: true, col: 6, order: 11 },
      { name: "isActive", type: "checkbox", labelAr: "نشط", labelEn: "Active", defaultValue: true, col: 6, order: 12 },
      { name: "nameAr", type: "text", labelAr: "الاسم بالعربية", labelEn: "Arabic name", required: true, col: 6, order: 20 },
      { name: "nameEn", type: "text", labelAr: "الاسم بالإنجليزية", labelEn: "English name", required: true, col: 6, order: 21 },
      section("scopeSection", "نطاق التطبيق", "Applicability", null, null, 30),
      { name: "sectionCode", type: "select", labelAr: "القسم", labelEn: "Section", options: PAYMENT_SECTION_OPTIONS, required: true, disabled: sameFamily, col: 6, order: 40,
        onValueChange: ({ value, next }) => { const allowed = cancellationPolicySectionServices[value] || []; return clearCalculationRules(next, allowed.length === 1 ? allowed[0] : ""); } },
      { name: "serviceType", type: "select", labelAr: "الخدمة", labelEn: "Service", options: (state) => cancellationPolicyServiceOptions.filter(({ value }) => (cancellationPolicySectionServices[state.sectionCode] || []).includes(value)), required: true, disabled: sameFamily, col: 6, order: 41,
        onValueChange: ({ value, next }) => clearCalculationRules(next, value) },
      section("advancedScopeSection", "إعدادات النطاق المتقدمة", "Advanced scope settings", "اختيارية وتزيد أولوية السياسة الأكثر تحديدًا.", "Optional; increases resolver specificity.", 42),
      { name: "countryCode", type: "searchable-select", syncGroup: "country", countryCodeOnly: true, optionLang: "current", labelAr: "الدولة (اختياري)", labelEn: "Country (optional)", disabled: sameFamily, col: 4, order: 43 },
      { name: "supplierId", type: "select", labelAr: "المورد (غير متاح حاليًا)", labelEn: "Supplier (currently unavailable)", options: [], disabled: true, helpTextAr: "لا يوجد مصدر موردين معتمد في النظام الحالي.", helpTextEn: "No authoritative supplier lookup exists in the current system.", col: 4, order: 44 },
      { name: "productId", type: "select", labelAr: "المنتج (اختياري)", labelEn: "Product (optional)", options: (state) => productLookups[state.serviceType] || [], disabled: sameFamily, col: 4, order: 45 },
      section("effectiveSection", "السريان والحساب", "Effective period and calculation", null, null, 50),
      { name: "effectiveFrom", type: "datetime-local", labelAr: "ساري من", labelEn: "Effective from", required: true, col: 4, order: 60 },
      { name: "effectiveTo", type: "datetime-local", labelAr: "ساري حتى", labelEn: "Effective to", col: 4, order: 61 },
      { name: "timezone", type: "text", labelAr: "المنطقة الزمنية", labelEn: "Timezone", required: true, col: 4, order: 62 },
      { name: "anchor", type: "select", labelAr: "مرجع الوقت", labelEn: "Time anchor", options: (state) => cancellationPolicyAnchorOptions.filter(({ value }) => value === cancellationPolicyServiceAnchors[state.serviceType]), required: true, disabled: true, col: 6, order: 63 },
    ],
    conditionalFields: {
      ACCOMMODATION: standardRules("ACCOMMODATION"),
      TRIP: standardRules("TRIP"),
      ZIYARAT: standardRules("ZIYARAT"),
      VISA: visaRules,
      EXTRA_SERVICE: [...standardRules("EXTRA_SERVICE"), ...fulfillmentStartedRules,
        { name: "irreversibleSupplierCostsAllowed", type: "checkbox", labelAr: "السماح بتكاليف المورد المثبتة", labelEn: "Allow verified supplier costs", col: 12, order: 140 }],
    },
  };
};

const present = (value) => value !== undefined && value !== null && value !== "";
const conditionalRule = (type, value, step) => type ? {
  ...(step !== undefined ? { step: step || "" } : {}), refundType: type,
  ...(present(value) ? { refundValue: Number(value) } : {}),
} : undefined;

export const buildCancellationPolicyPayload = (data) => {
  const payload = {
    ...data,
    windows: (data.windows || []).map((rule) => ({
      minimumHoursBefore: Number(rule.minimumHoursBefore), refundType: rule.refundType,
      ...(present(rule.refundValue) ? { refundValue: Number(rule.refundValue) } : {}),
    })).sort((a, b) => b.minimumHoursBefore - a.minimumHoursBefore),
    deductions: { irreversibleSupplierCostsAllowed: Boolean(data.irreversibleSupplierCostsAllowed) },
    supplierCancellation: data.supplierCancellation || { resolutions: ["FULL_REFUND"], customerApprovalRequiredForAlternatives: true },
  };
  payload.noShow = conditionalRule(data.noShowType, data.noShowValue);
  payload.fulfillmentStarted = conditionalRule(data.fulfillmentStartedType, data.fulfillmentStartedValue);
  payload.beforeFulfillmentStep = conditionalRule(data.beforeStepType, data.beforeStepValue, data.beforeStep);
  payload.atOrAfterFulfillmentStep = conditionalRule(data.afterStepType, data.afterStepValue, data.afterStep);
  ["noShowType", "noShowValue", "fulfillmentStartedType", "fulfillmentStartedValue", "beforeStep",
    "beforeStepType", "beforeStepValue", "afterStep", "afterStepType", "afterStepValue",
    "irreversibleSupplierCostsAllowed"].forEach((key) => delete payload[key]);
  if (!present(payload.effectiveTo)) delete payload.effectiveTo;
  delete payload.code;
  Object.keys(payload).forEach((key) => payload[key] === undefined && delete payload[key]);
  return payload;
};

const dateInput = (value) => value ? new Date(value).toISOString().slice(0, 16) : "";
export const cancellationPolicyToFormData = (policy, mode) => ({
  ...policy,
  _id: undefined,
  version: mode === "create" ? policy?.version || "" : "",
  code: mode === "clone" ? "" : policy?.code || "",
  effectiveFrom: mode === "create" ? dateInput(policy?.effectiveFrom) : "",
  effectiveTo: mode === "create" ? dateInput(policy?.effectiveTo) : "",
  isActive: true,
  noShowType: policy?.noShow?.refundType || "",
  noShowValue: policy?.noShow?.refundValue ?? "",
  fulfillmentStartedType: policy?.fulfillmentStarted?.refundType || "",
  fulfillmentStartedValue: policy?.fulfillmentStarted?.refundValue ?? "",
  beforeStep: policy?.beforeFulfillmentStep?.step || "",
  beforeStepType: policy?.beforeFulfillmentStep?.refundType || "",
  beforeStepValue: policy?.beforeFulfillmentStep?.refundValue ?? "",
  afterStep: policy?.atOrAfterFulfillmentStep?.step || "",
  afterStepType: policy?.atOrAfterFulfillmentStep?.refundType || "",
  afterStepValue: policy?.atOrAfterFulfillmentStep?.refundValue ?? "",
  irreversibleSupplierCostsAllowed: Boolean(policy?.deductions?.irreversibleSupplierCostsAllowed),
});

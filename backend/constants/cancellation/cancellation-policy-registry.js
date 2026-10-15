export const CANCELLATION_POLICY_CODES = Object.freeze({
  HOTEL: "HOTEL_STANDARD",
  TRIP: "TRIP_STANDARD",
  ZIYARAT: "ZIYARAT_STANDARD",
  VISA: "VISA_STANDARD",
  EXTRA_SERVICE: "EXTRA_SERVICE_STANDARD",
});

export const CANCELLATION_POLICY_REGISTRY_VERSION = "2026-01";
export const TERMS_VERSION = "2026-01";
export const PRIVACY_VERSION = "2026-01";

const percentage = (minimumHoursBefore, value) => ({
  minimumHoursBefore,
  refundType: "PERCENTAGE",
  refundValue: value,
});

const supplierCancellation = Object.freeze({
  resolutions: ["FULL_REFUND", "FREE_RESCHEDULE", "FREE_REPLACEMENT"],
  customerApprovalRequiredForAlternatives: true,
});

export const CANCELLATION_POLICY_REGISTRY = Object.freeze({
  [CANCELLATION_POLICY_CODES.HOTEL]: Object.freeze({
    policyCode: CANCELLATION_POLICY_CODES.HOTEL,
    version: CANCELLATION_POLICY_REGISTRY_VERSION,
    serviceType: "ACCOMMODATION",
    anchor: "CHECK_IN",
    timezone: "Asia/Riyadh",
    windows: [
      percentage(72, 100),
      { minimumHoursBefore: 24, refundType: "ONE_NIGHT_PENALTY" },
      percentage(0, 0),
    ],
    noShow: { refundType: "PERCENTAGE", refundValue: 0 },
    supplierCancellation,
  }),
  [CANCELLATION_POLICY_CODES.TRIP]: Object.freeze({
    policyCode: CANCELLATION_POLICY_CODES.TRIP,
    version: CANCELLATION_POLICY_REGISTRY_VERSION,
    serviceType: "TRIP",
    anchor: "DEPARTURE_AT",
    timezone: "Asia/Riyadh",
    windows: [percentage(72, 100), percentage(24, 50), percentage(0, 0)],
    noShow: { refundType: "PERCENTAGE", refundValue: 0 },
    supplierCancellation,
  }),
  [CANCELLATION_POLICY_CODES.ZIYARAT]: Object.freeze({
    policyCode: CANCELLATION_POLICY_CODES.ZIYARAT,
    version: CANCELLATION_POLICY_REGISTRY_VERSION,
    serviceType: "ZIYARAT",
    anchor: "DEPARTURE_AT",
    timezone: "Asia/Riyadh",
    windows: [percentage(48, 100), percentage(12, 50), percentage(0, 0)],
    noShow: { refundType: "PERCENTAGE", refundValue: 0 },
    supplierCancellation,
  }),
  [CANCELLATION_POLICY_CODES.VISA]: Object.freeze({
    policyCode: CANCELLATION_POLICY_CODES.VISA,
    version: CANCELLATION_POLICY_REGISTRY_VERSION,
    serviceType: "VISA",
    anchor: "VISA_ISSUED",
    timezone: "Asia/Riyadh",
    windows: [],
    beforeFulfillmentStep: {
      step: "VISA_ISSUED",
      refundType: "LESS_EXTERNAL_FEES",
    },
    atOrAfterFulfillmentStep: {
      step: "VISA_ISSUED",
      refundType: "PERCENTAGE",
      refundValue: 0,
    },
    supplierCancellation,
  }),
  [CANCELLATION_POLICY_CODES.EXTRA_SERVICE]: Object.freeze({
    policyCode: CANCELLATION_POLICY_CODES.EXTRA_SERVICE,
    version: CANCELLATION_POLICY_REGISTRY_VERSION,
    serviceType: "EXTRA_SERVICE",
    anchor: "SERVICE_START",
    timezone: "Asia/Riyadh",
    windows: [percentage(24, 100), percentage(6, 50), percentage(0, 0)],
    noShow: { refundType: "PERCENTAGE", refundValue: 0 },
    fulfillmentStarted: { refundType: "PERCENTAGE", refundValue: 0 },
    deductions: { irreversibleSupplierCostsAllowed: true },
    supplierCancellation,
  }),
});

export const LEGAL_DOCUMENTS = Object.freeze({
  terms: Object.freeze({
    version: TERMS_VERSION,
    titleAr: "الشروط والأحكام",
    titleEn: "Terms and Conditions",
    textAr: "أوافق على شروط الحجز والدفع وسياسة الإلغاء والاسترداد المعروضة لهذا الحجز.",
    textEn: "I agree to the booking, payment, cancellation and refund terms shown for this booking.",
  }),
  privacy: Object.freeze({
    version: PRIVACY_VERSION,
    titleAr: "سياسة الخصوصية",
    titleEn: "Privacy Policy",
    textAr: "أوافق على معالجة بيانات الحجز والمسافرين لتنفيذ الخدمات المطلوبة.",
    textEn: "I agree to the processing of booking and traveler data to provide the requested services.",
  }),
});

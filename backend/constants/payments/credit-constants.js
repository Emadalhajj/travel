/*
=====================================================
Credit (Pay Later) Constants
=====================================================

حالة موافقة الائتمان مستقلة عن PaymentTransaction.status:
الموافقة لا تعني تحصيلًا ماليًا، فلا تُستخدم CAPTURED أو SUCCESS لها.
=====================================================
*/

export const CREDIT_APPROVAL_STATUSES = Object.freeze({
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  EXPIRED: "EXPIRED",
});

export const CREDIT_APPROVAL_STATUS_VALUES = Object.freeze(
  Object.values(CREDIT_APPROVAL_STATUSES),
);

/*
RESERVING حالة وسيطة قصيرة تمنع اعتماد المعاملة نفسها مرتين متزامنتين
قبل زيادة الرصيد المستخدم على حساب العميل.
*/
export const CREDIT_RESERVATION_STATUSES = Object.freeze({
  NONE: "NONE",
  RESERVING: "RESERVING",
  RESERVED: "RESERVED",
  RELEASED: "RELEASED",
});

export const CREDIT_RESERVATION_STATUS_VALUES = Object.freeze(
  Object.values(CREDIT_RESERVATION_STATUSES),
);

export const CREDIT_APPROVAL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CREDIT_DEFAULT_TERMS_DAYS = 30;
export const CREDIT_MAX_TERMS_DAYS = 365;
export const CREDIT_MAX_LIMIT = 1_000_000_000;

// الأرقام المالية بمنزلتين عشريتين؛ الهامش يمنع خطأ الفاصلة العائمة عند المقارنة.
export const CREDIT_AMOUNT_TOLERANCE = 0.005;

/*
=====================================================
Payment Configuration Constants
=====================================================
*/
import { CURRENCY_OPTIONS } from "../currencies";

export const PAYMENT_SECTION_CODES = {
  PROGRAM_BOOKING: "PROGRAM_BOOKING",
  CUSTOM_PACKAGE: "CUSTOM_PACKAGE",
  VISA_BOOKING: "VISA_BOOKING",
  FLIGHT_BOOKING: "FLIGHT_BOOKING",
  HOTEL_BOOKING: "HOTEL_BOOKING",
  TRANSPORT_BOOKING: "TRANSPORT_BOOKING",
  ZIYARAT_BOOKING: "ZIYARAT_BOOKING",
  EXTRA_SERVICE_BOOKING: "EXTRA_SERVICE_BOOKING",
};

export const resolvePaymentSectionCode = (draftBooking = {}) => {
  const draft = draftBooking || {};

  if (
    draft.bookingContext === "SERVICE" &&
    ["FLIGHT", "TRIP"].includes(draft.serviceType)
  ) {
    return PAYMENT_SECTION_CODES.FLIGHT_BOOKING;
  }

  if (draft.bookingContext === "SERVICE") {
    const serviceSections = {
      ACCOMMODATION: PAYMENT_SECTION_CODES.HOTEL_BOOKING,
      HOTEL: PAYMENT_SECTION_CODES.HOTEL_BOOKING,
      VISA: PAYMENT_SECTION_CODES.VISA_BOOKING,
      TRANSPORT: PAYMENT_SECTION_CODES.TRANSPORT_BOOKING,
      ZIYARAT: PAYMENT_SECTION_CODES.ZIYARAT_BOOKING,
      EXTRA_SERVICE: PAYMENT_SECTION_CODES.EXTRA_SERVICE_BOOKING,
    };
    return serviceSections[draft.serviceType] || PAYMENT_SECTION_CODES.CUSTOM_PACKAGE;
  }

  if (draft.bookingContext === "READY_PACKAGE") {
    return PAYMENT_SECTION_CODES.PROGRAM_BOOKING;
  }

  return PAYMENT_SECTION_CODES.CUSTOM_PACKAGE;
};

export const PAYMENT_CONFIGURATION_TYPES = {
  PROVIDER: "PROVIDER",
  BANK_ACCOUNT: "BANK_ACCOUNT",
  MANUAL: "MANUAL",
};

export const resolveAuthoritativePricingTotal = (pricing = {}) => {
  const total = Number(pricing?.total);
  if (Number.isFinite(total) && total >= 0) return total;

  const legacyTotal = Number(pricing?.totalPrice);
  return Number.isFinite(legacyTotal) && legacyTotal >= 0 ? legacyTotal : 0;
};

/*
=====================================================
Payment Method Groups
=====================================================

يجب أن تطابق القواعد الموجودة في Backend.
=====================================================
*/

export const BANK_ACCOUNT_PAYMENT_METHODS = ["BANK_TRANSFER"];

export const PROVIDER_PAYMENT_METHODS = [
  "CARD",
  "MADA",
  "VISA",
  "MASTERCARD",
  "APPLE_PAY",
  "STC_PAY",
  "SADAD",
];

export const MANUAL_PAYMENT_METHODS = ["CASH", "CREDIT", "ADVANCE_BALANCE"];

/*
طرق الدفع التجارية التي يسمح المسؤول بإنشاء
PaymentConfiguration مستقلة لها.

أما MADA / VISA / MASTERCARD / APPLE_PAY / STC_PAY
فتبقى Capabilities داخل PaymentProvider.
*/
export const PAYMENT_CONFIGURATION_METHOD_CODES =
  Object.freeze([
    "BANK_TRANSFER",
    "SADAD",
    "CARD",
    "CREDIT",
    "CASH",
    "ADVANCE_BALANCE",
  ]);

/*
=====================================================
Public Payment Display Groups
=====================================================

هذه المجموعات خاصة بطريقة عرض وسائل الدفع للعميل.

مهم:
- لا تغير configurationType.
- لا تغير paymentMethodCode.
- هي فقط طبقة Presentation لتجميع الطرق المتشابهة.
=====================================================
*/

export const PUBLIC_PAYMENT_GROUPS = Object.freeze({
  ONLINE: "ONLINE",
  BANK_TRANSFER: "BANK_TRANSFER",
  SADAD: "SADAD",
  BNPL: "BNPL",
  CASH: "CASH",
  ADVANCE_BALANCE: "ADVANCE_BALANCE",
});

export const ONLINE_PAYMENT_METHODS = Object.freeze([
  "CARD",
  "MADA",
  "VISA",
  "MASTERCARD",
  "APPLE_PAY",
  "STC_PAY",
]);

export const BNPL_PAYMENT_METHODS = Object.freeze([
  "CREDIT",
  "TABBY",
  "TAMARA",
]);

export const getPublicPaymentGroupCode = (
  paymentMethodCode,
) => {
  const code = String(
    paymentMethodCode || "",
  ).toUpperCase();

  if (
    ONLINE_PAYMENT_METHODS.includes(code)
  ) {
    return PUBLIC_PAYMENT_GROUPS.ONLINE;
  }

  if (code === "BANK_TRANSFER") {
    return PUBLIC_PAYMENT_GROUPS.BANK_TRANSFER;
  }

  if (code === "SADAD") {
    return PUBLIC_PAYMENT_GROUPS.SADAD;
  }

  if (
    BNPL_PAYMENT_METHODS.includes(code)
  ) {
    return PUBLIC_PAYMENT_GROUPS.BNPL;
  }

  if (code === "CASH") {
    return PUBLIC_PAYMENT_GROUPS.CASH;
  }

  if (code === "ADVANCE_BALANCE") {
    return PUBLIC_PAYMENT_GROUPS.ADVANCE_BALANCE;
  }

  return "";
};

/*
=====================================================
Group Public Payment Configurations
=====================================================
*/

export const groupPublicPaymentConfigurations = (
  configurations = [],
) => {
  const groups = new Map();

  configurations.forEach(
    (configuration) => {
      const groupCode =
        getPublicPaymentGroupCode(
          configuration.paymentMethodCode,
        );

      if (!groupCode) {
        return;
      }

      if (!groups.has(groupCode)) {
        groups.set(groupCode, {
          code: groupCode,
          configurations: [],
        });
      }

      groups
        .get(groupCode)
        .configurations.push(
          configuration,
        );
    },
  );

  return Array.from(groups.values());
};

/*
=====================================================
Primary Configuration Resolver
=====================================================

في الدفع الإلكتروني نفضل CARD إذا كان موجودًا،
ثم نستخدم أول إعداد متاح كدعم للسجلات القديمة.
=====================================================
*/

export const resolvePrimaryPaymentConfiguration = (
  configurations = [],
) => {
  if (!configurations.length) {
    return null;
  }

  const cardConfiguration =
    configurations.find(
      (configuration) =>
        configuration.paymentMethodCode ===
        "CARD",
    );

  return (
    cardConfiguration ||
    [...configurations].sort(
      (a, b) =>
        Number(a.sortOrder || 0) -
        Number(b.sortOrder || 0),
    )[0]
  );
};

export const DISABLED_PAYMENT_METHOD_CODES =
  Object.freeze([
    "ONLINE_PAYMENT",
  ]);

export const isPaymentMethodAvailableForConfiguration = (
  paymentMethod,
) =>
  Boolean(
    paymentMethod?.code &&
      paymentMethod.isActive !==
        false &&
      PAYMENT_CONFIGURATION_METHOD_CODES.includes(
        String(paymentMethod.code)
          .trim()
          .toUpperCase(),
      ) &&
      !DISABLED_PAYMENT_METHOD_CODES.includes(
        paymentMethod.code,
      ),
  );

/*
=====================================================
Section Options
=====================================================
*/

export const PAYMENT_SECTION_OPTIONS = [
  {
    value: PAYMENT_SECTION_CODES.PROGRAM_BOOKING,
    labelAr: "حجز برامج العمرة",
    labelEn: "Umrah Program Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.CUSTOM_PACKAGE,
    labelAr: "الباقات المخصصة",
    labelEn: "Custom Packages",
  },
  {
    value: PAYMENT_SECTION_CODES.VISA_BOOKING,
    labelAr: "طلبات التأشيرات",
    labelEn: "Visa Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.FLIGHT_BOOKING,
    labelAr: "حجز الرحلات",
    labelEn: "Flight Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.HOTEL_BOOKING,
    labelAr: "حجز الفنادق",
    labelEn: "Hotel Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.TRANSPORT_BOOKING,
    labelAr: "حجز خدمات النقل",
    labelEn: "Transport Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.ZIYARAT_BOOKING,
    labelAr: "حجز الزيارات",
    labelEn: "Ziyarat Booking",
  },
  {
    value: PAYMENT_SECTION_CODES.EXTRA_SERVICE_BOOKING,
    labelAr: "حجز الخدمات الإضافية",
    labelEn: "Extra Service Booking",
  },
];

/*
=====================================================
Currency Options
=====================================================
*/

export const PAYMENT_CURRENCY_OPTIONS = CURRENCY_OPTIONS;

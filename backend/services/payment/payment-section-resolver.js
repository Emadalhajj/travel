import { PAYMENT_SECTION_CODES } from "../../constants/payments/payment-section-codes.js";

export const resolveDraftPaymentSectionCode = (draft = {}) => {
  // Mixed carts retain the primary service's payment section and legal terms.
  // In particular HOTEL + TRIP + VISA uses HOTEL_BOOKING; standalone VISA uses
  // VISA_BOOKING. This keeps existing transactions and configurations stable.
  if (draft.bookingContext === "SERVICE" && ["FLIGHT", "TRIP"].includes(draft.serviceType)) return PAYMENT_SECTION_CODES.FLIGHT_BOOKING;
  if (draft.bookingContext === "SERVICE") {
    return ({
      ACCOMMODATION: PAYMENT_SECTION_CODES.HOTEL_BOOKING,
      HOTEL: PAYMENT_SECTION_CODES.HOTEL_BOOKING,
      VISA: PAYMENT_SECTION_CODES.VISA_BOOKING,
      TRANSPORT: PAYMENT_SECTION_CODES.TRANSPORT_BOOKING,
      ZIYARAT: PAYMENT_SECTION_CODES.ZIYARAT_BOOKING,
      EXTRA_SERVICE: PAYMENT_SECTION_CODES.EXTRA_SERVICE_BOOKING,
    })[draft.serviceType] || PAYMENT_SECTION_CODES.CUSTOM_PACKAGE;
  }
  return draft.bookingContext === "READY_PACKAGE" ? PAYMENT_SECTION_CODES.PROGRAM_BOOKING : PAYMENT_SECTION_CODES.CUSTOM_PACKAGE;
};


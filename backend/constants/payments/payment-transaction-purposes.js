/*
 * A payment transaction normally settles a DraftBooking/Booking. Advance
 * top-ups are the sole exception: they are verified money received for a
 * user's prepaid account and therefore have no booking target.
 */
export const PAYMENT_TRANSACTION_PURPOSES = Object.freeze({
  BOOKING_PAYMENT: "BOOKING_PAYMENT",
  ADVANCE_TOP_UP: "ADVANCE_TOP_UP",
  ADVANCE_WITHDRAWAL: "ADVANCE_WITHDRAWAL",
});

export const PAYMENT_TRANSACTION_PURPOSE_VALUES = Object.freeze(
  Object.values(PAYMENT_TRANSACTION_PURPOSES),
);

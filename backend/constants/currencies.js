export const DEFAULT_CURRENCY = "SAR";

// Launch selling boundary. SUPPORTED_CURRENCIES remains the historical/storage
// contract so existing multi-currency records stay readable.
export const V1_SELLING_CURRENCIES = Object.freeze([DEFAULT_CURRENCY]);

export const SUPPORTED_CURRENCIES = Object.freeze([
  "SAR",
  "USD",
  "EUR",
  "GBP",
  "AED",
  "EGP",
  "TRY",
]);

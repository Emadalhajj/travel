import assert from "node:assert/strict";
import test from "node:test";

test("checkout uses the supplied transaction without repricing or creating another", async (t) => {
  const calls = { price: 0, create: 0, gateway: null };
  const mock = (path, namedExports) => t.mock.module(new URL(path, import.meta.url), { namedExports });
  const draft = { _id: "draft-1", status: "draft", user: "user-1", customer: {} };
  const transaction = { _id: "payment-1", draftBooking: "draft-1", paymentConfigurationId: "config-1", methodCode: "MADA", amount: 123.45, currency: "SAR", paymentReference: "saved-ref", user: "user-1" };
  const provider = { _id: "provider-1", code: "TEST", supportedPaymentMethods: ["MADA"] };
  t.mock.module(new URL("../../models/payments/payment-provider-model.js", import.meta.url), { defaultExport: { findOne: () => ({ select: async () => provider }) } });
  mock("../../services/pricing/draft-pricing-service.js", { buildAuthoritativeDraftQuote: () => { calls.price++; throw Error("unexpected pricing"); }, pricingQuoteChanged: () => false });
  mock("../../services/draft-bookings/draft-booking-service.js", { buildBookingPricingFromDraft: () => { calls.price++; throw Error("unexpected pricing"); } });
  mock("../../services/pricing/coupon-service.js", { claimDraftCoupon: async () => {}, releaseDraftCouponClaim: async () => {}, resolveCouponForDraft: async () => { throw Error("unexpected coupon lookup"); } });
  mock("../../services/availability/accommodation-availability-service.js", { assertDraftAccommodationAvailable: async () => {} });
  mock("../../services/draft-bookings/draft-inventory-hold-service.js", { ensureDraftInventoryHoldService: async () => null });
  mock("../../services/booking/inventory-hold-service.js", { releaseInventoryHoldService: async () => {}, updateInventoryHoldExpiryService: async () => null });
  mock("../../services/notifications/payment-notification-service.js", { sendPaymentFailedNotification: async () => {} });
  mock("../../services/payment/providers/payment-provider-factory.js", { createProviderCheckout: async (args) => { calls.gateway = args; return { checkoutId: "checkout-1" }; }, getProviderCheckoutPresentation: async () => ({}) });
  mock("../../services/payment/paymentTransaction-service.js", { createPaymentTransactionService: async () => { calls.create++; throw Error("unexpected transaction"); }, findPaymentTransactionService: async () => transaction, initializeExternalFulfillmentService: async () => {}, markPaymentTransactionFailedService: async () => {}, markProviderHandoffStartedService: async () => transaction, attachProviderCheckoutService: async () => {}, updatePaymentTransactionStatusService: async () => ({ ...transaction, status: "processing" }) });
  const { createPaymentCheckoutSessionService } = await import("../../services/payment/payment-checkout-service.js");
  await createPaymentCheckoutSessionService({ draft, transaction, paymentConfiguration: { _id: "config-1", configurationType: "PROVIDER", paymentMethodCode: "MADA", providerId: "provider-1" } });
  assert.equal(calls.price, 0);
  assert.equal(calls.create, 0);
  assert.equal(calls.gateway.amount, 123.45);
  assert.equal(calls.gateway.currency, "SAR");
  assert.equal(calls.gateway.merchantTransactionId, "saved-ref");
});

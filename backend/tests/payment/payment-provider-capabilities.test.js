import assert from "node:assert/strict";
import test from "node:test";

import {
  getPaymentProviderCapabilities,
  PAYMENT_PROVIDER_CAPABILITIES,
  supportsPaymentProviderCapability,
} from "../../services/payment/providers/payment-provider-factory.js";

for (const providerCode of ["STRIPE", "HYPERPAY"]) {
  test(`${providerCode} declares the complete provider capability contract`, () => {
    const capabilities = getPaymentProviderCapabilities(providerCode);
    assert.deepEqual(Object.keys(capabilities).sort(), [
      "authorize",
      "cancel",
      "capture",
      "idempotency",
      "partialRefund",
      "reconciliation",
      "refund",
      "webhook",
    ]);
    assert.equal(capabilities.reconciliation, true);
    assert.equal(capabilities.partialRefund, providerCode === "STRIPE");
  });
}

test("unsupported providers fail through a normalized domain error", () => {
  assert.throws(
    () => getPaymentProviderCapabilities("UNKNOWN_PROVIDER"),
    (error) =>
      error?.message === "PAYMENT_PROVIDER_UNSUPPORTED" &&
      error?.statusCode === 400,
  );
});

test("Stripe explicitly declares its implemented partial-refund contract", () => {
  assert.equal(
    supportsPaymentProviderCapability(
      "STRIPE",
      PAYMENT_PROVIDER_CAPABILITIES.PARTIAL_REFUND,
    ),
    true,
  );
});

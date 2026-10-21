import assert from "node:assert/strict";
import test from "node:test";

import {
  createPaymentProviderSchema,
  validatePaymentProviderData,
} from "../../services/validators/payment/payment-provider-validation.js";

const provider = (credentials) => ({
  code: "STRIPE",
  nameAr: "سترايب اختبار",
  nameEn: "Stripe Test",
  environment: "TEST",
  baseUrl: "https://api.stripe.com",
  supportedPaymentMethods: ["CARD"],
  credentials,
});

test("Stripe TEST provider accepts only matching TEST credential families", () => {
  const value = validatePaymentProviderData({
    schema: createPaymentProviderSchema,
    data: provider({
      secretKey: "sk_test_example",
      publishableKey: "pk_test_example",
      webhookSecret: "whsec_example",
    }),
  });
  assert.equal(value.environment, "TEST");
});

test("Stripe TEST provider rejects missing or LIVE publishable keys", () => {
  assert.throws(
    () => validatePaymentProviderData({
      schema: createPaymentProviderSchema,
      data: provider({ secretKey: "sk_test_example", webhookSecret: "whsec_example" }),
    }),
    (error) => error.field === "credentials.publishableKey",
  );
  assert.throws(
    () => validatePaymentProviderData({
      schema: createPaymentProviderSchema,
      data: provider({
        secretKey: "sk_test_example",
        publishableKey: "pk_live_example",
        webhookSecret: "whsec_example",
      }),
    }),
    (error) => error.field === "credentials.publishableKey",
  );
});

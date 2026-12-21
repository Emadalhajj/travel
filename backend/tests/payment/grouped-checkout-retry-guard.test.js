import assert from "node:assert/strict";
import test from "node:test";
import { assertGroupedCheckoutAttemptResumable } from "../../services/payment/payment-checkout-service.js";

test("grouped checkout refuses terminal attempts while preserving legacy behavior", () => {
  for (const status of ["initiated", "pending", "processing"]) {
    assert.doesNotThrow(() => assertGroupedCheckoutAttemptResumable({ paymentGroupKey: "group", status }));
  }
  for (const status of ["captured", "success", "failed", "authorized", "refunded", ""]) {
    assert.throws(() => assertGroupedCheckoutAttemptResumable({ paymentGroupKey: "group", status }), ({ code }) => code === "PAYMENT_PROVIDER_RESULT_UNCERTAIN");
  }
  assert.doesNotThrow(() => assertGroupedCheckoutAttemptResumable({ status: "failed" }));
});

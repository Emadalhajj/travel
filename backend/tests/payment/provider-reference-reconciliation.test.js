import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  classifyVerifiedProviderReference,
} from "../../services/payment/paymentTransaction-service.js";

test("verified provider reference fills an empty transaction reference", () => {
  assert.equal(classifyVerifiedProviderReference({
    currentReference: "",
    verifiedReference: "pi_verified",
    checkoutId: "cs_checkout",
  }), "SET");
});

test("repeated verification with the same authoritative reference is idempotent", () => {
  assert.equal(classifyVerifiedProviderReference({
    currentReference: "pi_verified",
    verifiedReference: "pi_verified",
    checkoutId: "cs_checkout",
  }), "NOOP");
});

test("a temporary checkout reference can be promoted to PaymentIntent", () => {
  assert.equal(classifyVerifiedProviderReference({
    currentReference: "cs_checkout",
    verifiedReference: "pi_verified",
    checkoutId: "cs_checkout",
  }), "PROMOTE");
});

test("a different authoritative provider reference conflicts", () => {
  assert.equal(classifyVerifiedProviderReference({
    currentReference: "pi_original",
    verifiedReference: "pi_different",
    checkoutId: "cs_checkout",
  }), "CONFLICT");
});

test("successful Stripe verification requires a non-empty provider reference", () => {
  assert.equal(classifyVerifiedProviderReference({
    currentReference: "",
    verifiedReference: "",
    checkoutId: "cs_checkout",
  }), "MISSING_VERIFIED_REFERENCE");
});

test("capture fails closed before claiming or calling an external provider", async () => {
  const source = await readFile(
    new URL("../../services/payment/payment-transaction-admin-service.js", import.meta.url),
    "utf8",
  );
  const referenceGuard = source.indexOf('!String(transaction.providerReference || "").trim()');
  const claim = source.indexOf("const claim = await claimFinancialOperation", referenceGuard);
  const providerCall = source.indexOf("await executeExternalProviderOperation", referenceGuard);

  assert.ok(referenceGuard >= 0);
  assert.ok(referenceGuard < claim);
  assert.ok(referenceGuard < providerCall);
});

test("authorized same-status verification reconciles before the PA early return", async () => {
  const source = await readFile(
    new URL("../../services/payment/complete-provider-payment-service.js", import.meta.url),
    "utf8",
  );
  const reconciliation = source.indexOf("await reconcileVerifiedProviderReferenceService");
  const paBranch = source.indexOf('String(verification.paymentType || "").toUpperCase() === "PA"');

  assert.ok(reconciliation >= 0);
  assert.ok(paBranch > reconciliation);
});

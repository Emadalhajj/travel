import assert from "node:assert/strict";
import test from "node:test";
import { hasHyperPayFxMerchantApproval } from "../../services/payment/payment-provider-service.js";

test("FX approval is tied to entity, environment, currency, method, evidence and expiry", () => {
  const provider = { code: "HYPERPAY", environment: "TEST", credentials: { entityId: "test-entity" } };
  const entry = { entityId: "test-entity", environment: "TEST", currency: "USD", paymentMethodCode: "CARD", evidenceReference: "test-reference", validUntil: "2099-01-01T00:00:00Z" };
  const check = (value, changes = {}) => hasHyperPayFxMerchantApproval({ provider, currency: "USD", paymentMethodCode: "CARD", env: { HYPERPAY_FX_MERCHANT_APPROVALS: value }, ...changes });
  assert.equal(check(JSON.stringify([entry])), true);
  for (const changed of [{ entityId: "other" }, { environment: "LIVE" }, { currency: "SAR" }, { paymentMethodCode: "MADA" }, { evidenceReference: "" }, { validUntil: "2000-01-01T00:00:00Z" }, { validUntil: "invalid" }]) assert.equal(check(JSON.stringify([{ ...entry, ...changed }])), false);
  assert.equal(check("not-json"), false);
  assert.equal(check("[]"), false);
  assert.equal(check(JSON.stringify([entry]), { provider: { ...provider, credentials: {} } }), false);
});

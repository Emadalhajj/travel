import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES, V1_SELLING_CURRENCIES } from
  "../../constants/currencies.js";
import { assertV1SellingCurrency } from
  "../../services/payment/initialize-public-payment-service.js";
import { deriveBankTransferSla } from
  "../../services/payment/bank-transfer-sla-service.js";
import { validateStartupEnvironment } from "../../config/environment.js";

test("V1 checkout boundary accepts SAR only while historical currencies remain supported", () => {
  assert.equal(DEFAULT_CURRENCY, "SAR");
  assert.deepEqual(V1_SELLING_CURRENCIES, ["SAR"]);
  assert.equal(assertV1SellingCurrency("sar"), "SAR");
  assert.throws(() => assertV1SellingCurrency("USD"),
    (error) => error.code === "SELLING_CURRENCY_NOT_AVAILABLE");
  assert.ok(SUPPORTED_CURRENCIES.includes("USD"));
});

test("bank transfer SLA escalates after six business hours and requires review at 24h", () => {
  const submittedAt = new Date("2026-10-15T10:00:00.000Z");
  const beforeTarget = deriveBankTransferSla({ submittedAt,
    now: new Date("2026-10-15T15:59:59.999Z") });
  const atTarget = deriveBankTransferSla({ submittedAt,
    now: new Date("2026-10-15T16:00:00.000Z") });
  const atMaximum = deriveBankTransferSla({ submittedAt,
    now: new Date("2026-10-16T10:00:00.000Z") });
  assert.equal(beforeTarget.operationalEscalation, false);
  assert.equal(atTarget.operationalEscalation, true);
  assert.equal(atTarget.requiresAdminEscalation, false);
  assert.equal(atMaximum.requiresAdminEscalation, true);
});

test("business-hour target excludes Riyadh Friday and Saturday", () => {
  const sla = deriveBankTransferSla({
    submittedAt: new Date("2026-10-15T22:00:00.000Z"),
    now: new Date("2026-10-18T04:00:00.000Z"),
  });
  assert.equal(sla.reviewTargetAt.getUTCDay(), 0);
});

test("resolved bank transfer never remains escalated", () => {
  const sla = deriveBankTransferSla({
    submittedAt: new Date("2026-10-01T00:00:00.000Z"),
    resolvedAt: new Date("2026-10-01T01:00:00.000Z"),
    now: new Date("2026-10-10T00:00:00.000Z"),
  });
  assert.equal(sla.operationalEscalation, false);
  assert.equal(sla.requiresAdminEscalation, false);
});

test("production startup requires explicit VAT configuration review without a hardcoded rate", () => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      NODE_ENV: "production", DB_URL: "mongodb://db/app", DB_NAME: "app",
      JWT_SECRET: "secret", JWT_EXPI_IN: "1h", JWT_EXPIRES_IN: "1h",
      FRONTEND_URL: "https://example.test", EMAIL_ENABLED: "false",
      WHATSAPP_ENABLED: "false", SERVICE_DOCUMENT_STORAGE_MODE: "single-node",
      SERVICE_DOCUMENT_STORAGE_PATH: process.cwd(),
    });
    delete process.env.VAT_CONFIGURATION_REVIEWED;
    assert.throws(validateStartupEnvironment, /VAT_CONFIGURATION_REVIEWED=true/);
    process.env.VAT_CONFIGURATION_REVIEWED = "true";
    assert.doesNotThrow(validateStartupEnvironment);
  } finally {
    process.env = original;
  }
});

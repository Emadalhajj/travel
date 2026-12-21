import test from "node:test";
import assert from "node:assert/strict";
import { calculatePaymentCurrencyQuote } from "../../services/pricing/draft-pricing-service.js";

test("payment currency calculation uses direct unexpired decimal rates", () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const settings = { enabledCurrencies: ["SAR", "USD"], exchangeRates: [{ _id: "rate", fromCurrency: "USD", toCurrency: "SAR", rate: "3.750000000001", source: "MANUAL", sourceReference: "audit", isActive: true, validFrom: new Date("2025-12-31T00:00:00Z"), validUntil: new Date("2026-01-01T00:05:00Z") }] };
  const pricing = { version: 2, currencyTotals: [{ currency: "SAR", total: 10 }, { currency: "USD", total: 1.01 }] };
  const result = calculatePaymentCurrencyQuote({ pricing, paymentCurrency: "SAR", settings, now });
  assert.equal(result.totalMinorUnits, "1379");
  assert.equal(result.validUntil.toISOString(), "2026-01-01T00:05:00.000Z");
  assert.equal(result.conversions[1].rate, "3.750000000001");
  assert.throws(() => calculatePaymentCurrencyQuote({ pricing, paymentCurrency: "USD", settings, now }), /PRICING_CURRENCY_MISMATCH/);
  assert.throws(() => calculatePaymentCurrencyQuote({ pricing, paymentCurrency: "SAR", settings, now: new Date("2026-01-01T00:05:00Z") }), /PRICING_CURRENCY_MISMATCH/);
  assert.equal(calculatePaymentCurrencyQuote({ pricing: { currency: "SAR", total: 5 }, paymentCurrency: "SAR", settings, now }).totalMinorUnits, "500");
});

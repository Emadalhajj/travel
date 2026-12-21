import assert from "node:assert/strict";
import test from "node:test";
import { summarizeCurrencyPayments } from "../../services/payment/payment-financial-event-service.js";

test("multi-currency settlement requires financial evidence, not a paid status alone", () => {
  const totals = [{ currency: "SAR", total: 100 }, { currency: "USD", total: 200 }, { currency: "EGP", total: 300 }];
  const transactions = totals.map(({ currency, total }, index) => ({
    _id: String(index), currency, amount: total, status: "captured", financialEvents: [],
  }));
  assert.equal(summarizeCurrencyPayments({ currencyTotals: totals, transactions }).fullyPaid, false);
  for (const transaction of transactions) transaction.financialEvents.push({
    type: "CAPTURE", currency: transaction.currency, amount: transaction.amount, evidenceSource: "PROVIDER",
  });
  assert.equal(summarizeCurrencyPayments({ currencyTotals: totals, transactions }).fullyPaid, true);
  transactions[1].financialEvents[0].currency = "SAR";
  assert.throws(() => summarizeCurrencyPayments({ currencyTotals: totals, transactions }), ({ code }) => code === "PAYMENT_CURRENCY_MISMATCH");
});

import assert from "node:assert/strict";
import test from "node:test";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { applyPaymentSummaryToBooking, calculateBookingPaymentSummary } from "../../services/payment/paymentTransaction-service.js";

const originalFind = PaymentTransaction.find;
const capture = (amount, key = "capture") => ({ type: "CAPTURE", amount, operationKey: key });
const refund = (amount, key = "refund") => ({ type: "REFUND", amount, operationKey: key });
const mockTransactions = (rows) => {
  PaymentTransaction.find = () => ({ select() { return this; }, lean: async () => rows });
};
const booking = (overrides = {}) => ({
  _id: "507f1f77bcf86cd799439011", pricing: { totalPrice: 2500 },
  bookingStatus: "confirmed", paidAmount: 0, remainingAmount: 2500,
  paymentStatus: "pending", saveCalls: 0,
  async save() { this.saveCalls += 1; return this; }, ...overrides,
});

test.afterEach(() => { PaymentTransaction.find = originalFind; });

test("confirmed evidence classifies no payment, partial, paid, and fully refunded", async () => {
  const cases = [
    { rows: [], expected: { paidAmount: 0, remainingAmount: 2500, paymentStatus: "pending" } },
    { rows: [{ financialEvents: [capture(1000)] }], expected: { paidAmount: 1000, remainingAmount: 1500, paymentStatus: "partial" } },
    { rows: [{ financialEvents: [capture(2500)] }], expected: { paidAmount: 2500, remainingAmount: 0, paymentStatus: "paid" } },
    { rows: [{ financialEvents: [capture(2500), refund(2500)] }], expected: { paidAmount: 0, remainingAmount: 2500, paymentStatus: "refunded" } },
  ];
  for (const entry of cases) {
    mockTransactions(entry.rows);
    assert.deepEqual(await calculateBookingPaymentSummary({ booking: booking() }), entry.expected);
  }
});

test("partial refund uses existing partial status and multiple transactions aggregate", async () => {
  mockTransactions([
    { financialEvents: [capture(1500, "c1"), refund(500, "r1")] },
    { financialEvents: [capture(1000, "c2")] },
  ]);
  assert.deepEqual(await calculateBookingPaymentSummary({ booking: booking() }), {
    paidAmount: 2000, remainingAmount: 500, paymentStatus: "partial",
  });
});

test("legacy paid and refunded rows remain compatible", async () => {
  mockTransactions([{ status: "paid", amount: 1000 }, { status: "refunded", amount: 1500 }]);
  assert.deepEqual(await calculateBookingPaymentSummary({ booking: booking() }), {
    paidAmount: 1000, remainingAmount: 1500, paymentStatus: "partial",
  });
});

test("full refund updates payment fields but never reopens a cancelled booking", async () => {
  mockTransactions([{ financialEvents: [capture(2500), refund(2500)] }]);
  const target = booking({ bookingStatus: "cancelled" });
  await applyPaymentSummaryToBooking({ booking: target });
  assert.equal(target.paymentStatus, "refunded");
  assert.equal(target.paidAmount, 0);
  assert.equal(target.remainingAmount, 2500);
  assert.equal(target.bookingStatus, "cancelled");
  assert.equal(target.saveCalls, 1);
});

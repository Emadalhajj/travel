import assert from "node:assert/strict";
import test from "node:test";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  applyPaymentSummaryToBooking,
  calculateBookingPaymentSummary,
  getPublicBookingCreditDebtService,
} from "../../services/payment/paymentTransaction-service.js";

const originalFind = PaymentTransaction.find;
const originalFindOne = PaymentTransaction.findOne;
const capture = (amount, key = "capture") => ({
  type: "CAPTURE",
  amount,
  operationKey: key,
});
const refund = (amount, key = "refund") => ({
  type: "REFUND",
  amount,
  operationKey: key,
});
const mockTransactions = (rows) => {
  PaymentTransaction.find = () => ({
    select() {
      return this;
    },
    lean: async () => rows,
  });
};
const booking = (overrides = {}) => ({
  _id: "507f1f77bcf86cd799439011",
  pricing: { totalPrice: 2500 },
  bookingStatus: "confirmed",
  paidAmount: 0,
  remainingAmount: 2500,
  paymentStatus: "pending",
  saveCalls: 0,
  async save() {
    this.saveCalls += 1;
    return this;
  },
  ...overrides,
});

test.afterEach(() => {
  PaymentTransaction.find = originalFind;
  PaymentTransaction.findOne = originalFindOne;
});

test("public booking debt includes safe partial collection history and outstanding balance", async () => {
  const creditTransaction = {
    _id: "507f1f77bcf86cd799439011",
    amount: 5000,
    currency: "SAR",
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    credit: {
      dueDate: new Date("2026-12-01T00:00:00.000Z"),
      reservation: { amount: 3000 },
    },
  };
  const collections = [
    {
      _id: "507f1f77bcf86cd799439012",
      amount: 2000,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      methodCode: "BANK_TRANSFER",
      transferReference: "TRANSFER-2000",
      createdAt: new Date("2026-11-18T00:00:00.000Z"),
      updatedAt: new Date("2026-11-18T00:00:00.000Z"),
    },
    {
      _id: "507f1f77bcf86cd799439013",
      amount: 3000,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
      methodCode: "BANK_TRANSFER",
      transferReference: "TRANSFER-3000",
      createdAt: new Date("2026-11-19T00:00:00.000Z"),
      updatedAt: new Date("2026-11-19T00:00:00.000Z"),
    },
  ];
  PaymentTransaction.findOne = () => ({
    select() {
      return this;
    },
    lean: async () => creditTransaction,
  });
  PaymentTransaction.find = () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    lean: async () => collections,
  });

  const result = await getPublicBookingCreditDebtService({
    bookingId: creditTransaction._id,
    userId: "507f1f77bcf86cd799439014",
  });

  assert.equal(result.amount, 5000);
  assert.equal(result.remainingAmount, 3000);
  assert.equal(result.collections.length, 2);
  assert.equal(result.collections[0].paymentMethodCode, "BANK_TRANSFER");
  assert.equal(result.collections[0].transferReference, "TRANSFER-2000");
  assert.equal(
    result.collections[0].status,
    PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  );
  assert.equal(
    result.collection.status,
    PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  );
  assert.equal("providerMetadata" in result.collections[0], false);
});

test("confirmed evidence classifies no payment, partial, paid, and fully refunded", async () => {
  const cases = [
    {
      rows: [],
      expected: {
        paidAmount: 0,
        remainingAmount: 2500,
        paymentStatus: "pending",
      },
    },
    {
      rows: [{ financialEvents: [capture(1000)] }],
      expected: {
        paidAmount: 1000,
        remainingAmount: 1500,
        paymentStatus: "partial",
      },
    },
    {
      rows: [{ financialEvents: [capture(2500)] }],
      expected: { paidAmount: 2500, remainingAmount: 0, paymentStatus: "paid" },
    },
    {
      rows: [{ financialEvents: [capture(2500), refund(2500)] }],
      expected: {
        paidAmount: 0,
        remainingAmount: 2500,
        paymentStatus: "refunded",
      },
    },
  ];
  for (const entry of cases) {
    mockTransactions(entry.rows);
    assert.deepEqual(
      await calculateBookingPaymentSummary({ booking: booking() }),
      entry.expected,
    );
  }
});

test("partial refund uses existing partial status and multiple transactions aggregate", async () => {
  mockTransactions([
    { financialEvents: [capture(1500, "c1"), refund(500, "r1")] },
    { financialEvents: [capture(1000, "c2")] },
  ]);
  assert.deepEqual(
    await calculateBookingPaymentSummary({ booking: booking() }),
    {
      paidAmount: 2000,
      remainingAmount: 500,
      paymentStatus: "partial",
    },
  );
});

test("legacy paid and refunded rows remain compatible", async () => {
  mockTransactions([
    { status: "paid", amount: 1000 },
    { status: "refunded", amount: 1500 },
  ]);
  assert.deepEqual(
    await calculateBookingPaymentSummary({ booking: booking() }),
    {
      paidAmount: 1000,
      remainingAmount: 1500,
      paymentStatus: "partial",
    },
  );
});

test("full refund updates payment fields but never reopens a cancelled booking", async () => {
  mockTransactions([{ financialEvents: [capture(2500), refund(2500)] }]);
  const target = booking({ bookingStatus: "cancelled" });
  await applyPaymentSummaryToBooking({
    booking: target,
    dependencies: {
      captureConfirmationBrandingSnapshot: async () => ({
        companyNameEn: "Historical Identity",
      }),
    },
  });
  assert.equal(target.paymentStatus, "refunded");
  assert.equal(target.paidAmount, 0);
  assert.equal(target.remainingAmount, 2500);
  assert.equal(target.bookingStatus, "cancelled");
  assert.equal(target.saveCalls, 1);
});

test("a paid summary confirms the booking with a durable confirmation-document intent", async () => {
  mockTransactions([{ financialEvents: [capture(2500)] }]);
  const target = booking({ bookingStatus: "pending" });
  await applyPaymentSummaryToBooking({
    booking: target,
    dependencies: {
      captureConfirmationBrandingSnapshot: async () => ({
        companyNameEn: "Historical Identity",
      }),
    },
  });
  assert.equal(target.saveCalls, 1);
  assert.equal(target.bookingStatus, "confirmed");
  assert.ok(target.confirmedAt);
  assert.equal(target.confirmationDocumentGenerationIntent.status, "pending");
  assert.equal(
    target.confirmationDocumentGenerationIntent.event,
    "booking_confirmation_document",
  );
  assert.equal(
    target.confirmationDocumentGenerationIntent.brandingSnapshot.companyNameEn,
    "Historical Identity",
  );
});

test("a partial collection never reopens an already confirmed booking", async () => {
  mockTransactions([{ financialEvents: [capture(1000)] }]);
  const target = booking({ bookingStatus: "confirmed" });
  await applyPaymentSummaryToBooking({ booking: target });
  assert.equal(target.bookingStatus, "confirmed");
  assert.equal(target.paymentStatus, "partial");
  assert.equal(target.paidAmount, 1000);
  assert.equal(target.remainingAmount, 1500);
});

test("a non-confirmed booking payment summary does not create a confirmation-document intent", async () => {
  mockTransactions([]);
  const target = booking({ bookingStatus: "pending" });
  await applyPaymentSummaryToBooking({ booking: target });
  assert.equal(target.bookingStatus, "pending");
  assert.equal(target.confirmationDocumentGenerationIntent, undefined);
});

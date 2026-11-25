import assert from "node:assert/strict";
import test from "node:test";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Booking from "../../models/booking/booking-model.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  calculateBookingPaymentSummary,
  findBlockingPublicPaymentForDraftService,
} from "../../services/payment/paymentTransaction-service.js";
import { listPaymentTransactionsAdminService } from "../../services/payment/payment-transaction-admin-service.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";

const originalFind = PaymentTransaction.find;
const originalFindOne = PaymentTransaction.findOne;
const originalCountDocuments = PaymentTransaction.countDocuments;
const originalBookingFindOne = Booking.findOne;

test.afterEach(() => {
  PaymentTransaction.find = originalFind;
  PaymentTransaction.findOne = originalFindOne;
  PaymentTransaction.countDocuments = originalCountDocuments;
  Booking.findOne = originalBookingFindOne;
});

test("collection workspace scopes the generic transaction list to cash and bank methods", async () => {
  let appliedFilter;
  const query = {
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => [],
  };
  PaymentTransaction.find = (filter) => {
    appliedFilter = filter;
    return query;
  };
  PaymentTransaction.countDocuments = async (filter) => {
    assert.deepEqual(filter, appliedFilter);
    return 0;
  };

  await listPaymentTransactionsAdminService({ collectionOnly: true });

  assert.deepEqual(appliedFilter.methodCode, {
    $in: [PAYMENT_METHOD_CODES.CASH, PAYMENT_METHOD_CODES.BANK_TRANSFER],
  });
});

test("an explicit collection method remains narrower than the workspace default", async () => {
  let appliedFilter;
  const query = {
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => [],
  };
  PaymentTransaction.find = (filter) => {
    appliedFilter = filter;
    return query;
  };
  PaymentTransaction.countDocuments = async () => 0;

  await listPaymentTransactionsAdminService({
    collectionOnly: true,
    paymentMethodCode: PAYMENT_METHOD_CODES.CASH,
  });

  assert.equal(appliedFilter.methodCode, PAYMENT_METHOD_CODES.CASH);
});

test("booking number search resolves to its linked booking filter", async () => {
  const bookingId = "507f1f77bcf86cd799439011";
  let bookingLookup;
  let appliedFilter;
  const query = {
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => [],
  };
  Booking.findOne = (filter) => {
    bookingLookup = filter;
    return {
      select: () => ({ lean: async () => ({ _id: bookingId }) }),
    };
  };
  PaymentTransaction.find = (filter) => {
    appliedFilter = filter;
    return query;
  };
  PaymentTransaction.countDocuments = async () => 0;

  await listPaymentTransactionsAdminService({ bookingNumber: "  BK-000123  " });

  assert.deepEqual(bookingLookup, {
    bookingNumber: "BK-000123",
    isDeleted: false,
  });
  assert.equal(String(appliedFilter.booking), bookingId);
});

test("unknown booking number returns no transactions", async () => {
  let appliedFilter;
  const query = {
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => [],
  };
  Booking.findOne = () => ({
    select: () => ({ lean: async () => null }),
  });
  PaymentTransaction.find = (filter) => {
    appliedFilter = filter;
    return query;
  };
  PaymentTransaction.countDocuments = async () => 0;

  await listPaymentTransactionsAdminService({ bookingNumber: "BK-NOT-FOUND" });

  assert.deepEqual(appliedFilter.booking, { $in: [] });
});

test("payment summary selects amount only and preserves its numeric result", async () => {
  let selectedFields = "";
  PaymentTransaction.find = () => ({
    select(fields) {
      selectedFields = fields;
      return this;
    },
    lean: async () => [
      { amount: 30, status: "paid" },
      { amount: 20, status: "paid" },
    ],
  });

  const summary = await calculateBookingPaymentSummary({
    booking: { _id: "507f1f77bcf86cd799439011", pricing: { totalPrice: 100 } },
  });

  assert.equal(selectedFields, "amount status +financialEvents");
  assert.deepEqual(summary, {
    paidAmount: 50,
    remainingAmount: 50,
    paymentStatus: "partial",
  });
});

test("public payment blocking lookup is projected and lean", async () => {
  let filter;
  let selectedFields = "";
  let sortedBy;
  let leanCalled = false;
  const row = { status: "pending", amount: 999 };
  PaymentTransaction.findOne = (query) => {
    filter = query;
    return {
      select(fields) {
        selectedFields = fields;
        return this;
      },
      sort(value) {
        sortedBy = value;
        return this;
      },
      lean: async () => {
        leanCalled = true;
        return row;
      },
    };
  };

  const result = await findBlockingPublicPaymentForDraftService({
    draftBookingId: "507f1f77bcf86cd799439011",
  });

  assert.equal(
    selectedFields,
    "status methodCode providerCode paymentConfigurationId bankAccount bankAccountSnapshot booking updatedAt",
  );
  assert.deepEqual(sortedBy, { updatedAt: -1 });
  assert.ok(
    filter.status.$in.includes(
      PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    ),
  );
  assert.equal(leanCalled, true);
  assert.equal(result, row);
});

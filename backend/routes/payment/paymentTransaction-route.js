// routes/payment/paymentTransaction-route.js

/*
=====================================================
Payment Transaction Routes
=====================================================

مسارات عمليات الدفع العامة والإدارية.
=====================================================
*/

import express from "express";

import {
  protect,
  authorize,
} from "../../middleware/authMiddleware.js";
import { uploadPaymentProof } from "../../middleware/upload/index.js";

import {
  getBookingPayments,
} from "../../controllers/payment/paymentTransaction-controller.js";

import {
  listPaymentTransactions,
  listCreditDebts,
  getPaymentTransactionDetails,
  capturePaymentTransaction,
  refundPaymentTransaction,
  confirmCreditCancellationRefund,
  cancelPaymentTransaction,
  approveCredit,
  getAdvanceTopUpAllocationQuote,
  allocateAdvanceTopUpToCredit,
  recordCreditCollection,
  rejectCredit,
} from "../../controllers/payment/payment-transaction-admin-controller.js";

import {
  approveBankTransfer,
  rejectBankTransfer,
} from "../../controllers/payment/bank-transfer-review-controller.js";

const PaymentTransactionRoute =
  express.Router();

/*
=====================================================
Booking Transactions
=====================================================
*/

PaymentTransactionRoute.get(
  "/bookings/:bookingId/payments",
  protect,
  getBookingPayments,
);

/*
=====================================================
Administrative Transaction List
=====================================================
*/

PaymentTransactionRoute.get(
  "/payment-transactions",
  protect,
  authorize("admin", "superAdmin"),
  listPaymentTransactions,
);

PaymentTransactionRoute.get(
  "/payment-transactions/credit/debts",
  protect,
  authorize("admin", "superAdmin"),
  listCreditDebts,
);

/*
=====================================================
Administrative Transaction Details
=====================================================
*/

PaymentTransactionRoute.get(
  "/payment-transactions/:id",
  protect,
  authorize("admin", "superAdmin"),
  getPaymentTransactionDetails,
);

/*
=====================================================
Approve Bank Transfer
=====================================================
*/

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/bank-transfer/approve",
  protect,
  authorize("admin", "superAdmin"),
  approveBankTransfer,
);

/*
=====================================================
Reject Bank Transfer
=====================================================
*/

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/bank-transfer/reject",
  protect,
  authorize("admin", "superAdmin"),
  rejectBankTransfer,
);

/* CREDIT approval creates a confirmed unpaid booking; it never captures funds. */
PaymentTransactionRoute.patch(
  "/payment-transactions/:id/credit/approve",
  protect,
  authorize("admin", "superAdmin"),
  approveCredit,
);

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/credit/reject",
  protect,
  authorize("admin", "superAdmin"),
  rejectCredit,
);

/* A collection records only an already-confirmed manual amount against CREDIT. */
PaymentTransactionRoute.post(
  "/payment-transactions/:id/credit/collections",
  protect,
  authorize("admin", "superAdmin"),
  uploadPaymentProof.array("proofAttachments", 3),
  recordCreditCollection,
);

// Allocate a verified standalone top-up once between one CREDIT debt and the
// remaining prepaid balance. It is not an automatic offset.
PaymentTransactionRoute.get(
  "/payment-transactions/:id/advance-balance/allocation-quote",
  protect,
  authorize("admin", "superAdmin"),
  getAdvanceTopUpAllocationQuote,
);

PaymentTransactionRoute.post(
  "/payment-transactions/:id/advance-balance/allocate-credit",
  protect,
  authorize("admin", "superAdmin"),
  allocateAdvanceTopUpToCredit,
);

/*
=====================================================
Capture Transaction
=====================================================
*/

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/capture",
  protect,
  authorize("admin", "superAdmin"),
  capturePaymentTransaction,
);

/*
=====================================================
Refund Transaction
=====================================================
*/

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/refund",
  protect,
  authorize("admin", "superAdmin"),
  refundPaymentTransaction,
);

/* A CREDIT collection refund is evidence-backed and coupled to its cancelled booking debt. */
PaymentTransactionRoute.patch(
  "/payment-transactions/:id/credit/cancellation-refund/confirm",
  protect,
  authorize("admin", "superAdmin"),
  confirmCreditCancellationRefund,
);

/*
=====================================================
Cancel Transaction
=====================================================
*/

PaymentTransactionRoute.patch(
  "/payment-transactions/:id/cancel",
  protect,
  authorize("admin", "superAdmin"),
  cancelPaymentTransaction,
);

export default PaymentTransactionRoute;

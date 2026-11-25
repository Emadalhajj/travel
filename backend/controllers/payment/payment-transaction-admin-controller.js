/*
=====================================================
Payment Transaction Admin Controller
=====================================================

Controller خفيف لعمليات إدارة معاملات الدفع.
لا يحتوي Business Logic ولا يتعامل مباشرة مع MongoDB.
=====================================================
*/

import asyncHandler from "express-async-handler";

import {
  listPaymentTransactionsAdminService,
  getPaymentTransactionDetailsAdminService,
  getAdvanceTopUpAllocationQuoteAdminService,
  capturePaymentTransactionAdminService,
  refundPaymentTransactionAdminService,
  cancelPaymentTransactionAdminService,
} from "../../services/payment/payment-transaction-admin-service.js";
import {
  approveCreditService,
  allocateAdvanceTopUpToCreditService,
  recordCreditCollectionService,
  rejectCreditService,
  confirmCreditCancellationRefundService,
  listCreditDebtMonitoringService,
} from "../../services/payment/credit-account-service.js";

export const listPaymentTransactions = asyncHandler(async (req, res) => {
  const result = await listPaymentTransactionsAdminService({
    page: req.query.page,
    limit: req.query.limit,
    search: req.query.search,
    status: req.query.status,
    paymentMethodCode: req.query.paymentMethodCode || req.query.methodCode,
    collectionOnly:
      req.query.collectionOnly === "1" || req.query.collectionOnly === "true",
    providerCode: req.query.providerCode,
    bookingNumber: req.query.bookingNumber,
    bookingId: req.query.bookingId || req.query.booking,
    draftBookingId: req.query.draftBookingId,
    dateFrom: req.query.dateFrom,
    dateTo: req.query.dateTo,
    sortBy: req.query.sortBy,
    sortDirection: req.query.sortDirection,
  });

  res.status(200).json({
    success: true,
    data: result.items,
    pagination: result.pagination,
  });
});

export const listCreditDebts = asyncHandler(async (req, res) => {
  const result = await listCreditDebtMonitoringService({
    page: req.query.page,
    limit: req.query.limit,
    search: req.query.search,
    debtStatus: req.query.creditDebtStatus || req.query.debtStatus,
  });
  res.status(200).json({
    success: true,
    data: result.items,
    summary: result.summary,
    pagination: result.pagination,
  });
});

export const getPaymentTransactionDetails = asyncHandler(async (req, res) => {
  const transaction = await getPaymentTransactionDetailsAdminService({
    transactionId: req.params.id,
  });

  res.status(200).json({
    success: true,
    data: transaction,
  });
});

export const capturePaymentTransaction = asyncHandler(async (req, res) => {
  const transaction = await capturePaymentTransactionAdminService({
    transactionId: req.params.id,
    notes: req.body?.notes,
    userId: req.user?._id || null,
    req,
  });

  res.status(200).json({
    success: true,
    message: "تم تنفيذ Capture للمعاملة بنجاح",
    data: {
      transactionId: transaction._id,
      status: String(transaction.status).toUpperCase(),
      bookingId: transaction.booking || null,
      updatedAt: transaction.updatedAt,
    },
  });
});

export const refundPaymentTransaction = asyncHandler(async (req, res) => {
  const transaction = await refundPaymentTransactionAdminService({
    transactionId: req.params.id,
    reason: req.body?.reason || req.body?.notes,
    userId: req.user?._id || null,
    req,
  });

  res.status(200).json({
    success: true,
    message:
      transaction.status === "refund_pending"
        ? "تم إرسال طلب الاسترداد وهو بانتظار تأكيد المزود"
        : "تم استرجاع معاملة الدفع بنجاح",
    data: {
      transactionId: transaction._id,
      status: String(transaction.status).toUpperCase(),
      bookingId: transaction.booking || null,
      updatedAt: transaction.updatedAt,
    },
  });
});

export const confirmCreditCancellationRefund = asyncHandler(
  async (req, res) => {
    const data = await confirmCreditCancellationRefundService({
      collectionTransactionId: req.params.id,
      refundMethod: req.body?.refundMethod,
      refundReference: req.body?.refundReference,
      idempotencyKey: req.body?.idempotencyKey,
      adminUserId: req.user?._id || null,
      req,
    });
    res.status(200).json({ success: true, data });
  },
);

export const cancelPaymentTransaction = asyncHandler(async (req, res) => {
  const transaction = await cancelPaymentTransactionAdminService({
    transactionId: req.params.id,
    reason: req.body?.reason || req.body?.notes,
    userId: req.user?._id || null,
    req,
  });

  res.status(200).json({
    success: true,
    message: "تم إلغاء معاملة الدفع بنجاح",
    data: {
      transactionId: transaction._id,
      status: String(transaction.status).toUpperCase(),
      bookingId: transaction.booking || null,
      updatedAt: transaction.updatedAt,
    },
  });
});

export const approveCredit = asyncHandler(async (req, res) => {
  const result = await approveCreditService({
    transactionId: req.params.id,
    adminUserId: req.user?._id || null,
    req,
  });
  res.status(200).json({
    success: true,
    data: {
      transactionId: result.transaction._id,
      status: String(result.transaction.status || "").toUpperCase(),
      bookingId:
        result.booking?._id ||
        result.bookingId ||
        result.transaction.booking ||
        null,
      dueDate: result.transaction.credit?.dueDate || null,
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const rejectCredit = asyncHandler(async (req, res) => {
  const result = await rejectCreditService({
    transactionId: req.params.id,
    reason: req.body?.reason || req.body?.notes,
    adminUserId: req.user?._id || null,
    req,
  });
  res.status(200).json({
    success: true,
    data: {
      transactionId: result.transaction._id,
      status: String(result.transaction.status || "").toUpperCase(),
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const recordCreditCollection = asyncHandler(async (req, res) => {
  const result = await recordCreditCollectionService({
    creditTransactionId: req.params.id,
    amount: req.body?.amount,
    paymentMethodCode: req.body?.paymentMethodCode,
    bankAccountId: req.body?.bankAccountId,
    paymentReference: req.body?.paymentReference,
    transferReference: req.body?.transferReference,
    uploadedFiles: Array.isArray(req.files) ? req.files : [],
    idempotencyKey: req.body?.idempotencyKey,
    adminUserId: req.user?._id || null,
    req,
  });
  res.status(200).json({
    success: true,
    data: {
      transactionId: result.collection._id,
      status: String(result.collection.status || "").toUpperCase(),
      creditTransactionId: req.params.id,
      bookingId: result.booking?._id || result.booking || null,
      alreadyProcessed: Boolean(result.alreadyProcessed),
      pendingVerification: Boolean(result.pendingVerification),
    },
  });
});

export const allocateAdvanceTopUpToCredit = asyncHandler(async (req, res) => {
  const result = await allocateAdvanceTopUpToCreditService({
    topUpTransactionId: req.params.id,
    creditTransactionId: req.body?.creditTransactionId,
    creditAmount: req.body?.creditAmount,
    balanceAmount: req.body?.balanceAmount,
    idempotencyKey: req.body?.idempotencyKey,
    adminUserId: req.user?._id || null,
    req,
  });
  res.status(200).json({
    success: true,
    data: {
      topUpTransactionId: result.topUp._id,
      creditCollectionTransactionId: result.collection?._id || null,
      alreadyProcessed: Boolean(result.alreadyProcessed),
    },
  });
});

export const getAdvanceTopUpAllocationQuote = asyncHandler(async (req, res) => {
  const data = await getAdvanceTopUpAllocationQuoteAdminService({
    transactionId: req.params.id,
  });
  res.status(200).json({ success: true, data });
});

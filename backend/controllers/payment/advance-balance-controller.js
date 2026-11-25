import asyncHandler from "express-async-handler";
import {
  createAdvanceBalanceTopUpService,
  approveAdvanceBalanceExternalRefundService,
  attachAdvanceBalanceWithdrawalPayoutProofService,
  getAdvanceBalanceService,
  listAdvanceBalanceAccountsAdminService,
  listAdvanceBalanceLedgerService,
  listAdvanceBalanceAccountLedgerAdminService,
  listMyAdvanceBalanceTopUpsService,
  refundAdvanceBalanceExternallyService,
  rejectAdvanceBalanceExternalRefundService,
} from "../../services/payment/advance-balance-service.js";
import { normalizeUploadedPaymentProofs } from "../../services/payment/paymentTransaction-service.js";

export const getMyAdvanceBalances = asyncHandler(async (req, res) => {
  const data = await getAdvanceBalanceService({ userId: req.user?._id, currency: req.query.currency });
  res.status(200).json({ success: true, data });
});

export const getMyAdvanceBalanceLedger = asyncHandler(async (req, res) => {
  const data = await listAdvanceBalanceLedgerService({ userId: req.user?._id, currency: req.query.currency, page: req.query.page, limit: req.query.limit });
  res.status(200).json({ success: true, data: data.items, pagination: data.pagination });
});

export const getAdminAdvanceBalances = asyncHandler(async (req, res) => {
  const data = await getAdvanceBalanceService({ userId: req.params.userId, currency: req.query.currency });
  res.status(200).json({ success: true, data });
});

export const getAdminAdvanceBalanceLedger = asyncHandler(async (req, res) => {
  const data = await listAdvanceBalanceLedgerService({ userId: req.params.userId, currency: req.query.currency, page: req.query.page, limit: req.query.limit });
  res.status(200).json({ success: true, data: data.items, pagination: data.pagination });
});

export const listAdminAdvanceBalanceAccounts = asyncHandler(async (req, res) => {
  const data = await listAdvanceBalanceAccountsAdminService({
    search: req.query.search, accountType: req.query.accountType, currency: req.query.currency,
    page: req.query.page, limit: req.query.limit,
  });
  res.status(200).json({ success: true, data: data.items, pagination: data.pagination });
});

export const getAdminAdvanceBalanceAccountLedger = asyncHandler(async (req, res) => {
  const data = await listAdvanceBalanceAccountLedgerAdminService({
    accountId: req.params.accountId, page: req.query.page, limit: req.query.limit,
  });
  res.status(200).json({ success: true, data: data.items, pagination: data.pagination });
});

// The customer can only ever create a bank top-up for the authenticated
// account.  The generic service still validates the operational bank account,
// amount, currency and idempotency key inside its transaction.
export const createMyAdvanceBalanceBankTopUp = asyncHandler(async (req, res) => {
  const data = await createAdvanceBalanceTopUpService({
    userId: req.user?._id, amount: req.body?.amount, currency: req.body?.currency,
    paymentMethodCode: "BANK_TRANSFER", bankAccountId: req.body?.bankAccountId,
    transferReference: req.body?.transferReference,
    idempotencyKey: req.body?.idempotencyKey, actorId: req.user?._id || null, req,
  });
  res.status(data.alreadyProcessed ? 200 : 201).json({ success: true, data: {
    transactionId: data.transaction._id, status: String(data.transaction.status || "").toUpperCase(),
    bankAccount: data.transaction.bankAccountSnapshot || {}, alreadyProcessed: Boolean(data.alreadyProcessed),
  } });
});

export const getMyAdvanceBalanceTopUps = asyncHandler(async (req, res) => {
  const data = await listMyAdvanceBalanceTopUpsService({ userId: req.user?._id, page: req.query.page, limit: req.query.limit });
  res.status(200).json({ success: true, data: data.items, pagination: data.pagination });
});

export const createAdvanceBalanceTopUp = asyncHandler(async (req, res) => {
  const data = await createAdvanceBalanceTopUpService({
    userId: req.body?.userId,
    amount: req.body?.amount,
    currency: req.body?.currency,
    paymentMethodCode: req.body?.paymentMethodCode,
    bankAccountId: req.body?.bankAccountId,
    transferReference: req.body?.transferReference,
    uploadedFiles: Array.isArray(req.files) ? req.files : [],
    idempotencyKey: req.body?.idempotencyKey,
    actorId: req.user?._id || null,
    req,
  });
  res.status(data.alreadyProcessed ? 200 : 201).json({
    success: true,
    data: {
      transactionId: data.transaction._id,
      status: String(data.transaction.status || "").toUpperCase(),
      balance: data.account ? { currency: data.account.currency, availableAmount: data.account.availableAmount, reservedAmount: data.account.reservedAmount } : null,
      alreadyProcessed: Boolean(data.alreadyProcessed),
    },
  });
});

export const refundAdvanceBalanceExternally = asyncHandler(async (req, res) => {
  const data = await refundAdvanceBalanceExternallyService({
    userId: req.body?.userId,
    currency: req.body?.currency,
    amount: req.body?.amount,
    refundMethod: req.body?.refundMethod,
    refundReference: req.body?.refundReference,
    idempotencyKey: req.body?.idempotencyKey,
    adminUserId: req.user?._id || null,
    req,
  });
  res.status(data.alreadyProcessed ? 200 : 201).json({ success: true, data: {
    transactionId: data.transaction._id, status: String(data.transaction.status || "").toUpperCase(),
    balance: data.account ? { currency: data.account.currency, availableAmount: data.account.availableAmount,
      reservedAmount: data.account.reservedAmount } : null,
    alreadyProcessed: Boolean(data.alreadyProcessed),
  } });
});

export const approveAdvanceBalanceExternalRefund = asyncHandler(async (req, res) => {
  const data = await approveAdvanceBalanceExternalRefundService({
    transactionId: req.params.id, payoutReference: req.body?.payoutReference,
    adminUserId: req.user?._id || null, req,
  });
  res.status(200).json({ success: true, data: {
    transactionId: data.transaction._id, status: String(data.transaction.status || "").toUpperCase(),
    balance: { currency: data.account.currency, availableAmount: data.account.availableAmount,
      reservedAmount: data.account.reservedAmount }, alreadyProcessed: Boolean(data.alreadyProcessed),
  } });
});

export const rejectAdvanceBalanceExternalRefund = asyncHandler(async (req, res) => {
  const data = await rejectAdvanceBalanceExternalRefundService({
    transactionId: req.params.id, reason: req.body?.reason || req.body?.notes,
    adminUserId: req.user?._id || null, req,
  });
  res.status(200).json({ success: true, data: {
    transactionId: data.transaction._id, status: String(data.transaction.status || "").toUpperCase(),
    balance: { currency: data.account.currency, availableAmount: data.account.availableAmount,
      reservedAmount: data.account.reservedAmount }, alreadyProcessed: Boolean(data.alreadyProcessed),
  } });
});

export const attachAdvanceBalanceExternalRefundPayoutProof = asyncHandler(async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
  const transaction = await attachAdvanceBalanceWithdrawalPayoutProofService({
    transactionId: req.params.id, payoutReference: req.body?.payoutReference,
    payoutAttachments: normalizeUploadedPaymentProofs(files, req.params.id), adminUserId: req.user?._id || null,
  });
  res.status(200).json({ success: true, data: { transactionId: transaction._id, status: String(transaction.status || "").toUpperCase() } });
});

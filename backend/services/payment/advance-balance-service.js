/*
 * Prepaid/advance balance domain.
 *
 * The account is a fast projection; AdvanceBalanceLedger is the immutable
 * source of every balance mutation. All mutations run in a MongoDB
 * transaction and use one operationKey as an idempotency fence.
 */
import mongoose from "mongoose";
import { visaCartTestEnabled } from "../../config/visa-cart-test-gate.js";
import AppError from "../../utils/AppError.js";
import { roundPrice } from "../../utils/roundPrice.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import User from "../../models/user-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { PAYMENT_TRANSACTION_EVENT_CODES, PAYMENT_TRANSACTION_EVENT_SOURCES } from "../../constants/payments/payment-transaction-events.js";
import { FINANCIAL_EVENT_TYPES, FINANCIAL_EVIDENCE_SOURCES } from "../../constants/payments/payment-financial-events.js";
import { ADVANCE_BALANCE_DIRECTIONS as DIRECTION, ADVANCE_BALANCE_ENTRY_TYPES as ENTRY } from "../../constants/payments/advance-balance-constants.js";
import { buildBankAccountSnapshot, isPublicBankAccountOperational } from "./payment-operational-policy.js";
import {
  applyPaymentSummaryToBooking,
  createPaymentTransactionService,
  normalizeUploadedPaymentProofs,
  updatePaymentTransactionStatusService,
} from "./paymentTransaction-service.js";
import { appendConfirmedFinancialEvent } from "./payment-financial-event-service.js";
import { convertDraftToBooking, runDraftBookingPostCommitSideEffects } from "../draft-bookings/draft-booking-service.js";
import { buildAuthoritativeDraftQuote, pricingQuoteChanged, quoteFingerprint } from "../pricing/draft-pricing-service.js";
import { resolveCouponForDraft } from "../pricing/coupon-service.js";
import { COMMERCIAL_ACCOUNT_TYPES } from "../../constants/payments/credit-eligibility-constants.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const EPSILON = 0.00001;
const normalizeCurrency = (value) => String(value || "SAR").trim().toUpperCase();
const normalizeAmount = (value) => {
  const amount = roundPrice(Number(value));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }
  return amount;
};
const assertObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new AppError("INVALID_LOOKUP_ID", 400, field);
};

export const withAdvanceBalanceTransaction = async (work, externalSession = null) => {
  if (externalSession) return work(externalSession);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
};

const sameExistingOperation = (entry, input) =>
  entry && String(entry.user) === String(input.userId) &&
  entry.currency === input.currency && Number(entry.amount) === input.amount &&
  entry.direction === input.direction && entry.entryType === input.entryType;

const getOrCreateAccount = async ({ userId, currency, session, allowCreate }) => {
  if (!allowCreate) {
    return AdvanceBalanceAccount.findOne({ user: userId, currency }).session(session);
  }
  return AdvanceBalanceAccount.findOneAndUpdate(
    { user: userId, currency },
    { $setOnInsert: { user: userId, currency, availableAmount: 0, reservedAmount: 0, version: 0 } },
    { new: true, upsert: true, setDefaultsOnInsert: true, session },
  );
};

/* Internal primitive also used by CREDIT collection. It never contacts a
 * gateway and must be called within the owning transaction. */
export const postAdvanceBalanceMovementInSession = async ({
  userId, currency, amount, direction, entryType, operationKey, sourceType,
  sourceId = "", paymentTransaction = null, booking = null, creditTransaction = null,
  createdBy = null, note = "", session,
}) => {
  assertObjectId(userId, "userId");
  if (!session) throw new Error("Advance balance movement requires a MongoDB session");
  const normalizedAmount = normalizeAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const key = String(operationKey || "").trim();
  if (!key) throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 400, "operationKey");

  const input = { userId, currency: normalizedCurrency, amount: normalizedAmount, direction, entryType };
  const existing = await AdvanceBalanceLedger.findOne({ operationKey: key }).session(session);
  if (existing) {
    if (!sameExistingOperation(existing, input)) {
      throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "operationKey");
    }
    const account = await AdvanceBalanceAccount.findById(existing.account).session(session);
    return { account, entry: existing, alreadyProcessed: true };
  }

  const allowCreate = direction === DIRECTION.CREDIT || direction === DIRECTION.RESERVATION_RELEASE;
  const account = await getOrCreateAccount({ userId, currency: normalizedCurrency, session, allowCreate });
  if (!account) throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "availableAmount");

  let filter = { _id: account._id };
  let increment;
  if (direction === DIRECTION.CREDIT) increment = { availableAmount: normalizedAmount, version: 1 };
  else if (direction === DIRECTION.DEBIT) {
    filter.availableAmount = { $gte: normalizedAmount - EPSILON };
    increment = { availableAmount: -normalizedAmount, version: 1 };
  } else if (direction === DIRECTION.RESERVE) {
    filter.availableAmount = { $gte: normalizedAmount - EPSILON };
    increment = { availableAmount: -normalizedAmount, reservedAmount: normalizedAmount, version: 1 };
  } else if (direction === DIRECTION.RELEASE) {
    filter.reservedAmount = { $gte: normalizedAmount - EPSILON };
    increment = { availableAmount: normalizedAmount, reservedAmount: -normalizedAmount, version: 1 };
  } else if (direction === DIRECTION.CONSUME_RESERVATION) {
    filter.reservedAmount = { $gte: normalizedAmount - EPSILON };
    increment = { reservedAmount: -normalizedAmount, version: 1 };
  } else {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "direction");
  }

  const updated = await AdvanceBalanceAccount.findOneAndUpdate(
    filter,
    { $inc: increment },
    { new: true, runValidators: true, session },
  );
  if (!updated) throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "availableAmount");

  try {
    const [entry] = await AdvanceBalanceLedger.create([{
      account: updated._id, user: userId, currency: normalizedCurrency, amount: normalizedAmount,
      direction, entryType, operationKey: key, sourceType, sourceId: String(sourceId || ""),
      paymentTransaction, booking, creditTransaction, createdBy, note: String(note || ""),
    }], { session });
    return { account: updated, entry, alreadyProcessed: false };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const duplicate = await AdvanceBalanceLedger.findOne({ operationKey: key }).session(session);
    if (!sameExistingOperation(duplicate, input)) throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "operationKey");
    return { account: updated, entry: duplicate, alreadyProcessed: true };
  }
};

export const getAdvanceBalanceService = async ({ userId, currency = null }) => {
  assertObjectId(userId, "userId");
  const filter = { user: userId, ...(currency ? { currency: normalizeCurrency(currency) } : {}) };
  const items = await AdvanceBalanceAccount.find(filter).sort({ currency: 1 }).lean();
  return items.map((item) => ({
    currency: item.currency,
    availableAmount: roundPrice(item.availableAmount),
    reservedAmount: roundPrice(item.reservedAmount),
  }));
};

export const assertAdvanceBalanceEligibleService = async ({
  userId, configuration, currency, amount = null, session = null,
}) => {
  assertObjectId(userId, "userId");
  const normalizedCurrency = normalizeCurrency(currency);
  const userQuery = User.findOne({ _id: userId, isActive: true }).select("commercialProfile");
  if (session) userQuery.session(session);
  const user = await userQuery;
  if (!user) throw new AppError("PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING", 403, "paymentMethodCode");
  const policy = configuration?.advanceBalancePolicy;
  const accountType = user.commercialProfile?.accountType || COMMERCIAL_ACCOUNT_TYPES.CUSTOMER;
  const enabled = accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT
    ? Boolean(policy?.agent?.enabled)
    : Boolean(policy?.customer?.enabled);
  if (!enabled) throw new AppError("PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING", 403, "paymentMethodCode");
  const accountQuery = AdvanceBalanceAccount.findOne({ user: userId, currency: normalizedCurrency });
  if (session) accountQuery.session(session);
  const account = await accountQuery;
  const requiredAmount = amount === null || amount === undefined ? null : normalizeAmount(amount);
  if (!account || (requiredAmount !== null && Number(account.availableAmount || 0) + EPSILON < requiredAmount)) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "availableAmount");
  }
  return { account, accountType, currency: normalizedCurrency, availableAmount: roundPrice(account.availableAmount) };
};

export const listAdvanceBalanceLedgerService = async ({ userId, currency = null, page = 1, limit = 20 }) => {
  assertObjectId(userId, "userId");
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safePage = Math.max(1, Number(page) || 1);
  const filter = { user: userId, ...(currency ? { currency: normalizeCurrency(currency) } : {}) };
  const [items, total] = await Promise.all([
    AdvanceBalanceLedger.find(filter).sort({ createdAt: -1, _id: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    AdvanceBalanceLedger.countDocuments(filter),
  ]);
  return { items, pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
};

export const attachPendingTopUpsToAdvanceAccounts = (accounts = [], pendingTopUps = []) => {
  const pendingByAccount = new Map();
  for (const topUp of pendingTopUps) {
    const key = `${String(topUp.user)}:${normalizeCurrency(topUp.currency)}`;
    const current = pendingByAccount.get(key) || { amount: 0, items: [] };
    current.amount = roundPrice(current.amount + Number(topUp.amount || 0));
    current.items.push({
      transactionId: topUp._id,
      amount: Number(topUp.amount || 0),
      currency: normalizeCurrency(topUp.currency),
      status: String(topUp.status || "").toUpperCase(),
      paymentMethodCode: topUp.methodCode || "",
      transferReference: topUp.transferReference || "",
      paymentReference: topUp.paymentReference || "",
      createdAt: topUp.createdAt || null,
    });
    pendingByAccount.set(key, current);
  }

  return accounts.map((account) => {
    const key = `${String(account.user?._id || account.user)}:${normalizeCurrency(account.currency)}`;
    const pending = pendingByAccount.get(key) || { amount: 0, items: [] };
    return {
      ...account,
      pendingTopUpAmount: pending.amount,
      pendingTopUpCount: pending.items.length,
      pendingTopUps: pending.items,
    };
  });
};

// Administrative reads stay in the database: the user lookup, filters and
// pagination are performed by one aggregation rather than loading balances
// into memory and filtering them in a controller.
export const listAdvanceBalanceAccountsAdminService = async ({ search = "", accountType = "", currency = "", page = 1, limit = 20 }) => {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safePage = Math.max(1, Number(page) || 1);
  const normalizedSearch = String(search || "").trim();
  const normalizedType = String(accountType || "").trim().toUpperCase();
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  const userMatch = {};
  if (normalizedType === COMMERCIAL_ACCOUNT_TYPES.CUSTOMER) {
    // Historical users without commercialProfile are customers by contract.
    userMatch["userRecord.commercialProfile.accountType"] = { $in: [COMMERCIAL_ACCOUNT_TYPES.CUSTOMER, null] };
  } else if (normalizedType === COMMERCIAL_ACCOUNT_TYPES.AGENT) {
    userMatch["userRecord.commercialProfile.accountType"] = normalizedType;
  }
  if (normalizedSearch) {
    const expression = { $regex: normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    userMatch.$or = [{ "userRecord.name": expression }, { "userRecord.firstName": expression }, { "userRecord.lastName": expression }, { "userRecord.username": expression }, { "userRecord.email": expression }];
  }
  const pipeline = [
    ...(normalizedCurrency ? [{ $match: { currency: normalizedCurrency } }] : []),
    { $lookup: { from: User.collection.name, localField: "user", foreignField: "_id", as: "userRecord" } },
    { $unwind: "$userRecord" },
    ...(Object.keys(userMatch).length ? [{ $match: userMatch }] : []),
    { $sort: { updatedAt: -1, _id: -1 } },
    { $facet: {
      items: [{ $skip: (safePage - 1) * safeLimit }, { $limit: safeLimit }, { $project: {
        _id: 1, currency: 1, availableAmount: 1, reservedAmount: 1, updatedAt: 1,
        user: { _id: "$userRecord._id", name: "$userRecord.name", firstName: "$userRecord.firstName", lastName: "$userRecord.lastName", username: "$userRecord.username", email: "$userRecord.email", accountType: { $ifNull: ["$userRecord.commercialProfile.accountType", COMMERCIAL_ACCOUNT_TYPES.CUSTOMER] } },
      } }],
      total: [{ $count: "count" }],
    } },
  ];
  const [result = { items: [], total: [] }] = await AdvanceBalanceAccount.aggregate(pipeline);
  const total = Number(result.total?.[0]?.count || 0);
  const items = result.items || [];
  const userIds = items.map((item) => item.user?._id).filter(Boolean);
  const pendingTopUps = userIds.length
    ? await PaymentTransaction.find({
        user: { $in: userIds },
        purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
        methodCode: PAYMENT_METHOD_CODES.BANK_TRANSFER,
        status: {
          $in: [
            PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
            PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
            PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
          ],
        },
        isDeleted: false,
      })
        .select("user currency amount status methodCode paymentReference transferReference createdAt")
        .sort({ createdAt: -1, _id: -1 })
        .lean()
    : [];
  return {
    items: attachPendingTopUpsToAdvanceAccounts(items, pendingTopUps),
    pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) },
  };
};

export const listMyAdvanceBalanceTopUpsService = async ({ userId, page = 1, limit = 20 }) => {
  assertObjectId(userId, "userId");
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 100));
  const safePage = Math.max(1, Number(page) || 1);
  const filter = { user: userId, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP, isDeleted: false };
  const [items, total] = await Promise.all([
    PaymentTransaction.find(filter).select("status amount currency methodCode paymentReference transferReference createdAt updatedAt bankAccountSnapshot").sort({ createdAt: -1, _id: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    PaymentTransaction.countDocuments(filter),
  ]);
  return { items: items.map((item) => ({ transactionId: item._id, status: String(item.status || "").toUpperCase(), amount: item.amount, currency: item.currency, paymentMethodCode: item.methodCode, transferReference: item.transferReference || "", instructionsAr: item.bankAccountSnapshot?.notesAr || "", instructionsEn: item.bankAccountSnapshot?.notesEn || "", createdAt: item.createdAt, updatedAt: item.updatedAt })), pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
};

export const listAdvanceBalanceAccountLedgerAdminService = async ({ accountId, page = 1, limit = 20 }) => {
  assertObjectId(accountId, "accountId");
  const account = await AdvanceBalanceAccount.findById(accountId).select("user currency").lean();
  if (!account) throw new AppError("ADVANCE_BALANCE_ACCOUNT_NOT_FOUND", 404, "accountId");
  return listAdvanceBalanceLedgerService({ userId: account.user, currency: account.currency, page, limit });
};

const resolveTopUpBankAccount = async ({ bankAccountId, currency, session }) => {
  assertObjectId(bankAccountId, "bankAccountId");
  const account = await BankAccount.findById(bankAccountId).session(session);
  if (!isPublicBankAccountOperational(account) || normalizeCurrency(account.currency) !== normalizeCurrency(currency)) {
    throw new AppError("BANK_ACCOUNT_UNAVAILABLE", 409, "bankAccountId");
  }
  return account;
};

export const createAdvanceBalanceTopUpService = async ({
  userId, amount, currency, paymentMethodCode, bankAccountId = null,
  transferReference = "", uploadedFiles = [], idempotencyKey, actorId = null, req = null,
}) => withAdvanceBalanceTransaction(async (session) => {
  assertObjectId(userId, "userId");
  const normalizedAmount = normalizeAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const methodCode = String(paymentMethodCode || "").trim().toUpperCase();
  if (![PAYMENT_METHOD_CODES.CASH, PAYMENT_METHOD_CODES.BANK_TRANSFER].includes(methodCode)) {
    throw new AppError("CREDIT_COLLECTION_METHOD_NOT_SUPPORTED", 400, "paymentMethodCode");
  }
  const user = await User.findOne({ _id: userId, isActive: true }).session(session);
  if (!user) throw new AppError("USER_NOT_FOUND", 404, "userId");
  const account = await getOrCreateAccount({ userId, currency: normalizedCurrency, session, allowCreate: true });
  const bankAccount = methodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER
    ? await resolveTopUpBankAccount({ bankAccountId, currency: normalizedCurrency, session }) : null;
  const key = String(idempotencyKey || "").trim();
  if (!key) throw new AppError("PAYMENT_IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");
  const normalizedTransferReference = String(transferReference || "").trim();
  const transactionId = Array.isArray(uploadedFiles) && uploadedFiles.length
    ? new mongoose.Types.ObjectId()
    : null;
  const proofAttachments = transactionId
    ? normalizeUploadedPaymentProofs(uploadedFiles, transactionId)
    : [];
  if (methodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER && proofAttachments.length && !normalizedTransferReference) {
    throw new AppError("PAYMENT_REFERENCE_REQUIRED", 400, "transferReference");
  }

  let existing = await PaymentTransaction.findOne({ idempotencyKey: key, isDeleted: false }).session(session);
  if (existing) {
    if (existing.purpose !== PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP || String(existing.user) !== String(userId) || Number(existing.amount) !== normalizedAmount || existing.currency !== normalizedCurrency || existing.methodCode !== methodCode || String(existing.bankAccount || "") !== String(bankAccount?._id || "") || String(existing.transferReference || "") !== normalizedTransferReference) {
      throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
    }
    return { transaction: existing, account, alreadyProcessed: true };
  }

  const transaction = await createPaymentTransactionService({
    transactionId,
    user: userId, paymentMethodCode: methodCode, bankAccountId: bankAccount?._id || null,
    bankAccountSnapshot: bankAccount ? buildBankAccountSnapshot(bankAccount) : {},
    amount: normalizedAmount, currency: normalizedCurrency,
    status: methodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER
      ? (proofAttachments.length
          ? PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION
          : PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF)
      : PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    paymentReference: key, transferReference: normalizedTransferReference,
    proofAttachments, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
    advanceBalanceAccountId: account._id, idempotencyKey: key, createdBy: actorId,
    eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN, req, session,
  });

  if (methodCode === PAYMENT_METHOD_CODES.CASH) {
    await appendConfirmedFinancialEvent({ transactionId: transaction._id, operationKey: `${key}:capture`, type: FINANCIAL_EVENT_TYPES.CAPTURE, amount: normalizedAmount, currency: normalizedCurrency, occurredAt: new Date(), evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN, providerReference: transaction.paymentReference, session });
    const movement = await postAdvanceBalanceMovementInSession({ userId, currency: normalizedCurrency, amount: normalizedAmount, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: `${key}:balance`, sourceType: "TOP_UP", sourceId: transaction._id, paymentTransaction: transaction._id, createdBy: actorId, session });
    return { transaction, account: movement.account, alreadyProcessed: false };
  }
  return { transaction, account, alreadyProcessed: false };
});

export const approveAdvanceBalanceBankTopUpService = async ({ transactionId, adminUserId = null, notes = "", req = null }) => withAdvanceBalanceTransaction(async (session) => {
  assertObjectId(transactionId, "transactionId");
  const transaction = await PaymentTransaction.findOne({ _id: transactionId, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP, methodCode: PAYMENT_METHOD_CODES.BANK_TRANSFER, isDeleted: false }).select("+events +financialEvents").session(session);
  if (!transaction) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED) return { transaction, alreadyProcessed: true };
  if (![PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION, PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW].includes(transaction.status) || !transaction.proofAttachments?.length) {
    throw new AppError("PAYMENT_APPROVAL_NOT_ALLOWED", 409, "status");
  }
  const captured = await updatePaymentTransactionStatusService({ transactionId, toStatus: PAYMENT_TRANSACTION_STATUSES.CAPTURED, source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN, eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_APPROVED, message: notes || "Advance-balance bank top-up approved", updatedBy: adminUserId, extraUpdates: { verifiedBy: adminUserId, verifiedAt: new Date(), rejectionReason: "", notes }, req, failIfAlreadyTransitioned: true, session });
  await appendConfirmedFinancialEvent({ transactionId: captured._id, operationKey: `${captured.idempotencyKey}:capture`, type: FINANCIAL_EVENT_TYPES.CAPTURE, amount: captured.amount, currency: captured.currency, occurredAt: new Date(), evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN, providerReference: captured.transferReference || captured.paymentReference, session });
  const movement = await postAdvanceBalanceMovementInSession({ userId: captured.user, currency: captured.currency, amount: captured.amount, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: `${captured.idempotencyKey}:balance`, sourceType: "TOP_UP", sourceId: captured._id, paymentTransaction: captured._id, createdBy: adminUserId, note: notes, session });
  return { transaction: captured, account: movement.account, alreadyProcessed: false };
});

export const rejectAdvanceBalanceBankTopUpService = async ({ transactionId, reason, adminUserId = null, req = null }) => {
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) throw new AppError("PAYMENT_REJECTION_REASON_REQUIRED", 400, "reason");
  return withAdvanceBalanceTransaction(async (session) => {
    const transaction = await PaymentTransaction.findOne({ _id: transactionId, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP, methodCode: PAYMENT_METHOD_CODES.BANK_TRANSFER, isDeleted: false }).session(session);
    if (!transaction) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
    if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REJECTED) return { transaction, alreadyProcessed: true };
    if (![PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF, PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION, PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW].includes(transaction.status)) throw new AppError("PAYMENT_REJECTION_NOT_ALLOWED", 409, "status");
    const rejected = await updatePaymentTransactionStatusService({ transactionId, toStatus: PAYMENT_TRANSACTION_STATUSES.REJECTED, source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN, eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_REJECTED, message: normalizedReason, failureReason: normalizedReason, updatedBy: adminUserId, extraUpdates: { verifiedBy: adminUserId, verifiedAt: new Date(), rejectionReason: normalizedReason }, req, failIfAlreadyTransitioned: true, session });
    return { transaction: rejected, alreadyProcessed: false };
  });
};

/* Full-only payment for a DraftBooking. The debit, immutable payment evidence,
 * inventory/booking conversion and coupon consumption share one transaction.
 * No provider, SMTP or PDF operation runs before commit. */
export const payDraftWithAdvanceBalanceService = async ({
  draftId, userId, configurationId, amount, currency, req = null,
}, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  assertObjectId(draftId, "draftId");
  assertObjectId(userId, "userId");
  let conversion;
  let paymentTransaction;
  const operationKey = `advance-booking:${String(draftId)}`;
  await withAdvanceBalanceTransaction(async (session) => {
    const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: "draft", isDeleted: false }).session(session);
    if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
    const previous = draft.pricing?.toObject?.() || draft.pricing || {};
    const couponCode = previous.couponCandidate?.code || previous.coupon?.code;
    const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft, userId, session }) : null;
    const quote = await buildAuthoritativeDraftQuote({ draft, coupon, session, experimentalVisaCart });
    const consent = draft.priceChangeConsent;
    if ((Number(previous.version) === 2 && pricingQuoteChanged(previous, quote)) ||
        (consent && (!consent.acceptedAt || String(consent.acceptedBy || "") !== String(userId) ||
          consent.pricingFingerprint !== quoteFingerprint(quote)))) {
      const error = new AppError("PRICE_CHANGED", 409, "pricing");
      error.quote = quote;
      throw error;
    }
    const guardedDraft = await DraftBooking.findOneAndUpdate(
      { _id: draft._id, user: userId, status: "draft", __v: draft.__v },
      { $set: { pricing: quote, componentPricingSnapshots: draft.componentPricingSnapshots }, $inc: { __v: 1 } },
      { new: true, session },
    );
    if (!guardedDraft) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
    amount = quote.total;
    currency = quote.currency;
    const configuration = await PaymentConfiguration.findOne({
      _id: configurationId,
      paymentMethodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
      isActive: true,
      isDeleted: { $ne: true },
    }).session(session);
    if (!configuration) throw new AppError("PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING", 404, "configurationId");
    const eligibility = await assertAdvanceBalanceEligibleService({ userId, configuration, currency, amount, session });
    const existing = await PaymentTransaction.findOne({ idempotencyKey: operationKey, isDeleted: false }).session(session);
    if (existing) {
      if (existing.methodCode !== PAYMENT_METHOD_CODES.ADVANCE_BALANCE || Number(existing.amount) !== normalizeAmount(amount) || existing.currency !== normalizeCurrency(currency)) {
        throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
      }
      paymentTransaction = existing;
      conversion = await convertDraftToBooking({
        session, draftId, userId, req,
        paymentData: { paymentMethod: PAYMENT_METHOD_CODES.ADVANCE_BALANCE, paidAmount: amount, currency, paymentReference: operationKey, paymentTransactionId: existing._id },
      });
      return;
    }
    paymentTransaction = await createPaymentTransactionService({
      draftBooking: draft._id, user: draft.user, paymentConfigurationId: configuration._id,
      paymentMethodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE, amount, currency,
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED, paymentReference: operationKey,
      idempotencyKey: operationKey, createdBy: userId,
      eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.PUBLIC_API, req, session,
    });
    await appendConfirmedFinancialEvent({
      transactionId: paymentTransaction._id, operationKey: `${operationKey}:capture`,
      type: FINANCIAL_EVENT_TYPES.CAPTURE, amount, currency,
      occurredAt: new Date(), evidenceSource: FINANCIAL_EVIDENCE_SOURCES.SYSTEM,
      providerReference: operationKey, session,
    });
    await postAdvanceBalanceMovementInSession({
      userId, currency, amount, direction: DIRECTION.DEBIT, entryType: ENTRY.BOOKING_DEBIT,
      operationKey: `${operationKey}:balance`, sourceType: "DRAFT_BOOKING", sourceId: draft._id,
      paymentTransaction: paymentTransaction._id, createdBy: userId, session,
    });
    conversion = await convertDraftToBooking({
      session, draftId, userId, req,
      paymentData: { paymentMethod: PAYMENT_METHOD_CODES.ADVANCE_BALANCE, paidAmount: amount, currency, paymentReference: operationKey, paymentTransactionId: paymentTransaction._id },
    });
  });

  if (conversion?.postCommitRequired) {
    conversion = await runDraftBookingPostCommitSideEffects({ conversion, userId, req });
  }
  return { booking: conversion?.booking || null, transaction: paymentTransaction, alreadyProcessed: Boolean(conversion?.reused) };
};

// This records an administrator-confirmed outgoing refund only. It does not
// call a bank/provider and cannot be used as an automatic payout mechanism.
export const refundAdvanceBalanceExternallyService = async ({
  userId, currency, amount, refundMethod, refundReference = "", idempotencyKey,
  adminUserId = null, req = null,
}) => withAdvanceBalanceTransaction(async (session) => {
  const method = String(refundMethod || "").trim().toUpperCase();
  if (![PAYMENT_METHOD_CODES.CASH, PAYMENT_METHOD_CODES.BANK_TRANSFER].includes(method)) {
    throw new AppError("CREDIT_COLLECTION_METHOD_NOT_SUPPORTED", 400, "refundMethod");
  }
  if (method === PAYMENT_METHOD_CODES.BANK_TRANSFER && !String(refundReference || "").trim()) {
    throw new AppError("CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED", 400, "refundReference");
  }
  const key = String(idempotencyKey || "").trim();
  if (!key) throw new AppError("PAYMENT_IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");
  const normalizedAmount = normalizeAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const existing = await PaymentTransaction.findOne({ idempotencyKey: key, isDeleted: false })
    .session(session);
  if (existing) {
    if (existing.purpose !== PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL ||
      String(existing.user) !== String(userId) || existing.currency !== normalizedCurrency ||
      Number(existing.amount) !== normalizedAmount || existing.methodCode !== method) {
      throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
    }
    const account = await AdvanceBalanceAccount.findById(existing.advanceBalanceAccount).session(session);
    return { transaction: existing, account, alreadyProcessed: true };
  }
  const account = await getOrCreateAccount({ userId, currency: normalizedCurrency, session, allowCreate: false });
  if (!account) throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "availableAmount");
  const transaction = await createPaymentTransactionService({
    user: userId, paymentMethodCode: method, amount: normalizedAmount, currency: normalizedCurrency,
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    paymentReference: key, transferReference: String(refundReference || "").trim(),
    purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
    advanceBalanceAccountId: account._id, idempotencyKey: key, createdBy: adminUserId,
    metadata: { payoutProofRequired: method === PAYMENT_METHOD_CODES.BANK_TRANSFER },
    eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN, req, session,
  });
  const movement = await postAdvanceBalanceMovementInSession({
    userId, currency: normalizedCurrency, amount: normalizedAmount, direction: DIRECTION.RESERVE,
    entryType: ENTRY.RESERVATION, operationKey: `advance-external-refund:${key}:reserve`,
    sourceType: "ADVANCE_EXTERNAL_REFUND", sourceId: transaction._id,
    paymentTransaction: transaction._id, createdBy: adminUserId,
    note: `${method}:${String(refundReference || "").trim()}`, session,
  });
  if (!movement.alreadyProcessed) {
    await createAuditLog({ req, action: AUDIT_ACTIONS.REFUND, entity: AUDIT_ENTITIES.USER,
      entityId: userId, metadata: { currency: normalizedCurrency, amount: normalizedAmount, refundMethod: method, operationKey: key, status: "RESERVED" }, session });
  }
  return { transaction, account: movement.account, alreadyProcessed: false };
});

const getAdvanceWithdrawal = async ({ transactionId, session }) => {
  assertObjectId(transactionId, "transactionId");
  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
    isDeleted: false,
  }).session(session);
  if (!transaction) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  return transaction;
};

export const approveAdvanceBalanceExternalRefundService = async ({
  transactionId, payoutReference, adminUserId = null, req = null,
}) => withAdvanceBalanceTransaction(async (session) => {
  const transaction = await PaymentTransaction.findOne({ _id: transactionId, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL, isDeleted: false }).select("+metadata payoutAttachments").session(session);
  if (!transaction) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.SUCCESS) {
    const account = await AdvanceBalanceAccount.findById(transaction.advanceBalanceAccount).session(session);
    return { transaction, account, alreadyProcessed: true };
  }
  if (transaction.status !== PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL) {
    throw new AppError("PAYMENT_APPROVAL_NOT_ALLOWED", 409, "status");
  }
  const reference = String(payoutReference || "").trim();
  if (!reference) throw new AppError("CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED", 400, "payoutReference");
  // New bank withdrawals require evidence. Legacy transactions did not carry
  // this intent flag and remain reviewable rather than being retroactively
  // blocked by a policy introduced after they were created.
  if (transaction.metadata?.payoutProofRequired && !transaction.payoutAttachments?.length) {
    throw new AppError("PAYMENT_PROOF_REQUIRED", 409, "payoutAttachments");
  }
  const approved = await updatePaymentTransactionStatusService({
    transactionId: transaction._id, toStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
    message: "Advance balance external refund payout confirmed", updatedBy: adminUserId,
    extraUpdates: { verifiedBy: adminUserId, verifiedAt: new Date(), transferReference: reference }, req, session,
  });
  const movement = await postAdvanceBalanceMovementInSession({
    userId: approved.user, currency: approved.currency, amount: approved.amount,
    direction: DIRECTION.CONSUME_RESERVATION, entryType: ENTRY.EXTERNAL_REFUND_DEBIT,
    operationKey: `advance-external-refund:${approved.idempotencyKey}:consume`,
    sourceType: "ADVANCE_EXTERNAL_REFUND", sourceId: approved._id,
    paymentTransaction: approved._id, createdBy: adminUserId, note: reference, session,
  });
  if (!movement.alreadyProcessed) {
    await createAuditLog({ req, action: AUDIT_ACTIONS.REFUND, entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: approved._id, metadata: { status: "PAID_OUT", currency: approved.currency, amount: approved.amount } , session });
  }
  return { transaction: approved, account: movement.account, alreadyProcessed: false };
});

export const attachAdvanceBalanceWithdrawalPayoutProofService = async ({ transactionId, payoutReference, payoutAttachments = [], adminUserId = null }) => {
  assertObjectId(transactionId, "transactionId");
  const reference = String(payoutReference || "").trim();
  if (!reference) throw new AppError("CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED", 400, "payoutReference");
  if (!Array.isArray(payoutAttachments) || !payoutAttachments.length) throw new AppError("PAYMENT_PROOF_REQUIRED", 400, "payoutAttachments");
  const transaction = await PaymentTransaction.findOneAndUpdate({
    _id: transactionId, purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL, isDeleted: false,
  }, { $set: { transferReference: reference, payoutAttachments, updatedBy: adminUserId } }, { new: true });
  if (!transaction) throw new AppError("PAYMENT_PROOF_NOT_ALLOWED", 409, "transactionId");
  return transaction;
};

export const rejectAdvanceBalanceExternalRefundService = async ({
  transactionId, reason, adminUserId = null, req = null,
}) => withAdvanceBalanceTransaction(async (session) => {
  const transaction = await getAdvanceWithdrawal({ transactionId, session });
  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REJECTED) {
    const account = await AdvanceBalanceAccount.findById(transaction.advanceBalanceAccount).session(session);
    return { transaction, account, alreadyProcessed: true };
  }
  if (transaction.status !== PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL) {
    throw new AppError("PAYMENT_REJECTION_NOT_ALLOWED", 409, "status");
  }
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) throw new AppError("PAYMENT_REJECTION_REASON_REQUIRED", 400, "reason");
  const rejected = await updatePaymentTransactionStatusService({
    transactionId: transaction._id, toStatus: PAYMENT_TRANSACTION_STATUSES.REJECTED,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED, message: normalizedReason,
    failureReason: normalizedReason, updatedBy: adminUserId,
    extraUpdates: { rejectionReason: normalizedReason, verifiedBy: adminUserId, verifiedAt: new Date() }, req, session,
  });
  const movement = await postAdvanceBalanceMovementInSession({
    userId: rejected.user, currency: rejected.currency, amount: rejected.amount,
    direction: DIRECTION.RELEASE, entryType: ENTRY.RESERVATION_RELEASE,
    operationKey: `advance-external-refund:${rejected.idempotencyKey}:release`,
    sourceType: "ADVANCE_EXTERNAL_REFUND", sourceId: rejected._id,
    paymentTransaction: rejected._id, createdBy: adminUserId, note: normalizedReason, session,
  });
  if (!movement.alreadyProcessed) {
    await createAuditLog({ req, action: AUDIT_ACTIONS.REFUND, entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: rejected._id, metadata: { status: "REJECTED", currency: rejected.currency, amount: rejected.amount }, session });
  }
  return { transaction: rejected, account: movement.account, alreadyProcessed: false };
});

// Normal booking cancellations use this internal refund path for an advance
// payment. It appends immutable refund evidence and returns the money to the
// originating user in one transaction; no generic external-provider refund is
// attempted.
export const refundAdvanceBalanceBookingPaymentService = async ({
  transactionId, amount, operationKey, userId = null, req = null,
}) => withAdvanceBalanceTransaction(async (session) => {
  assertObjectId(transactionId, "transactionId");
  const normalizedAmount = normalizeAmount(amount);
  const key = String(operationKey || "").trim();
  if (!key) throw new AppError("FINANCIAL_EVENT_KEY_REQUIRED", 400, "operationKey");
  const transaction = await PaymentTransaction.findOne({
    _id: transactionId, methodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE, isDeleted: false,
  }).select("booking user currency +financialEvents").session(session);
  if (!transaction?.booking || !transaction.user) throw new AppError("PAYMENT_REFUND_NOT_PAID", 409, "transactionId");
  await appendConfirmedFinancialEvent({
    transactionId: transaction._id, operationKey: key, type: FINANCIAL_EVENT_TYPES.REFUND,
    amount: normalizedAmount, currency: transaction.currency, occurredAt: new Date(),
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.SYSTEM, providerReference: key, session,
  });
  const movement = await postAdvanceBalanceMovementInSession({
    userId: transaction.user, currency: transaction.currency, amount: normalizedAmount,
    direction: DIRECTION.CREDIT, entryType: ENTRY.CANCELLATION_REFUND,
    operationKey: `${key}:advance-balance`, sourceType: "BOOKING_CANCELLATION_REFUND",
    sourceId: transaction._id, paymentTransaction: transaction._id, booking: transaction.booking,
    createdBy: userId, session,
  });
  await applyPaymentSummaryToBooking({ bookingId: transaction.booking, session });
  return { status: PAYMENT_TRANSACTION_STATUSES.REFUNDED, transaction, account: movement.account,
    alreadyProcessed: movement.alreadyProcessed };
});

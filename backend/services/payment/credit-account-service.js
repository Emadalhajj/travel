/*
=====================================================
Credit Account Service
=====================================================

أهلية الائتمان والحد لكل عميل/وكيل، وحساب الرصيد المستخدم والمتاح.

الحماية الذرية:
-----------------------------------------------------
الحد محفوظ في مستند User واحد، لذلك تُنفَّذ كل زيادة في usedAmount
بتحديث مشروط واحد (used + amount <= limit). لكن ربط العداد بمعاملة الدفع
يتطلب أيضًا معاملة MongoDB واحدة: فلا تُلتزم الزيادة إلا مع تثبيت RESERVED
في PaymentTransaction، والعكس عند التحرير. usedAmount يمثل فقط التزامات
الائتمان القائمة ذات الحالة RESERVED؛ ومن ثم لا يُحرَّر إلا بانتقال ذري
واحد إلى RELEASED عند الإلغاء أو التحصيل في المرحلة اللاحقة.
=====================================================
*/

import mongoose from "mongoose";

import User from "../../models/user-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";

import AppError from "../../utils/AppError.js";
import { roundPrice } from "../../utils/roundPrice.js";

import { DEFAULT_CURRENCY } from "../../constants/currencies.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { PAYMENT_SECTION_CODE_VALUES } from "../../constants/payments/payment-section-codes.js";
import {
  AGENT_APPROVAL_STATUSES,
  COMMERCIAL_ACCOUNT_TYPES,
  CREDIT_LIMIT_MODES,
  CREDIT_SECTION_GRANT_MODES,
} from "../../constants/payments/credit-eligibility-constants.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";
import {
  CREDIT_AMOUNT_TOLERANCE,
  CREDIT_APPROVAL_STATUSES,
  CREDIT_DEFAULT_TERMS_DAYS,
  CREDIT_MAX_TERMS_DAYS,
  CREDIT_RESERVATION_STATUSES,
} from "../../constants/payments/credit-constants.js";

import { createAuditLog } from "../audit/audit-log-service.js";
import { assertCanManageUser } from "../users/user-authorization-policy.js";
import {
  applyPaymentSummaryToBooking,
  createPaymentTransactionService,
  normalizeUploadedPaymentProofs,
  recordPaymentTransactionEventService,
  updatePaymentTransactionStatusService,
} from "./paymentTransaction-service.js";
import { appendConfirmedFinancialEvent } from "./payment-financial-event-service.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import {
  findInventoryHoldByPaymentTransactionService,
  getInventoryHoldForCommitService,
  releaseInventoryHoldService,
} from "../booking/inventory-hold-service.js";
import {
  claimDraftCoupon,
  releaseDraftCouponClaim,
} from "../pricing/coupon-service.js";
import {
  convertDraftToBooking,
  restoreDraftAfterPaymentRejectionService,
  runDraftBookingPostCommitSideEffects,
} from "../draft-bookings/draft-booking-service.js";
import { createBookingLog } from "../booking/booking-log-service.js";
import {
  isCreditRequestExpired,
  isPendingCreditRequest,
} from "./credit-request-policy.js";
import {
  buildBankAccountSnapshot,
  isPublicBankAccountOperational,
} from "./payment-operational-policy.js";
import { sendCreditDebtReminderNotification } from "../notifications/payment-notification-service.js";
import { postAdvanceBalanceMovementInSession } from "./advance-balance-service.js";
import {
  ADVANCE_BALANCE_DIRECTIONS,
  ADVANCE_BALANCE_ENTRY_TYPES,
} from "../../constants/payments/advance-balance-constants.js";

const RESERVATION = CREDIT_RESERVATION_STATUSES;
const ACCOUNT_PROJECTION = "role isActive commercialProfile creditSectionGrants creditAccount";
const EDITABLE_ACCOUNT_FIELDS = [
  "enabled",
  "limitMode",
  "creditLimit",
  "currency",
  "defaultTermsDays",
];

const validateObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const normalizeAmount = (value) => {
  const amount = roundPrice(Number(value));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }
  return amount;
};

const normalizeCurrency = (value) =>
  String(value || "")
    .trim()
    .toUpperCase();

const normalizeSectionCode = (value) => String(value || "").trim().toUpperCase();

const normalizeCreditLimitMode = (value) =>
  String(value || CREDIT_LIMIT_MODES.LIMITED).trim().toUpperCase()
    === CREDIT_LIMIT_MODES.UNLIMITED
    ? CREDIT_LIMIT_MODES.UNLIMITED
    : CREDIT_LIMIT_MODES.LIMITED;

const DAY_MS = 24 * 60 * 60 * 1000;
const normalizeOverduePolicy = (value = {}) => ({
  graceDays: Math.max(0, Number.parseInt(value?.graceDays, 10) || 0),
  reminderEnabled: value?.reminderEnabled === true,
  reminderLeadDays: Math.max(0, Number.parseInt(value?.reminderLeadDays, 10) || 0),
  reminderIntervalDays: Math.max(1, Number.parseInt(value?.reminderIntervalDays, 10) || 7),
});

const getCommercialProfile = (user) => {
  const accountType = user?.commercialProfile?.accountType
    || COMMERCIAL_ACCOUNT_TYPES.CUSTOMER;
  return {
    accountType,
    agentApprovalStatus: user?.commercialProfile?.agentApprovalStatus
      || (accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT
        ? AGENT_APPROVAL_STATUSES.PENDING
        : AGENT_APPROVAL_STATUSES.NOT_APPLICABLE),
  };
};

const getKnownSectionUsage = (account, sectionCode) => {
  const entries = Array.isArray(account?.sectionUsage) ? account.sectionUsage : [];
  const usedByKnownSections = entries.reduce(
    (total, item) => total + Math.max(0, Number(item?.usedAmount || 0)),
    0,
  );
  const usedBySection = entries
    .filter((item) => normalizeSectionCode(item?.sectionCode) === sectionCode)
    .reduce((total, item) => total + Math.max(0, Number(item?.usedAmount || 0)), 0);
  const unallocatedLegacyUsage = Math.max(
    0,
    Number(account?.usedAmount || 0) - usedByKnownSections,
  );
  return {
    usedBySection: roundPrice(usedBySection),
    // Legacy reservations have no provable section. Counting them
    // conservatively against every new section prevents a hidden over-limit.
    unallocatedLegacyUsage: roundPrice(unallocatedLegacyUsage),
  };
};

const getIndividualGrant = (user, sectionCode) =>
  (Array.isArray(user?.creditSectionGrants) ? user.creditSectionGrants : [])
    .find((grant) => normalizeSectionCode(grant?.sectionCode) === sectionCode)
    || null;

const assertCreditPolicyCurrency = ({ configuration, currency }) => {
  const supported = Array.isArray(configuration?.supportedCurrencies)
    ? configuration.supportedCurrencies.map(normalizeCurrency).filter(Boolean)
    : [];
  if (supported.length && !supported.includes(currency)) {
    throw new AppError("CREDIT_CURRENCY_MISMATCH", 409, "currency");
  }
};

const getActiveCreditConfiguration = async ({ sectionCode, session = null }) => {
  const query = PaymentConfiguration.findOne({
    sectionCode,
    paymentMethodCode: PAYMENT_METHOD_CODES.CREDIT,
    isActive: true,
    isDeleted: { $ne: true },
  });
  if (session) query.session(session);
  return query;
};

const throwCreditIneligible = (field = "creditAccount") => {
  throw new AppError("CREDIT_NOT_ELIGIBLE", 403, field);
};

const resolveCreditEligibility = ({ user, configuration, sectionCode, amount, currency }) => {
  if (!user || user.isActive === false || !configuration) {
    throwCreditIneligible("creditPolicy");
  }

  const profile = getCommercialProfile(user);
  const policy = configuration.creditPolicy || {};
  const grant = getIndividualGrant(user, sectionCode);
  const normalizedAmount = amount == null ? null : normalizeAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);
  const isAgent = profile.accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT;
  const classPolicy = isAgent ? policy.agent : policy.customer;

  if (!classPolicy?.enabled) throwCreditIneligible("creditPolicy");
  if (
    isAgent &&
    profile.agentApprovalStatus !== AGENT_APPROVAL_STATUSES.APPROVED
  ) {
    throwCreditIneligible("commercialProfile.agentApprovalStatus");
  }
  // Agent commercial approval and CREDIT authorization are deliberately
  // separate. Existing agents remain blocked until a superAdmin explicitly
  // enables their account-level CREDIT permission.
  if (isAgent && user?.creditAccount?.enabled !== true) {
    throwCreditIneligible("creditAccount.enabled");
  }
  if (grant?.mode === CREDIT_SECTION_GRANT_MODES.DENY) {
    throwCreditIneligible("creditSectionGrants");
  }

  let source = "";
  let sectionLimit = 0;
  let sectionLimitMode = CREDIT_LIMIT_MODES.LIMITED;
  let termsDays = null;
  let policyCurrency = "";
  if (grant?.mode === CREDIT_SECTION_GRANT_MODES.CUSTOM) {
    source = "USER_CUSTOM";
    sectionLimitMode = normalizeCreditLimitMode(grant.limitMode);
    sectionLimit = roundPrice(Number(grant.creditLimit || 0));
    termsDays = Number(grant.termsDays || 0);
    policyCurrency = normalizeCurrency(grant.currency);
  } else if ((!isAgent && classPolicy.defaultGrantEnabled === true) || isAgent) {
    source = isAgent ? "AGENT_DEFAULT" : "CUSTOMER_DEFAULT";
    sectionLimitMode = normalizeCreditLimitMode(classPolicy.defaultLimitMode);
    sectionLimit = roundPrice(Number(classPolicy.defaultCreditLimit || 0));
    termsDays = Number(classPolicy.defaultTermsDays || 0);
    policyCurrency = normalizeCurrency(classPolicy.currency || DEFAULT_CURRENCY);
  } else {
    throwCreditIneligible("creditSectionGrants");
  }

  if (
    (sectionLimitMode !== CREDIT_LIMIT_MODES.UNLIMITED && sectionLimit <= CREDIT_AMOUNT_TOLERANCE) ||
    !Number.isInteger(termsDays) || termsDays <= 0
  ) {
    throwCreditIneligible("creditPolicy");
  }
  if (policyCurrency !== normalizedCurrency) {
    throw new AppError("CREDIT_CURRENCY_MISMATCH", 409, "currency");
  }
  assertCreditPolicyCurrency({ configuration, currency: normalizedCurrency });

  const account = user.creditAccount || {};
  const hasGlobalCreditControl = account.enabled === true;
  const globalLimitMode = hasGlobalCreditControl
    ? normalizeCreditLimitMode(account.limitMode)
    : null;
  const hasGlobalLimit = globalLimitMode === CREDIT_LIMIT_MODES.LIMITED;
  if (hasGlobalCreditControl && normalizeCurrency(account.currency) !== normalizedCurrency) {
    throw new AppError("CREDIT_CURRENCY_MISMATCH", 409, "currency");
  }
  const balance = buildCreditBalance(user);
  const usage = getKnownSectionUsage(account, sectionCode);
  const sectionUsedAmount = roundPrice(
    usage.usedBySection + usage.unallocatedLegacyUsage,
  );
  const sectionAvailableAmount = sectionLimitMode === CREDIT_LIMIT_MODES.UNLIMITED
    ? null
    : Math.max(0, roundPrice(sectionLimit - sectionUsedAmount));
  const globalAvailableAmount = hasGlobalLimit ? balance.availableAmount : null;
  const boundedAvailableAmounts = [sectionAvailableAmount, globalAvailableAmount]
    .filter((value) => Number.isFinite(value));
  const availableAmount = boundedAvailableAmounts.length
    ? Math.max(0, Math.min(...boundedAvailableAmounts))
    : null;

  if (
    normalizedAmount != null &&
    availableAmount != null &&
    normalizedAmount > availableAmount + CREDIT_AMOUNT_TOLERANCE
  ) {
    throw new AppError("CREDIT_LIMIT_EXCEEDED", 409, "amount", {
      available: availableAmount,
      requested: normalizedAmount,
    });
  }

  return {
    eligible: true,
    sectionCode,
    accountType: profile.accountType,
    grantSource: source,
    sectionLimit,
    sectionLimitMode,
    sectionUsedAmount,
    sectionAvailableAmount,
    hasGlobalLimit,
    globalLimitMode,
    globalAvailableAmount,
    availableAmount,
    termsDays,
    currency: normalizedCurrency,
    configurationId: configuration._id,
  };
};

const buildCreditPolicyContext = ({ user, configuration, sectionCode }) => {
  const profile = getCommercialProfile(user);
  const isAgent = profile.accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT;
  const classPolicy = isAgent
    ? configuration?.creditPolicy?.agent
    : configuration?.creditPolicy?.customer;
  const grant = getIndividualGrant(user, sectionCode);
  return {
    configured: Boolean(configuration),
    creditEnabled: Boolean(configuration?.isActive),
    accountType: profile.accountType,
    classAllowed: Boolean(classPolicy?.enabled),
    accountCreditEnabled: user?.creditAccount?.enabled === true,
    requiresAgentApproval: isAgent,
    requiresAccountCreditAuthorization: isAgent,
    defaultGrantEnabled: isAgent
      ? Boolean(classPolicy?.enabled)
      : classPolicy?.defaultGrantEnabled === true,
    defaultCreditLimit: Number(classPolicy?.defaultCreditLimit || 0),
    defaultLimitMode: normalizeCreditLimitMode(classPolicy?.defaultLimitMode),
    defaultTermsDays: Number(classPolicy?.defaultTermsDays || 0) || null,
    currency: normalizeCurrency(classPolicy?.currency || ""),
    individualGrantMode: grant?.mode || CREDIT_SECTION_GRANT_MODES.INHERIT,
  };
};

const reservationFields = (fields) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      `credit.reservation.${key}`,
      value,
    ]),
  );

const withCreditTransaction = async (work, session = null) => {
  if (session) return work(session);
  const ownedSession = await mongoose.startSession();
  try {
    let result;
    await ownedSession.withTransaction(async () => {
      result = await work(ownedSession);
    });
    return result;
  } finally {
    await ownedSession.endSession();
  }
};

const getCreditDecisionCandidate = async ({ transactionId, session }) =>
  PaymentTransaction.findOne({ _id: transactionId, isDeleted: false })
    .select("+events")
    .session(session);

const assertPendingCreditDecision = ({ transaction, now }) => {
  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }
  if (
    transaction.methodCode === PAYMENT_METHOD_CODES.CREDIT &&
    !transaction.credit
  ) {
    throw new AppError(
      "CREDIT_REQUEST_LEGACY_REQUIRES_RESUBMISSION",
      409,
      "credit",
    );
  }
  if (isCreditRequestExpired(transaction, now)) {
    throw new AppError("CREDIT_REQUEST_EXPIRED", 409, "credit");
  }
  if (!isPendingCreditRequest(transaction)) {
    throw new AppError("CREDIT_REQUEST_NOT_PENDING", 409, "status");
  }
  if (!transaction.draftBooking || !transaction.user) {
    throw new AppError("PAYMENT_DRAFT_LINK_MISSING", 409, "draftBooking");
  }
  return transaction;
};

const buildApprovedCredit = ({
  credit,
  amount,
  currency,
  eligibility = null,
  adminUserId,
  now,
}) => {
  const termsDays = Number(eligibility?.termsDays || credit.termsDays || 0);
  if (!Number.isInteger(termsDays) || termsDays <= 0) {
    throw new AppError("CREDIT_REQUEST_NOT_PENDING", 409, "credit.termsDays");
  }
  const dueDate = new Date(now);
  dueDate.setUTCDate(dueDate.getUTCDate() + termsDays);
  return {
    ...(typeof credit.toObject === "function" ? credit.toObject() : credit),
    approvalStatus: CREDIT_APPROVAL_STATUSES.APPROVED,
    decidedAt: now,
    decidedBy: adminUserId || null,
    approvedAt: now,
    approvedBy: adminUserId || null,
    dueDate,
    approvedTermsSnapshot: {
      termsDays,
      amount: roundPrice(amount),
      currency: normalizeCurrency(currency),
      sectionCode: eligibility?.sectionCode || credit?.eligibilitySnapshot?.sectionCode || "",
      grantSource: eligibility?.grantSource || credit?.eligibilitySnapshot?.grantSource || "",
      approvedAt: now,
    },
  };
};

const buildRejectedCredit = ({ credit, adminUserId, now }) => ({
  ...(typeof credit?.toObject === "function" ? credit.toObject() : credit),
  approvalStatus: CREDIT_APPROVAL_STATUSES.REJECTED,
  decidedAt: now,
  decidedBy: adminUserId || null,
});

const CREDIT_COLLECTION_METHODS = new Set([
  PAYMENT_METHOD_CODES.CASH,
  PAYMENT_METHOD_CODES.BANK_TRANSFER,
  PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
]);

const normalizeCollectionIdempotencyKey = ({ transactionId, idempotencyKey }) => {
  const key = String(idempotencyKey || "").trim();
  if (!key) throw new AppError("PAYMENT_IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");
  return `credit-collection:${String(transactionId)}:${key}`;
};

const assertApprovedCreditCollection = (transaction) => {
  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }
  if (
    transaction.methodCode !== PAYMENT_METHOD_CODES.CREDIT ||
    transaction.status !== PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION ||
    transaction.credit?.approvalStatus !== CREDIT_APPROVAL_STATUSES.APPROVED
  ) {
    throw new AppError("CREDIT_COLLECTION_NOT_ALLOWED", 409, "status");
  }
  if (!transaction.booking || !transaction.user) {
    throw new AppError("PAYMENT_BOOKING_LINK_MISSING", 409, "booking");
  }
  if (transaction.credit?.cancellationSettlement?.status === "PROCESSING") {
    throw new AppError("CREDIT_CANCELLATION_SETTLEMENT_IN_PROGRESS", 409, "credit.cancellationSettlement");
  }
  if (
    transaction.credit?.reservation?.status !== RESERVATION.RESERVED ||
    Number(transaction.credit?.reservation?.amount || 0) <= CREDIT_AMOUNT_TOLERANCE
  ) {
    throw new AppError("CREDIT_COLLECTION_ALREADY_SETTLED", 409, "credit");
  }
  return transaction;
};

const assertExistingCreditCollection = ({
  collection,
  creditTransactionId,
  amount,
  currency,
  paymentMethodCode,
  bankAccountId = null,
}) => {
  const matches =
    String(collection?.creditCollectionOf || "") === String(creditTransactionId) &&
    Math.abs(Number(collection?.amount || 0) - amount) < CREDIT_AMOUNT_TOLERANCE &&
    normalizeCurrency(collection?.currency) === currency &&
    String(collection?.methodCode || "").toUpperCase() === paymentMethodCode &&
    (
      paymentMethodCode !== PAYMENT_METHOD_CODES.BANK_TRANSFER ||
      String(collection?.bankAccount || "") === String(bankAccountId || "")
    );
  if (!matches) {
    throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
  }
  return collection;
};

const resolveCreditCollectionBankAccount = async ({
  bankAccountId,
  currency,
  session = null,
}) => {
  if (!bankAccountId) {
    throw new AppError("BANK_ACCOUNT_SELECTION_REQUIRED", 400, "bankAccountId");
  }
  validateObjectId(bankAccountId, "bankAccountId");

  let query = BankAccount.findOne({
    _id: bankAccountId,
    isDeleted: { $ne: true },
  }).select(
    "bankNameAr bankNameEn accountNameAr accountNameEn beneficiaryName iban accountNumber swiftCode notesAr notesEn currency isActive isPublic isDeleted",
  );
  if (session) query = query.session(session);
  const account = await query;
  if (!isPublicBankAccountOperational(account)) {
    throw new AppError("BANK_ACCOUNT_UNAVAILABLE", 400, "bankAccountId");
  }
  if (normalizeCurrency(account.currency) !== normalizeCurrency(currency)) {
    throw new AppError("CREDIT_CURRENCY_MISMATCH", 409, "bankAccountId");
  }
  return account;
};

/*
The child transaction is the evidence for one actual collection. This shared
settlement is intentionally invoked only after CASH is confirmed by an admin
or a BANK_TRANSFER child has passed the existing proof/review flow. Keeping
the parent decrement here prevents the two collection methods drifting apart.
*/
const settleConfirmedCreditCollection = async ({
  collection,
  parent,
  adminUserId,
  req,
  session,
  now,
}) => {
  const amount = normalizeAmount(collection.amount);
  const remainingBefore = roundPrice(parent.credit.reservation.amount);
  const reserved = await PaymentTransaction.findOneAndUpdate(
    {
      _id: parent._id,
      isDeleted: false,
      status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.APPROVED,
      "credit.reservation.status": RESERVATION.RESERVED,
      "credit.reservation.amount": { $gte: amount - CREDIT_AMOUNT_TOLERANCE },
    },
    { $inc: { "credit.reservation.amount": -amount } },
    { new: true, runValidators: true, session },
  ).select("+events");
  if (!reserved) {
    throw new AppError("CREDIT_COLLECTION_EXCEEDS_REMAINING", 409, "amount");
  }

  await releaseCreditService({
    userId: parent.user,
    amount,
    sectionCode: parent.credit?.reservation?.sectionCode || "",
    session,
  });

  if (Number(reserved.credit.reservation.amount || 0) <= CREDIT_AMOUNT_TOLERANCE) {
    reserved.credit.reservation.amount = 0;
    reserved.credit.reservation.status = RESERVATION.RELEASED;
    reserved.credit.reservation.releasedAt = now;
  }
  const reference = collection.transferReference || collection.paymentReference;
  await recordPaymentTransactionEventService({
    transaction: reserved,
    fromStatus: reserved.status,
    toStatus: reserved.status,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.CREDIT_COLLECTION_RECORDED,
    message: "Confirmed credit collection recorded",
    providerReference: reference,
    createdBy: adminUserId,
    session,
  });

  let booking = await applyPaymentSummaryToBooking({
    bookingId: parent.booking,
    session,
  });
  // Once a booking is cancelled, its remaining balance is the frozen
  // cancellation debt, not the original booking total minus later captures.
  // A post-cancellation collection is still allowed only to settle that debt.
  const cancellationSettlementStatus = booking.cancellationDecision?.settlementStatus;
  if (booking.cancellationDecision?.isCreditSettlement &&
    ["SETTLED", "CREDIT_REFUND_PENDING"].includes(cancellationSettlementStatus)) {
    const debt = roundPrice(reserved.credit?.reservation?.amount || 0);
    booking = await Booking.findByIdAndUpdate(
      booking._id,
      {
        $set: {
          remainingAmount: debt,
          paymentStatus: debt > CREDIT_AMOUNT_TOLERANCE ? "pending" : "paid",
        },
      },
      { new: true, session, runValidators: true },
    );
  }
  await createBookingLog({
    BookingLog,
    booking: booking._id,
    action: "credit_collection_recorded",
    messageAr: "تم تسجيل تحصيل من المديونية الائتمانية",
    messageEn: "Credit debt collection recorded",
    newValue: {
      creditTransaction: parent._id,
      collectionTransaction: collection._id,
      amount,
      currency: parent.currency,
      paidAmount: booking.paidAmount,
      remainingAmount: booking.remainingAmount,
      paymentStatus: booking.paymentStatus,
    },
    req,
    session,
  });
  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.CREDIT_COLLECTION_RECORDED,
    entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
    entityId: parent._id,
    before: { reservedAmount: remainingBefore },
    after: {
      collectionTransaction: collection._id,
      reservedAmount: reserved.credit.reservation.amount,
      paidAmount: booking.paidAmount,
      remainingAmount: booking.remainingAmount,
    },
    metadata: { paymentMethodCode: collection.methodCode },
    session,
  });

  return { booking, creditTransaction: reserved };
};

export const buildCreditBalance = (user) => {
  const account = user?.creditAccount || {};
  const limitMode = normalizeCreditLimitMode(account.limitMode);
  const creditLimit = Math.max(0, roundPrice(account.creditLimit || 0));
  const usedAmount = Math.max(0, roundPrice(account.usedAmount || 0));
  return {
    userId: user?._id || null,
    enabled: Boolean(account.enabled),
    limitMode,
    isUnlimited: Boolean(account.enabled) && limitMode === CREDIT_LIMIT_MODES.UNLIMITED,
    currency: account.currency || DEFAULT_CURRENCY,
    creditLimit,
    usedAmount,
    availableAmount:
      Boolean(account.enabled) && limitMode === CREDIT_LIMIT_MODES.UNLIMITED
        ? null
        : Math.max(0, roundPrice(creditLimit - usedAmount)),
    defaultTermsDays: account.defaultTermsDays || CREDIT_DEFAULT_TERMS_DAYS,
  };
};

const assertAccountCanCover = ({ user, amount, currency }) => {
  if (!user || user.isActive === false || !user.creditAccount?.enabled) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 403, "creditAccount");
  }
  const balance = buildCreditBalance(user);
  if (balance.currency !== currency) {
    throw new AppError("CREDIT_CURRENCY_MISMATCH", 409, "currency");
  }
  if (
    balance.limitMode !== CREDIT_LIMIT_MODES.UNLIMITED &&
    amount > balance.availableAmount + CREDIT_AMOUNT_TOLERANCE
  ) {
    throw new AppError("CREDIT_LIMIT_EXCEEDED", 409, "amount", {
      available: balance.availableAmount,
      requested: amount,
    });
  }
  return balance;
};

export const getCreditBalanceService = async ({ userId }) => {
  validateObjectId(userId, "userId");
  const user = await User.findById(userId).select(ACCOUNT_PROJECTION);
  if (!user) throw new AppError("USER_NOT_FOUND", 404, "user");
  return buildCreditBalance(user);
};

// This is a read-only lifecycle classification. It intentionally does not
// block checkout, mutate a payment status, add fees, or alter a reservation.
export const getCreditDebtLifecycleState = ({
  transaction,
  policy = {},
  now = new Date(),
}) => {
  const remainingAmount = Math.max(0, roundPrice(
    Number(transaction?.credit?.reservation?.amount || 0),
  ));
  const dueDate = transaction?.credit?.dueDate
    ? new Date(transaction.credit.dueDate)
    : null;
  const overduePolicy = normalizeOverduePolicy(policy);
  if (remainingAmount <= CREDIT_AMOUNT_TOLERANCE) {
    return { status: "SETTLED", remainingAmount, dueDate, overdueAt: null, policy: overduePolicy };
  }
  if (!dueDate || Number.isNaN(dueDate.getTime())) {
    return { status: "NO_DUE_DATE", remainingAmount, dueDate: null, overdueAt: null, policy: overduePolicy };
  }
  const nowMs = new Date(now).getTime();
  const overdueAt = new Date(dueDate.getTime() + overduePolicy.graceDays * DAY_MS);
  if (nowMs > overdueAt.getTime()) {
    return { status: "OVERDUE", remainingAmount, dueDate, overdueAt, policy: overduePolicy };
  }
  if (nowMs > dueDate.getTime()) {
    return { status: "GRACE", remainingAmount, dueDate, overdueAt, policy: overduePolicy };
  }
  if (dueDate.getTime() - nowMs <= overduePolicy.reminderLeadDays * DAY_MS) {
    return { status: "DUE_SOON", remainingAmount, dueDate, overdueAt, policy: overduePolicy };
  }
  return { status: "CURRENT", remainingAmount, dueDate, overdueAt, policy: overduePolicy };
};

const creditSectionCodeForTransaction = (transaction) => normalizeSectionCode(
  transaction?.credit?.approvedTermsSnapshot?.sectionCode ||
  transaction?.credit?.eligibilitySnapshot?.sectionCode,
);

const getCreditPoliciesBySection = async ({ sectionCodes, session = null }) => {
  const uniqueCodes = [...new Set(sectionCodes.filter(Boolean))];
  if (!uniqueCodes.length) return new Map();
  let query = PaymentConfiguration.find({
    isDeleted: { $ne: true },
    isActive: true,
    paymentMethodCode: PAYMENT_METHOD_CODES.CREDIT,
    sectionCode: { $in: uniqueCodes },
  }).select("sectionCode creditPolicy").lean();
  if (session) query = query.session(session);
  const configurations = await query;
  return new Map(configurations.map((item) => [
    normalizeSectionCode(item.sectionCode),
    normalizeOverduePolicy(item.creditPolicy?.overdue),
  ]));
};

export const listCreditDebtMonitoringService = async ({
  page = 1,
  limit = 20,
  search = "",
  debtStatus = "",
  now = new Date(),
}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const filter = {
    isDeleted: false,
    methodCode: PAYMENT_METHOD_CODES.CREDIT,
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.APPROVED,
    booking: { $ne: null },
  };
  const normalizedSearch = String(search || "").trim();
  if (normalizedSearch) {
    const escaped = normalizedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { paymentReference: { $regex: escaped, $options: "i" } },
      { "credit.approvedTermsSnapshot.sectionCode": { $regex: escaped, $options: "i" } },
    ];
  }
  // Debt state is policy-derived and different sections can have different
  // grace periods. Classify the complete filtered report before paginating so
  // a status filter never reports page-local totals or skips matching debts.
  const rows = await PaymentTransaction.find(filter)
    .select("paymentReference amount currency status createdAt booking user credit")
    .populate({ path: "booking", select: "bookingNumber paidAmount remainingAmount paymentStatus" })
    .populate({ path: "user", select: "firstName lastName username email" })
    .sort({ "credit.dueDate": 1, _id: 1 })
    .lean();
  const policies = await getCreditPoliciesBySection({
    sectionCodes: rows.map(creditSectionCodeForTransaction),
  });
  const normalizedStatus = String(debtStatus || "").trim().toUpperCase();
  const classifiedItems = rows.map((transaction) => {
    const sectionCode = creditSectionCodeForTransaction(transaction);
    const lifecycle = getCreditDebtLifecycleState({
      transaction,
      policy: policies.get(sectionCode),
      now,
    });
    return {
      transactionId: transaction._id,
      paymentReference: transaction.paymentReference || "",
      paymentMethodCode: PAYMENT_METHOD_CODES.CREDIT,
      amount: transaction.amount,
      currency: transaction.currency,
      status: transaction.status,
      createdAt: transaction.createdAt,
      bookingId: transaction.booking?._id || transaction.booking || null,
      bookingNumber: transaction.booking?.bookingNumber || "",
      customerId: transaction.user?._id || transaction.user || null,
      customerName: [transaction.user?.firstName, transaction.user?.lastName]
        .filter(Boolean)
        .join(" ") || transaction.user?.username || "",
      customerEmail: transaction.user?.email || "",
      sectionCode,
      creditDebt: lifecycle,
    };
  }).filter((item) => !normalizedStatus || item.creditDebt.status === normalizedStatus);
  // Keep report totals independent of the requested page.  Debt monitoring
  // is an operational report, so calculating these values from `items` would
  // silently understate outstanding balances whenever pagination is active.
  const summary = classifiedItems.reduce((result, item) => {
    const debtAmount = Math.max(0, roundPrice(item.amount || 0));
    const remainingAmount = Math.max(0, roundPrice(item.creditDebt?.remainingAmount || 0));
    const collectedAmount = Math.max(0, roundPrice(debtAmount - remainingAmount));
    const debtStatus = item.creditDebt?.status || "CURRENT";
    const currency = normalizeCurrency(item.currency || DEFAULT_CURRENCY);
    result.totalDebtAmount = roundPrice(result.totalDebtAmount + debtAmount);
    result.totalCollectedAmount = roundPrice(result.totalCollectedAmount + collectedAmount);
    result.totalRemainingAmount = roundPrice(result.totalRemainingAmount + remainingAmount);
    result.totalDebtByCurrency[currency] = roundPrice((result.totalDebtByCurrency[currency] || 0) + debtAmount);
    result.totalCollectedByCurrency[currency] = roundPrice((result.totalCollectedByCurrency[currency] || 0) + collectedAmount);
    result.totalRemainingByCurrency[currency] = roundPrice((result.totalRemainingByCurrency[currency] || 0) + remainingAmount);
    result.statusCounts[debtStatus] = (result.statusCounts[debtStatus] || 0) + 1;
    return result;
  }, {
    totalDebtAmount: 0,
    totalCollectedAmount: 0,
    totalRemainingAmount: 0,
    totalDebtByCurrency: {},
    totalCollectedByCurrency: {},
    totalRemainingByCurrency: {},
    statusCounts: {},
  });
  const currencyAmounts = (totals) => Object.entries(totals)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, amount]) => ({ currency, amount }));
  summary.totalDebtByCurrency = currencyAmounts(summary.totalDebtByCurrency);
  summary.totalCollectedByCurrency = currencyAmounts(summary.totalCollectedByCurrency);
  summary.totalRemainingByCurrency = currencyAmounts(summary.totalRemainingByCurrency);
  const total = classifiedItems.length;
  const offset = (safePage - 1) * safeLimit;
  const items = classifiedItems.slice(offset, offset + safeLimit);
  return {
    items,
    summary,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: offset + safeLimit < total,
      hasPreviousPage: safePage > 1,
    },
  };
};

export const queueCreditDebtReminderNotificationsService = async ({
  now = new Date(),
  limit = 100,
  req = null,
  dependencies = {},
} = {}) => {
  const sendReminder = dependencies.sendReminder || sendCreditDebtReminderNotification;
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 100));
  // Unit/recovery harnesses without a durable connection must not buffer a
  // query. There is no work to claim until MongoDB is available.
  if (PaymentTransaction.db.readyState !== 1) {
    return { processed: 0, queued: 0, failed: 0, skipped: 0, results: [] };
  }
  const rows = await PaymentTransaction.find({
    isDeleted: false,
    methodCode: PAYMENT_METHOD_CODES.CREDIT,
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.APPROVED,
    "credit.dueDate": { $type: "date", $lte: new Date(new Date(now).getTime() + CREDIT_MAX_TERMS_DAYS * DAY_MS) },
    "credit.reservation.amount": { $gt: CREDIT_AMOUNT_TOLERANCE },
  })
    .select("paymentReference amount currency status booking user credit")
    .populate({ path: "booking", select: "bookingNumber customer" })
    .sort({ "credit.dueDate": 1, _id: 1 })
    .limit(safeLimit)
    .lean();
  const policies = await getCreditPoliciesBySection({
    sectionCodes: rows.map(creditSectionCodeForTransaction),
  });
  const results = [];
  for (const transaction of rows) {
    const lifecycle = getCreditDebtLifecycleState({
      transaction,
      policy: policies.get(creditSectionCodeForTransaction(transaction)),
      now,
    });
    if (!lifecycle.policy.reminderEnabled || !["DUE_SOON", "OVERDUE"].includes(lifecycle.status)) {
      results.push({ transactionId: String(transaction._id), status: "skipped" });
      continue;
    }
    const bucket = lifecycle.status === "OVERDUE"
      ? Math.floor((new Date(now).getTime() - lifecycle.overdueAt.getTime()) /
        (lifecycle.policy.reminderIntervalDays * DAY_MS))
      : 0;
    const reminderKey = `credit:${String(transaction._id)}:${lifecycle.status.toLowerCase()}:${new Date(lifecycle.dueDate).toISOString()}:${bucket}`;
    try {
      await sendReminder({
        transaction,
        booking: transaction.booking,
        kind: lifecycle.status === "OVERDUE" ? "overdue" : "due_soon",
        dueDate: lifecycle.dueDate,
        remainingAmount: lifecycle.remainingAmount,
        reminderKey,
        req,
      });
      results.push({ transactionId: String(transaction._id), status: "queued" });
    } catch {
      results.push({ transactionId: String(transaction._id), status: "failed" });
    }
  }
  return {
    processed: results.length,
    queued: results.filter((item) => item.status === "queued").length,
    failed: results.filter((item) => item.status === "failed").length,
    skipped: results.filter((item) => item.status === "skipped").length,
    results,
  };
};

// Read-only display eligibility intentionally exposes no balance or policy
// numbers. Execution always calls assertCreditEligibleService with an amount.
export const getCreditEligibilityForDisplayService = async ({
  userId,
  sectionCode,
  currency = DEFAULT_CURRENCY,
}) => {
  try {
    const result = await getCreditEligibilityService({ userId, sectionCode, currency });
    return { eligible: true, sectionCode: result.sectionCode };
  } catch (error) {
    if (error instanceof AppError) {
      return { eligible: false, sectionCode: normalizeSectionCode(sectionCode) };
    }
    throw error;
  }
};

export const getCreditEligibilityService = async ({
  userId,
  sectionCode,
  amount = null,
  currency = DEFAULT_CURRENCY,
  session = null,
  includePolicyContext = false,
}) => {
  validateObjectId(userId, "userId");
  const normalizedSectionCode = normalizeSectionCode(sectionCode);
  if (!PAYMENT_SECTION_CODE_VALUES.includes(normalizedSectionCode)) {
    throwCreditIneligible("sectionCode");
  }
  const [user, configuration] = await Promise.all([
    User.findById(userId).select(ACCOUNT_PROJECTION).session(session),
    getActiveCreditConfiguration({ sectionCode: normalizedSectionCode, session }),
  ]);
  const input = {
    user,
    configuration,
    sectionCode: normalizedSectionCode,
    amount,
    currency,
  };
  if (!includePolicyContext) return resolveCreditEligibility(input);

  const policyContext = buildCreditPolicyContext(input);
  try {
    return {
      ...resolveCreditEligibility(input),
      policyContext,
    };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return {
      eligible: false,
      sectionCode: normalizedSectionCode,
      accountType: policyContext.accountType,
      policyContext,
      ineligibilityCode: error.code || error.message,
      ineligibilityField: error.field || null,
    };
  }
};

// A non-section call remains for the pre-policy legacy request path only.
// Every new checkout and approval supplies sectionCode.
export const assertCreditEligibleService = async ({
  userId,
  amount,
  currency,
  sectionCode = "",
  session = null,
}) => {
  if (normalizeSectionCode(sectionCode)) {
    return getCreditEligibilityService({ userId, sectionCode, amount, currency, session });
  }
  validateObjectId(userId, "userId");
  const user = await User.findById(userId).select(ACCOUNT_PROJECTION).session(session);
  return assertAccountCanCover({
    user,
    amount: normalizeAmount(amount),
    currency: normalizeCurrency(currency),
  });
};

const sectionUsageValueExpression = (sectionCode) => ({
  $let: {
    vars: {
      matches: {
        $filter: {
          input: { $ifNull: ["$creditAccount.sectionUsage", []] },
          as: "usage",
          cond: { $eq: ["$$usage.sectionCode", sectionCode] },
        },
      },
    },
    in: {
      $ifNull: [
        {
          $arrayElemAt: [
            { $map: { input: "$$matches", as: "usage", in: "$$usage.usedAmount" } },
            0,
          ],
        },
        0,
      ],
    },
  },
});

const knownSectionUsageExpression = {
  $sum: {
    $map: {
      input: { $ifNull: ["$creditAccount.sectionUsage", []] },
      as: "usage",
      in: { $ifNull: ["$$usage.usedAmount", 0] },
    },
  },
};

const legacyUnallocatedUsageExpression = {
  $max: [
    0,
    {
      $subtract: [
        { $ifNull: ["$creditAccount.usedAmount", 0] },
        knownSectionUsageExpression,
      ],
    },
  ],
};

export const reserveCreditService = async ({
  userId,
  amount,
  currency,
  sectionCode = "",
  eligibility = null,
  session = null,
}) => {
  validateObjectId(userId, "userId");
  const normalizedAmount = normalizeAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);

  const normalizedSectionCode = normalizeSectionCode(sectionCode);
  if (!normalizedSectionCode) {
    const updated = await User.findOneAndUpdate(
      {
        _id: userId,
        isActive: true,
        "creditAccount.enabled": true,
        "creditAccount.currency": normalizedCurrency,
        $expr: {
          $lte: [
            { $add: [{ $ifNull: ["$creditAccount.usedAmount", 0] }, normalizedAmount] },
            { $add: ["$creditAccount.creditLimit", CREDIT_AMOUNT_TOLERANCE] },
          ],
        },
      },
      { $inc: { "creditAccount.usedAmount": normalizedAmount } },
      { new: true, session },
    ).select(ACCOUNT_PROJECTION);
    if (updated) return buildCreditBalance(updated);
    const user = await User.findById(userId).select(ACCOUNT_PROJECTION).session(session);
    assertAccountCanCover({ user, amount: normalizedAmount, currency: normalizedCurrency });
    throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "creditAccount");
  }
  if (!PAYMENT_SECTION_CODE_VALUES.includes(normalizedSectionCode)) {
    throwCreditIneligible("sectionCode");
  }

  const effective = eligibility || await getCreditEligibilityService({
    userId,
    sectionCode: normalizedSectionCode,
    amount: normalizedAmount,
    currency: normalizedCurrency,
    session,
  });

  // The zero-value entry is created only at a real reservation. Inside a
  // caller transaction it rolls back with the payment request if later work
  // fails; outside a transaction it is harmless metadata, never a grant.
  await User.updateOne(
    {
      _id: userId,
      "creditAccount.sectionUsage.sectionCode": { $ne: normalizedSectionCode },
    },
    {
      $addToSet: {
        "creditAccount.sectionUsage": { sectionCode: normalizedSectionCode, usedAmount: 0 },
      },
    },
    { session },
  );

  const sectionUsage = sectionUsageValueExpression(normalizedSectionCode);
  const conditions = [];
  if (effective.sectionLimitMode !== CREDIT_LIMIT_MODES.UNLIMITED) {
    conditions.push({
      $lte: [
        { $add: [sectionUsage, legacyUnallocatedUsageExpression, normalizedAmount] },
        { $add: [effective.sectionLimit, CREDIT_AMOUNT_TOLERANCE] },
      ],
    });
  }
  if (effective.hasGlobalLimit) {
    conditions.push({
      $lte: [
        { $add: [{ $ifNull: ["$creditAccount.usedAmount", 0] }, normalizedAmount] },
        { $add: ["$creditAccount.creditLimit", CREDIT_AMOUNT_TOLERANCE] },
      ],
    });
  }

  const updated = await User.findOneAndUpdate(
    {
      _id: userId,
      isActive: true,
      "creditAccount.sectionUsage.sectionCode": normalizedSectionCode,
      ...(conditions.length ? { $expr: { $and: conditions } } : {}),
    },
    {
      $inc: {
        "creditAccount.usedAmount": normalizedAmount,
        "creditAccount.sectionUsage.$.usedAmount": normalizedAmount,
      },
    },
    { new: true, session },
  ).select(ACCOUNT_PROJECTION);

  if (updated) return buildCreditBalance(updated);

  await getCreditEligibilityService({
    userId,
    sectionCode: normalizedSectionCode,
    amount: normalizedAmount,
    currency: normalizedCurrency,
    session,
  });
  throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "creditAccount");
};

export const releaseCreditService = async ({
  userId,
  amount,
  sectionCode = "",
  session = null,
}) => {
  validateObjectId(userId, "userId");
  const normalizedAmount = normalizeAmount(amount);

  const normalizedSectionCode = normalizeSectionCode(sectionCode);
  const update = { $inc: { "creditAccount.usedAmount": -normalizedAmount } };
  const filter = {
    _id: userId,
    "creditAccount.usedAmount": { $gte: normalizedAmount - CREDIT_AMOUNT_TOLERANCE },
  };
  if (normalizedSectionCode) {
    filter["creditAccount.sectionUsage"] = {
      $elemMatch: {
        sectionCode: normalizedSectionCode,
        usedAmount: { $gte: normalizedAmount - CREDIT_AMOUNT_TOLERANCE },
      },
    };
    update.$inc["creditAccount.sectionUsage.$.usedAmount"] = -normalizedAmount;
  }
  let updated = await User.findOneAndUpdate(
    filter,
    update,
    { new: true, session },
  ).select(ACCOUNT_PROJECTION);

  // A section-aware reservation must never be clamped against a different
  // section. Legacy (pre-policy) rows retain the old defensive clamp only.
  if (!updated && normalizedSectionCode) {
    throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "creditAccount");
  }

  // الرصيد المسجل أقل من المطلوب إرجاعه (انحراف قديم): لا يُسمح بقيمة سالبة.
  if (!updated) {
    updated = await User.findOneAndUpdate(
      {
        _id: userId,
        "creditAccount.usedAmount": {
          $lt: normalizedAmount - CREDIT_AMOUNT_TOLERANCE,
        },
      },
      { $set: { "creditAccount.usedAmount": 0 } },
      { new: true, session },
    ).select(ACCOUNT_PROJECTION);
  }

  if (!updated)
    throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "creditAccount");
  return buildCreditBalance(updated);
};

const diagnoseReservationClaim = async ({
  transactionId,
  now,
  session = null,
}) => {
  const current = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  })
    .select("methodCode status credit")
    .session(session);

  if (!current) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  if (current.methodCode === PAYMENT_METHOD_CODES.CREDIT && !current.credit) {
    throw new AppError(
      "CREDIT_REQUEST_LEGACY_REQUIRES_RESUBMISSION",
      409,
      "credit",
    );
  }

  const state = current.credit?.reservation?.status;
  if (state === RESERVATION.RESERVED) {
    return { transaction: current, reserved: false, alreadyReserved: true };
  }
  if (state === RESERVATION.RESERVING) {
    throw new AppError("CREDIT_RESERVATION_IN_PROGRESS", 409, "credit");
  }
  if (isPendingCreditRequest(current) && isCreditRequestExpired(current, now)) {
    throw new AppError("CREDIT_REQUEST_EXPIRED", 409, "credit");
  }
  throw new AppError("CREDIT_REQUEST_NOT_PENDING", 409, "status");
};

/*
يحجز مبلغ المعاملة من الرصيد الائتماني مرة واحدة فقط (idempotent).
أساس لخطوة الموافقة لاحقًا؛ لا يغيّر حالة المعاملة ولا ينشئ حجزًا.
*/
export const reserveCreditForTransactionService = async ({
  transactionId,
  now = new Date(),
  dependencies = {},
  eligibility = null,
  session = null,
}) => {
  validateObjectId(transactionId, "transactionId");
  const runTransaction = dependencies.withTransaction
    || ((work) => withCreditTransaction(work, session));
  const afterAccountReservation =
    dependencies.afterAccountReservation || (async () => {});

  return runTransaction(async (session) => {
    const claimed = await PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        isDeleted: false,
        methodCode: PAYMENT_METHOD_CODES.CREDIT,
        status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
        "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.PENDING,
        "credit.approvalExpiresAt": { $gt: now },
        "credit.reservation.status": RESERVATION.NONE,
      },
      { $set: reservationFields({ status: RESERVATION.RESERVING }) },
      { new: true, session },
    );

    if (!claimed)
      return diagnoseReservationClaim({ transactionId, now, session });

    await reserveCreditService({
      userId: claimed.user,
      amount: claimed.amount,
      currency: claimed.currency,
      sectionCode: claimed.credit?.eligibilitySnapshot?.sectionCode || "",
      eligibility,
      session,
    });
    await afterAccountReservation({ transaction: claimed, session });

    const reserved = await PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        "credit.reservation.status": RESERVATION.RESERVING,
      },
      {
        $set: reservationFields({
          status: RESERVATION.RESERVED,
          amount: roundPrice(claimed.amount),
          sectionCode: claimed.credit?.eligibilitySnapshot?.sectionCode || "",
          reservedAt: now,
        }),
      },
      { new: true, session },
    );

    if (!reserved)
      throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "credit");
    return { transaction: reserved, reserved: true, alreadyReserved: false };
  });
};

export const releaseCreditForTransactionService = async ({
  transactionId,
  now = new Date(),
  dependencies = {},
  session = null,
}) => {
  validateObjectId(transactionId, "transactionId");
  const runTransaction = dependencies.withTransaction
    || ((work) => withCreditTransaction(work, session));

  return runTransaction(async (session) => {
    const claimed = await PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        isDeleted: false,
        "credit.reservation.status": RESERVATION.RESERVED,
      },
      {
        $set: reservationFields({
          status: RESERVATION.RELEASED,
          releasedAt: now,
        }),
      },
      { new: true, session },
    );

    if (!claimed) return { released: false, transaction: null };

    await releaseCreditService({
      userId: claimed.user,
      amount: claimed.credit.reservation.amount,
      sectionCode: claimed.credit.reservation.sectionCode || "",
      session,
    });
    return { released: true, transaction: claimed };
  });
};

/*
Credit approval is deliberately a single transaction: the request claim,
credit-limit reservation, fresh inventory commitment, coupon consumption,
Booking creation, PaymentTransaction attachment, and audit/timeline writes
either commit together or do not exist. PDF and external delivery stay out of
this transaction and are recovered from the Booking intents after commit.
*/
export const approveCreditService = async ({
  transactionId,
  adminUserId = null,
  req = null,
  now = new Date(),
}) => {
  validateObjectId(transactionId, "transactionId");

  let conversion = null;
  let approvedTransaction = null;
  try {
    await withCreditTransaction(async (session) => {
      const candidate = assertPendingCreditDecision({
        transaction: await getCreditDecisionCandidate({ transactionId, session }),
        now,
      });

      const sectionCode = normalizeSectionCode(
        candidate.credit?.eligibilitySnapshot?.sectionCode,
      );
      // New requests carry their section snapshot. Old requests retain the
      // pre-policy global-account path and are never silently assigned a
      // section or a new grant.
      const eligibility = sectionCode
        ? await assertCreditEligibleService({
            userId: candidate.user,
            amount: candidate.amount,
            currency: candidate.currency,
            sectionCode,
            session,
          })
        : null;

      const reservation = await reserveCreditForTransactionService({
        transactionId: candidate._id,
        now,
        eligibility,
        session,
      });
      const reservedTransaction = reservation.transaction;

      // A stored coupon snapshot is not enough: the exact claim must still
      // belong to this payment transaction. claimDraftCoupon is idempotent
      // for an existing valid claim and rejects a released/invalid claim.
      const couponDraft = await DraftBooking.findOne({
        _id: reservedTransaction.draftBooking,
        isDeleted: false,
      }).session(session);
      if (couponDraft?.pricing?.coupon?.couponId) {
        await claimDraftCoupon({
          draft: couponDraft,
          userId: reservedTransaction.user,
          paymentTransactionId: reservedTransaction._id,
          now,
          session,
        });
      }

      // A short checkout hold may have expired while the request awaited
      // review. Release only that stale hold in this transaction, then let
      // convertDraftToBooking acquire and commit a fresh authoritative hold.
      const existingHold = await findInventoryHoldByPaymentTransactionService({
        paymentTransaction: reservedTransaction._id,
        session,
      });
      let inventoryHoldId = null;
      if (existingHold?._id) {
        try {
          await getInventoryHoldForCommitService({
            holdId: existingHold._id,
            draftBooking: reservedTransaction.draftBooking,
            paymentTransaction: reservedTransaction._id,
            session,
          });
          inventoryHoldId = existingHold._id;
        } catch (error) {
          if (existingHold.isActive) {
            await releaseInventoryHoldService({
              holdId: existingHold._id,
              reason: "credit_approval_revalidate_inventory",
              req,
              session,
            });
          } else {
            throw error;
          }
        }
      }

      conversion = await convertDraftToBooking({
        session,
        draftId: reservedTransaction.draftBooking,
        userId: reservedTransaction.user,
        req,
        inventoryHoldId,
        paymentData: {
          paymentMethod: PAYMENT_METHOD_CODES.CREDIT,
          paidAmount: 0,
          currency: reservedTransaction.currency,
          paymentReference: reservedTransaction.paymentReference,
          paymentTransactionId: reservedTransaction._id,
          approvedCreditTransactionId: reservedTransaction._id,
        },
      });

      const approvedCredit = buildApprovedCredit({
        credit: reservedTransaction.credit,
        amount: reservedTransaction.amount,
        currency: reservedTransaction.currency,
        eligibility,
        adminUserId,
        now,
      });
      approvedTransaction = await updatePaymentTransactionStatusService({
        transactionId: reservedTransaction._id,
        toStatus: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.CREDIT_REQUEST_APPROVED,
        message: "Credit request approved; collection is pending",
        updatedBy: adminUserId,
        extraUpdates: { credit: approvedCredit },
        req,
        auditAction: AUDIT_ACTIONS.CREDIT_REQUEST_APPROVED,
        failIfAlreadyTransitioned: true,
        session,
      });

      await createBookingLog({
        BookingLog,
        booking: conversion.booking._id,
        action: "credit_approved",
        messageAr: "تم اعتماد الدفع الآجل والحجز بانتظار التحصيل",
        messageEn: "Credit payment approved; collection is pending",
        newValue: {
          paymentTransaction: approvedTransaction._id,
          paymentStatus: conversion.booking.paymentStatus,
          paidAmount: conversion.booking.paidAmount,
          remainingAmount: conversion.booking.remainingAmount,
          dueDate: approvedCredit.dueDate,
        },
        req,
        session,
      });
    });
  } catch (error) {
    // A lost HTTP response or a concurrent repeat after commit returns the
    // same durable result without attempting another reservation or booking.
    const existing = await PaymentTransaction.findOne({
      _id: transactionId,
      isDeleted: false,
      methodCode: PAYMENT_METHOD_CODES.CREDIT,
      status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.APPROVED,
    });
    if (existing?.booking) {
      return { transaction: existing, bookingId: existing.booking, alreadyProcessed: true };
    }
    throw error;
  }

  const postCommit = await runDraftBookingPostCommitSideEffects({
    conversion,
    userId: approvedTransaction.user,
    req,
  });
  return {
    transaction: approvedTransaction,
    booking: postCommit.booking,
    alreadyProcessed: false,
  };
};

export const rejectCreditService = async ({
  transactionId,
  reason,
  adminUserId = null,
  req = null,
  now = new Date(),
}) => {
  validateObjectId(transactionId, "transactionId");
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) {
    throw new AppError("PAYMENT_REJECTION_REASON_REQUIRED", 400, "reason");
  }

  let rejectedTransaction = null;
  await withCreditTransaction(async (session) => {
    const candidate = assertPendingCreditDecision({
      transaction: await getCreditDecisionCandidate({ transactionId, session }),
      now,
    });
    if (candidate.credit?.reservation?.status === RESERVATION.RESERVING) {
      throw new AppError("CREDIT_RESERVATION_IN_PROGRESS", 409, "credit");
    }

    rejectedTransaction = await updatePaymentTransactionStatusService({
      transactionId: candidate._id,
      toStatus: PAYMENT_TRANSACTION_STATUSES.REJECTED,
      source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
      eventCode: PAYMENT_TRANSACTION_EVENT_CODES.CREDIT_REQUEST_REJECTED,
      message: normalizedReason,
      failureReason: normalizedReason,
      updatedBy: adminUserId,
      extraUpdates: {
        verifiedBy: adminUserId,
        verifiedAt: now,
        rejectionReason: normalizedReason,
        credit: buildRejectedCredit({
          credit: candidate.credit,
          adminUserId,
          now,
        }),
      },
      req,
      auditAction: AUDIT_ACTIONS.CREDIT_REQUEST_REJECTED,
      failIfAlreadyTransitioned: true,
      session,
    });

    if (candidate.credit?.reservation?.status === RESERVATION.RESERVED) {
      await releaseCreditForTransactionService({
        transactionId: candidate._id,
        now,
        session,
      });
    }

    const hold = await findInventoryHoldByPaymentTransactionService({
      paymentTransaction: candidate._id,
      session,
    });
    if (hold?._id && hold.isActive) {
      await releaseInventoryHoldService({
        holdId: hold._id,
        reason: "credit_request_rejected",
        req,
        session,
      });
    }
    await releaseDraftCouponClaim({
      paymentTransactionId: candidate._id,
      session,
    });
    await restoreDraftAfterPaymentRejectionService({
      draftId: candidate.draftBooking,
      session,
    });
  });

  // releaseCreditForTransactionService updates the nested reservation with a
  // guarded write; return the durable final document rather than the earlier
  // pre-release status snapshot.
  const finalTransaction = await PaymentTransaction.findById(
    rejectedTransaction._id,
  );
  return { transaction: finalTransaction || rejectedTransaction, alreadyProcessed: false };
};

/*
Each collection is a new, immutable PaymentTransaction linked to the original
CREDIT approval. The approved CREDIT row itself remains an approval/debt row;
only this child row receives CAPTURE evidence. All monetary state changes are
committed together, so a failed Booking summary or audit cannot release credit
without recording the matching collection.
*/
export const recordCreditCollectionService = async ({
  creditTransactionId,
  amount,
  paymentMethodCode,
  bankAccountId = null,
  paymentReference = "",
  transferReference = "",
  uploadedFiles = [],
  idempotencyKey,
  adminUserId = null,
  req = null,
  now = new Date(),
  session: externalSession = null,
}) => {
  validateObjectId(creditTransactionId, "creditTransactionId");
  const normalizedAmount = normalizeAmount(amount);
  const normalizedMethodCode = String(paymentMethodCode || "").trim().toUpperCase();
  const normalizedPaymentReference = String(paymentReference || "").trim();
  const normalizedTransferReference = String(transferReference || "").trim();
  const collectionTransactionId = Array.isArray(uploadedFiles) && uploadedFiles.length
    ? new mongoose.Types.ObjectId()
    : null;
  const proofAttachments = collectionTransactionId
    ? normalizeUploadedPaymentProofs(uploadedFiles, collectionTransactionId)
    : [];
  const collectionKey = normalizeCollectionIdempotencyKey({
    transactionId: creditTransactionId,
    idempotencyKey,
  });

  if (!CREDIT_COLLECTION_METHODS.has(normalizedMethodCode)) {
    throw new AppError("CREDIT_COLLECTION_METHOD_NOT_SUPPORTED", 400, "paymentMethodCode");
  }
  if (normalizedMethodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER) {
    if (!bankAccountId) {
      throw new AppError("BANK_ACCOUNT_SELECTION_REQUIRED", 400, "bankAccountId");
    }
    validateObjectId(bankAccountId, "bankAccountId");
    if (proofAttachments.length && !normalizedTransferReference) {
      throw new AppError("PAYMENT_REFERENCE_REQUIRED", 400, "transferReference");
    }
  }

  let result = null;
  try {
    result = await withCreditTransaction(async (session) => {
      let existingQuery = PaymentTransaction.findOne({
        idempotencyKey: collectionKey,
        isDeleted: false,
      }).select("+financialEvents");
      existingQuery = existingQuery.session(session);
      const existing = await existingQuery;
      if (existing) {
        const parent = await PaymentTransaction.findOne({
          _id: creditTransactionId,
          isDeleted: false,
        }).select("currency booking").session(session);
        const collection = assertExistingCreditCollection({
          collection: existing,
          creditTransactionId,
          amount: normalizedAmount,
          currency: normalizeCurrency(parent?.currency),
          paymentMethodCode: normalizedMethodCode,
          bankAccountId,
        });
        return { collection, booking: parent?.booking || null, alreadyProcessed: true };
      }

      const parent = assertApprovedCreditCollection(
        await PaymentTransaction.findOne({
          _id: creditTransactionId,
          isDeleted: false,
        }).select("+events").session(session),
      );
      const remainingBefore = roundPrice(parent.credit.reservation.amount);
      if (normalizedAmount > remainingBefore + CREDIT_AMOUNT_TOLERANCE) {
        throw new AppError("CREDIT_COLLECTION_EXCEEDS_REMAINING", 409, "amount", {
          remainingAmount: remainingBefore,
          requestedAmount: normalizedAmount,
        });
      }

      const bankAccount = normalizedMethodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER
        ? await resolveCreditCollectionBankAccount({
            bankAccountId,
            currency: parent.currency,
            session,
          })
        : null;

      const collection = await createPaymentTransactionService({
        transactionId: collectionTransactionId,
        booking: parent.booking,
        user: parent.user,
        paymentMethodCode: normalizedMethodCode,
        bankAccountId: bankAccount?._id || null,
        bankAccountSnapshot: bankAccount
          ? buildBankAccountSnapshot(bankAccount)
          : {},
        amount: normalizedAmount,
        currency: parent.currency,
        // A bank reference is merely a claim. Its child remains pending proof
        // and cannot touch the booking balance or the credit reservation until
        // the existing bank-transfer review explicitly captures it.
        status: normalizedMethodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER
          ? (proofAttachments.length
              ? PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION
              : PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF)
          : PAYMENT_TRANSACTION_STATUSES.CAPTURED,
        paymentReference: normalizedPaymentReference || collectionKey,
        transferReference: normalizedTransferReference,
        proofAttachments,
        creditCollectionOf: parent._id,
        idempotencyKey: collectionKey,
        createdBy: adminUserId,
        eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
        req,
        session,
      });

      // createPaymentTransactionService can only return an existing record
      // for the same idempotency key. Revalidate before touching the debt.
      if (String(collection.creditCollectionOf || "") !== String(parent._id)) {
        throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
      }

      if (normalizedMethodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER) {
        return {
          collection,
          booking: parent.booking,
          creditTransaction: parent,
          alreadyProcessed: false,
          pendingVerification: true,
        };
      }

      if (normalizedMethodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
        await postAdvanceBalanceMovementInSession({
          userId: parent.user,
          currency: parent.currency,
          amount: normalizedAmount,
          direction: ADVANCE_BALANCE_DIRECTIONS.DEBIT,
          entryType: ADVANCE_BALANCE_ENTRY_TYPES.CREDIT_COLLECTION_DEBIT,
          operationKey: `${collectionKey}:advance-balance`,
          sourceType: "CREDIT_COLLECTION",
          sourceId: collection._id,
          paymentTransaction: collection._id,
          booking: parent.booking,
          creditTransaction: parent._id,
          createdBy: adminUserId,
          session,
        });
      }

      await appendConfirmedFinancialEvent({
        transactionId: collection._id,
        operationKey: collectionKey,
        type: FINANCIAL_EVENT_TYPES.CAPTURE,
        amount: normalizedAmount,
        currency: parent.currency,
        occurredAt: now,
        evidenceSource: normalizedMethodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE
          ? FINANCIAL_EVIDENCE_SOURCES.SYSTEM
          : FINANCIAL_EVIDENCE_SOURCES.ADMIN,
        providerReference: normalizedTransferReference || normalizedPaymentReference,
        session,
      });

      const settlement = await settleConfirmedCreditCollection({
        collection,
        parent,
        adminUserId,
        req,
        session,
        now,
      });
      return { collection, ...settlement, alreadyProcessed: false };
    }, externalSession);
  } catch (error) {
    // A duplicate key after a lost HTTP response is safe to resolve only when
    // it is the exact collection requested for this CREDIT transaction.
    if (error?.code === 11000) {
      const existing = await PaymentTransaction.findOne({
        idempotencyKey: collectionKey,
        isDeleted: false,
      }).select("+financialEvents");
      if (existing) {
        return {
          collection: assertExistingCreditCollection({
            collection: existing,
            creditTransactionId,
            amount: normalizedAmount,
            currency: normalizeCurrency((await PaymentTransaction.findById(creditTransactionId)
              .select("currency"))?.currency),
            paymentMethodCode: normalizedMethodCode,
            bankAccountId,
          }),
          booking: (await PaymentTransaction.findById(creditTransactionId)
            .populate("booking", "paidAmount remainingAmount paymentStatus"))?.booking || null,
          alreadyProcessed: true,
        };
      }
    }
    throw error;
  }

  return result;
};

/*
 * A verified standalone top-up represents money already received. An admin
 * may allocate it exactly once: one part settles the nominated CREDIT debt
 * and the remainder stays prepaid. The source top-up is never rewritten and
 * the child collection still provides the usual immutable CREDIT history.
 */
export const allocateAdvanceTopUpToCreditService = async ({
  topUpTransactionId,
  creditTransactionId,
  creditAmount,
  balanceAmount,
  idempotencyKey,
  adminUserId = null,
  req = null,
  now = new Date(),
}) => {
  validateObjectId(topUpTransactionId, "topUpTransactionId");
  validateObjectId(creditTransactionId, "creditTransactionId");
  const normalizedCreditAmount = normalizeAmount(creditAmount);
  const normalizedBalanceAmount = roundPrice(Number(balanceAmount));
  if (!Number.isFinite(normalizedBalanceAmount) || normalizedBalanceAmount < 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "balanceAmount");
  }
  const key = String(idempotencyKey || "").trim();
  if (!key) throw new AppError("PAYMENT_IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");

  return withCreditTransaction(async (session) => {
    const topUp = await PaymentTransaction.findOne({
      _id: topUpTransactionId,
      isDeleted: false,
      purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    }).select("+advanceBalanceAllocation").session(session);
    if (!topUp) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "topUpTransactionId");

    const expectedTotal = roundPrice(normalizedCreditAmount + normalizedBalanceAmount);
    if (Math.abs(expectedTotal - Number(topUp.amount || 0)) > CREDIT_AMOUNT_TOLERANCE) {
      throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "creditAmount", {
        receivedAmount: topUp.amount,
        allocatedAmount: expectedTotal,
      });
    }
    const existing = topUp.advanceBalanceAllocation;
    if (existing?.operationKey) {
      if (existing.operationKey === key &&
        String(existing.creditTransaction || "") === String(creditTransactionId) &&
        Math.abs(Number(existing.creditAmount || 0) - normalizedCreditAmount) < CREDIT_AMOUNT_TOLERANCE &&
        Math.abs(Number(existing.balanceAmount || 0) - normalizedBalanceAmount) < CREDIT_AMOUNT_TOLERANCE) {
        const collection = await PaymentTransaction.findOne({
          idempotencyKey: `advance-topup-allocation:${topUp._id}:${key}`,
          isDeleted: false,
        }).session(session);
        return { topUp, collection, alreadyProcessed: true };
      }
      throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
    }

    const creditTransaction = assertApprovedCreditCollection(
      await PaymentTransaction.findOne({ _id: creditTransactionId, isDeleted: false }).session(session),
    );
    if (String(creditTransaction.user) !== String(topUp.user) ||
      normalizeCurrency(creditTransaction.currency) !== normalizeCurrency(topUp.currency)) {
      throw new AppError("CREDIT_COLLECTION_NOT_ALLOWED", 409, "creditTransactionId");
    }

    const collectionResult = await recordCreditCollectionService({
      creditTransactionId,
      amount: normalizedCreditAmount,
      paymentMethodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
      idempotencyKey: `advance-topup-allocation:${topUp._id}:${key}`,
      adminUserId,
      req,
      now,
      session,
    });
    const marked = await PaymentTransaction.findOneAndUpdate({
      _id: topUp._id,
      "advanceBalanceAllocation.operationKey": { $in: [null, ""] },
    }, {
      $set: {
        advanceBalanceAllocation: {
          operationKey: key,
          creditTransaction: creditTransactionId,
          creditAmount: normalizedCreditAmount,
          balanceAmount: normalizedBalanceAmount,
          allocatedBy: adminUserId,
          allocatedAt: now,
        },
      },
    }, { new: true, session });
    if (!marked) throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "idempotencyKey");
    return { topUp: marked, collection: collectionResult.collection, alreadyProcessed: false };
  });
};

const CREDIT_BANK_REVIEWABLE_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
]);

const getCreditBankCollection = async ({ transactionId, session }) => {
  let query = PaymentTransaction.findOne({ _id: transactionId, isDeleted: false })
    .select("+events +financialEvents");
  if (session) query = query.session(session);
  const collection = await query;
  if (!collection) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }
  if (
    collection.methodCode !== PAYMENT_METHOD_CODES.BANK_TRANSFER ||
    !collection.creditCollectionOf
  ) {
    throw new AppError("PAYMENT_NOT_BANK_TRANSFER", 400, "transactionId");
  }
  return collection;
};

export const approveCreditBankTransferCollectionService = async ({
  transactionId,
  adminUserId = null,
  notes = "",
  req = null,
  now = new Date(),
}) => withCreditTransaction(async (session) => {
  const collection = await getCreditBankCollection({ transactionId, session });
  if (collection.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED) {
    return { collection, booking: collection.booking || null, alreadyProcessed: true };
  }
  if (!CREDIT_BANK_REVIEWABLE_STATUSES.has(collection.status)) {
    throw new AppError("PAYMENT_APPROVAL_NOT_ALLOWED", 409, "status");
  }
  if (!Array.isArray(collection.proofAttachments) || !collection.proofAttachments.length) {
    throw new AppError("PAYMENT_PROOF_REQUIRED", 409, "proofAttachments");
  }

  const parent = assertApprovedCreditCollection(
    await PaymentTransaction.findOne({
      _id: collection.creditCollectionOf,
      isDeleted: false,
    }).select("+events").session(session),
  );
  if (Number(collection.amount || 0) > Number(parent.credit.reservation.amount || 0) + CREDIT_AMOUNT_TOLERANCE) {
    throw new AppError("CREDIT_COLLECTION_EXCEEDS_REMAINING", 409, "amount");
  }

  const captured = await updatePaymentTransactionStatusService({
    transactionId: collection._id,
    toStatus: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_APPROVED,
    message: notes || "Credit bank-transfer collection approved by administrator",
    updatedBy: adminUserId,
    extraUpdates: {
      verifiedBy: adminUserId,
      verifiedAt: now,
      rejectionReason: "",
      notes,
    },
    req,
    auditAction: AUDIT_ACTIONS.BANK_TRANSFER_APPROVE,
    failIfAlreadyTransitioned: true,
    session,
  });
  await appendConfirmedFinancialEvent({
    transactionId: captured._id,
    operationKey: captured.idempotencyKey || `credit-collection:${String(captured._id)}`,
    type: FINANCIAL_EVENT_TYPES.CAPTURE,
    amount: captured.amount,
    currency: captured.currency,
    occurredAt: now,
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN,
    providerReference: captured.transferReference || captured.paymentReference,
    session,
  });
  const settlement = await settleConfirmedCreditCollection({
    collection: captured,
    parent,
    adminUserId,
    req,
    session,
    now,
  });
  return { collection: captured, ...settlement, alreadyProcessed: false };
});

export const rejectCreditBankTransferCollectionService = async ({
  transactionId,
  reason,
  adminUserId = null,
  req = null,
}) => {
  const normalizedReason = String(reason || "").trim();
  if (!normalizedReason) {
    throw new AppError("PAYMENT_REJECTION_REASON_REQUIRED", 400, "reason");
  }
  return withCreditTransaction(async (session) => {
    const collection = await getCreditBankCollection({ transactionId, session });
    if (collection.status === PAYMENT_TRANSACTION_STATUSES.REJECTED) {
      return { collection, alreadyProcessed: true };
    }
    if (![
      PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
      ...CREDIT_BANK_REVIEWABLE_STATUSES,
    ].includes(collection.status)) {
      throw new AppError("PAYMENT_REJECTION_NOT_ALLOWED", 409, "status");
    }
    const rejected = await updatePaymentTransactionStatusService({
      transactionId: collection._id,
      toStatus: PAYMENT_TRANSACTION_STATUSES.REJECTED,
      source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
      eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_REJECTED,
      message: normalizedReason,
      failureReason: normalizedReason,
      updatedBy: adminUserId,
      extraUpdates: {
        verifiedBy: adminUserId,
        verifiedAt: new Date(),
        rejectionReason: normalizedReason,
      },
      req,
      auditAction: AUDIT_ACTIONS.BANK_TRANSFER_REJECT,
      failIfAlreadyTransitioned: true,
      session,
    });
    await createBookingLog({
      BookingLog,
      booking: rejected.booking,
      action: "credit_collection_rejected",
      messageAr: "تم رفض طلب تحصيل بنكي من المديونية الائتمانية",
      messageEn: "Credit bank-transfer collection request rejected",
      newValue: { collectionTransaction: rejected._id, reason: normalizedReason },
      req,
      session,
    });
    return { collection: rejected, alreadyProcessed: false };
  });
};

const creditCollectionTotals = (collections = [], currency) => {
  let captured = 0;
  let refunded = 0;
  for (const collection of collections) {
    if (normalizeCurrency(collection.currency) !== normalizeCurrency(currency)) {
      throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "currency");
    }
    for (const event of collection.financialEvents || []) {
      if (normalizeCurrency(event.currency || collection.currency) !== normalizeCurrency(currency)) {
        throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "currency");
      }
      if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) captured += Number(event.amount || 0);
      if (event.type === FINANCIAL_EVENT_TYPES.REFUND) refunded += Number(event.amount || 0);
    }
  }
  return {
    captured: roundPrice(captured),
    refunded: roundPrice(refunded),
    netPaid: roundPrice(Math.max(0, captured - refunded)),
  };
};

const setCancellationReservationAmount = async ({ parent, targetAmount, session }) => {
  const currentAmount = roundPrice(parent.credit?.reservation?.amount || 0);
  const target = roundPrice(targetAmount);
  if (target < -CREDIT_AMOUNT_TOLERANCE || target > roundPrice(parent.amount) + CREDIT_AMOUNT_TOLERANCE) {
    throw new AppError("CANCELLATION_SETTLEMENT_INVALID", 409, "credit.reservation");
  }
  const normalizedTarget = Math.max(0, target);
  const delta = roundPrice(normalizedTarget - currentAmount);
  const sectionCode = parent.credit?.reservation?.sectionCode || "";
  if (delta < -CREDIT_AMOUNT_TOLERANCE) {
    await releaseCreditService({
      userId: parent.user,
      amount: Math.abs(delta),
      sectionCode,
      session,
    });
  } else if (delta > CREDIT_AMOUNT_TOLERANCE) {
    // This only restores an amount that was already reserved by this exact
    // approved booking and later returned to the customer. It deliberately
    // does not re-run mutable eligibility/limit policy on an existing debt.
    const normalizedSectionCode = normalizeSectionCode(sectionCode);
    if (normalizedSectionCode) {
      await User.updateOne(
        { _id: parent.user, "creditAccount.sectionUsage.sectionCode": { $ne: normalizedSectionCode } },
        { $addToSet: { "creditAccount.sectionUsage": { sectionCode: normalizedSectionCode, usedAmount: 0 } } },
        { session },
      );
    }
    const increment = { "creditAccount.usedAmount": delta };
    const filter = { _id: parent.user };
    if (normalizedSectionCode) {
      filter["creditAccount.sectionUsage.sectionCode"] = normalizedSectionCode;
      increment["creditAccount.sectionUsage.$.usedAmount"] = delta;
    }
    const user = await User.findOneAndUpdate(filter, { $inc: increment }, { new: true, session })
      .select(ACCOUNT_PROJECTION);
    if (!user) throw new AppError("CREDIT_RESERVATION_CONFLICT", 409, "creditAccount");
  }
  return normalizedTarget;
};

const claimCreditCancellationSettlement = async ({ parent, operationKey, now, session }) => {
  const currentStatus = parent.credit?.cancellationSettlement?.status || "NONE";
  if (currentStatus === "PROCESSING") {
    throw new AppError("CREDIT_CANCELLATION_SETTLEMENT_IN_PROGRESS", 409, "credit.cancellationSettlement");
  }
  const claimed = await PaymentTransaction.findOneAndUpdate(
    {
      _id: parent._id,
      isDeleted: false,
      "credit.cancellationSettlement.status": { $ne: "PROCESSING" },
    },
    {
      $set: {
        "credit.cancellationSettlement.status": "PROCESSING",
        "credit.cancellationSettlement.operationKey": operationKey,
        "credit.cancellationSettlement.claimedAt": now,
      },
    },
    { new: true, session },
  ).select("+financialEvents");
  if (!claimed) throw new AppError("CREDIT_CANCELLATION_SETTLEMENT_IN_PROGRESS", 409, "credit.cancellationSettlement");
  return claimed;
};

const updateCreditCancellationSnapshot = async ({
  bookingId, decision, remainingDebt, refundDue, refundConfirmed, settlementStatus, session,
}) => Booking.findOneAndUpdate(
  {
    _id: bookingId,
    isDeleted: false,
    "cancellationDecision.reviewStatus": "APPROVED",
  },
  {
    $set: {
      "cancellationDecision.isCreditSettlement": true,
      "cancellationDecision.retainedAmount": decision.retainedAmount,
      "cancellationDecision.approvedRetainedAmount": decision.retainedAmount,
      "cancellationDecision.requiredRefundAmount": roundPrice(refundConfirmed + refundDue),
      "cancellationDecision.confirmedRefundAmount": roundPrice(refundConfirmed),
      "cancellationDecision.creditRemainingDebt": roundPrice(remainingDebt),
      "cancellationDecision.creditRefundDue": roundPrice(refundDue),
      "cancellationDecision.creditRefundConfirmed": roundPrice(refundConfirmed),
      "cancellationDecision.settlementStatus": settlementStatus,
      paidAmount: Math.max(0, roundPrice(decision.grossPaid - refundConfirmed)),
      remainingAmount: roundPrice(remainingDebt),
      paymentStatus: remainingDebt > CREDIT_AMOUNT_TOLERANCE
        ? "pending"
        : (decision.grossPaid - refundConfirmed > CREDIT_AMOUNT_TOLERANCE ? "paid" : "refunded"),
    },
    $inc: { __v: 1 },
  },
  { new: true, session, runValidators: true },
);

/*
This is the only path that reduces an approved CREDIT booking to its
historical cancellation debt. It is intentionally internal-only: a refund is
recorded later, after a real cash return or outgoing bank transfer is proven.
*/
export const settleCreditCancellationService = async ({
  bookingId,
  cancellationDecision,
  adminUserId = null,
  req = null,
  now = new Date(),
}) => {
  validateObjectId(bookingId, "bookingId");
  return withCreditTransaction(async (session) => {
    const parent = await PaymentTransaction.findOne({
      booking: bookingId,
      isDeleted: false,
      methodCode: PAYMENT_METHOD_CODES.CREDIT,
      status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.APPROVED,
    }).select("+financialEvents").session(session);
    if (!parent) throw new AppError("CREDIT_COLLECTION_NOT_ALLOWED", 409, "paymentTransaction");

    const operationKey = `credit-cancellation:${String(bookingId)}:settle`;
    const state = parent.credit?.cancellationSettlement?.status || "NONE";
    if (["SETTLED", "REFUND_PENDING"].includes(state)) {
      const booking = await Booking.findById(bookingId).session(session);
      return { booking, parent, idempotent: true, refundPending: state === "REFUND_PENDING" };
    }
    const claimed = await claimCreditCancellationSettlement({ parent, operationKey, now, session });
    const collections = await PaymentTransaction.find({
      creditCollectionOf: claimed._id,
      isDeleted: false,
    }).select("currency +financialEvents").session(session);
    const totals = creditCollectionTotals(collections, claimed.currency);
    const retainedAmount = roundPrice(
      cancellationDecision.approvedRetainedAmount ?? cancellationDecision.retainedAmount,
    );
    if (retainedAmount < 0 || retainedAmount > roundPrice(claimed.amount) + CREDIT_AMOUNT_TOLERANCE) {
      throw new AppError("CANCELLATION_OVERRIDE_INVALID", 400, "approvedRetainedAmount");
    }
    const remainingDebt = roundPrice(Math.max(0, retainedAmount - totals.netPaid));
    const refundDue = roundPrice(Math.max(0, totals.netPaid - retainedAmount));
    await setCancellationReservationAmount({ parent: claimed, targetAmount: remainingDebt, session });
    const settlementStatus = refundDue > CREDIT_AMOUNT_TOLERANCE ? "REFUND_PENDING" : "SETTLED";
    const updatedParent = await PaymentTransaction.findOneAndUpdate(
      { _id: claimed._id, "credit.cancellationSettlement.status": "PROCESSING" },
      {
        $set: {
          "credit.reservation.amount": remainingDebt,
          "credit.reservation.status": remainingDebt > CREDIT_AMOUNT_TOLERANCE ? RESERVATION.RESERVED : RESERVATION.RELEASED,
          "credit.reservation.releasedAt": remainingDebt > CREDIT_AMOUNT_TOLERANCE ? null : now,
          "credit.cancellationSettlement.status": settlementStatus,
          "credit.cancellationSettlement.retainedAmount": retainedAmount,
          "credit.cancellationSettlement.refundDue": refundDue,
          "credit.cancellationSettlement.refundConfirmed": totals.refunded,
          "credit.cancellationSettlement.remainingDebt": remainingDebt,
          "credit.cancellationSettlement.settledAt": now,
        },
      },
      { new: true, session, runValidators: true },
    ).select("+financialEvents");
    if (!updatedParent) throw new AppError("CREDIT_CANCELLATION_SETTLEMENT_IN_PROGRESS", 409, "credit.cancellationSettlement");
    const booking = await updateCreditCancellationSnapshot({
      bookingId,
      decision: { ...cancellationDecision, retainedAmount, grossPaid: totals.captured },
      remainingDebt,
      refundDue,
      refundConfirmed: totals.refunded,
      settlementStatus: refundDue > CREDIT_AMOUNT_TOLERANCE ? "CREDIT_REFUND_PENDING" : "SETTLED",
      session,
    });
    if (!booking) throw new AppError("BOOKING_CONCURRENT_CHANGE", 409, "cancellationDecision");
    await createAuditLog({
      req,
      action: AUDIT_ACTIONS.CREDIT_CANCELLATION_SETTLED,
      entity: AUDIT_ENTITIES.BOOKING,
      entityId: booking._id,
      metadata: { operationKey, retainedAmount, remainingDebt, refundDue, currency: claimed.currency },
      session,
    });
    return { booking, parent: updatedParent, idempotent: false, refundPending: refundDue > CREDIT_AMOUNT_TOLERANCE };
  });
};

export const confirmCreditCancellationRefundService = async ({
  collectionTransactionId,
  refundMethod,
  refundReference = "",
  idempotencyKey,
  adminUserId = null,
  req = null,
  now = new Date(),
}) => {
  validateObjectId(collectionTransactionId, "transactionId");
  const method = String(refundMethod || "").trim().toUpperCase();
  const keyPart = String(idempotencyKey || "").trim();
  if (![PAYMENT_METHOD_CODES.CASH, PAYMENT_METHOD_CODES.BANK_TRANSFER, PAYMENT_METHOD_CODES.ADVANCE_BALANCE].includes(method)) {
    throw new AppError("CREDIT_COLLECTION_METHOD_NOT_SUPPORTED", 400, "refundMethod");
  }
  if (!keyPart) throw new AppError("PAYMENT_IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");
  if (method === PAYMENT_METHOD_CODES.BANK_TRANSFER && !String(refundReference || "").trim()) {
    throw new AppError("CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED", 400, "refundReference");
  }
  return withCreditTransaction(async (session) => {
    const collection = await getCreditBankCollection({ transactionId: collectionTransactionId, session })
      .catch(async (error) => {
        if (error.code !== "PAYMENT_NOT_BANK_TRANSFER") throw error;
        const cash = await PaymentTransaction.findOne({ _id: collectionTransactionId, isDeleted: false })
          .select("+financialEvents").session(session);
        if (!cash?.creditCollectionOf) throw error;
        return cash;
      });
    if (!collection.creditCollectionOf || collection.status !== PAYMENT_TRANSACTION_STATUSES.CAPTURED) {
      throw new AppError("PAYMENT_REFUND_NOT_PAID", 409, "status");
    }
    const parent = await PaymentTransaction.findOne({
      _id: collection.creditCollectionOf,
      isDeleted: false,
      methodCode: PAYMENT_METHOD_CODES.CREDIT,
    }).select("+financialEvents").session(session);
    if (!parent) throw new AppError("CREDIT_COLLECTION_NOT_ALLOWED", 409, "creditCollectionOf");
    const booking = await Booking.findOne({
      _id: parent.booking,
      isDeleted: false,
      "cancellationDecision.isCreditSettlement": true,
      "cancellationDecision.reviewStatus": "APPROVED",
    }).session(session);
    if (!booking) throw new AppError("CANCELLATION_REVIEW_REQUIRED", 409, "cancellationDecision");
    const operationKey = `credit-cancellation:${String(booking._id)}:refund:${String(collection._id)}:${keyPart}`;
    const existingRefund = (collection.financialEvents || []).find((event) =>
      event.type === FINANCIAL_EVENT_TYPES.REFUND && event.operationKey === operationKey,
    );
    if (existingRefund) {
      return {
        amount: roundPrice(existingRefund.amount),
        remainingDebt: Number(booking.cancellationDecision.creditRemainingDebt || 0),
        refundDue: Number(booking.cancellationDecision.creditRefundDue || 0),
        bookingId: booking._id,
        collectionTransactionId: collection._id,
        idempotent: true,
      };
    }
    if (booking.cancellationDecision.settlementStatus !== "CREDIT_REFUND_PENDING") {
      throw new AppError("CANCELLATION_REVIEW_REQUIRED", 409, "cancellationDecision");
    }
    const claimed = await claimCreditCancellationSettlement({ parent, operationKey, now, session });
    const allCollections = await PaymentTransaction.find({ creditCollectionOf: parent._id, isDeleted: false })
      .select("currency +financialEvents").session(session);
    const before = creditCollectionTotals(allCollections, parent.currency);
    const retainedAmount = roundPrice(booking.cancellationDecision.approvedRetainedAmount
      ?? booking.cancellationDecision.retainedAmount);
    const maximumRefund = roundPrice(Math.max(0, before.netPaid - retainedAmount));
    const collectionNet = creditCollectionTotals([collection], parent.currency).netPaid;
    const amount = roundPrice(Math.min(collectionNet, maximumRefund));
    if (amount <= CREDIT_AMOUNT_TOLERANCE) {
      await PaymentTransaction.updateOne({ _id: claimed._id }, { $set: {
        "credit.cancellationSettlement.status": "REFUND_PENDING",
      } }, { session });
      throw new AppError("PAYMENT_REFUND_EXCEEDS_CAPTURED", 409, "amount");
    }
    await appendConfirmedFinancialEvent({
      transactionId: collection._id,
      operationKey,
      type: FINANCIAL_EVENT_TYPES.REFUND,
      amount,
      currency: parent.currency,
      occurredAt: now,
      evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN,
      providerReference: String(refundReference || "").trim(),
      session,
    });
    if (method === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
      await postAdvanceBalanceMovementInSession({
        userId: parent.user,
        currency: parent.currency,
        amount,
        direction: ADVANCE_BALANCE_DIRECTIONS.CREDIT,
        entryType: ADVANCE_BALANCE_ENTRY_TYPES.CANCELLATION_REFUND,
        operationKey: `${operationKey}:advance-balance`,
        sourceType: "CREDIT_CANCELLATION_REFUND",
        sourceId: collection._id,
        paymentTransaction: collection._id,
        booking: booking._id,
        creditTransaction: parent._id,
        createdBy: adminUserId,
        session,
      });
    }
    const refreshedCollections = await PaymentTransaction.find({ creditCollectionOf: parent._id, isDeleted: false })
      .select("currency +financialEvents").session(session);
    const totals = creditCollectionTotals(refreshedCollections, parent.currency);
    const remainingDebt = roundPrice(Math.max(0, retainedAmount - totals.netPaid));
    const refundDue = roundPrice(Math.max(0, totals.netPaid - retainedAmount));
    await setCancellationReservationAmount({ parent: claimed, targetAmount: remainingDebt, session });
    const nextStatus = refundDue > CREDIT_AMOUNT_TOLERANCE ? "REFUND_PENDING" : "SETTLED";
    await PaymentTransaction.updateOne({ _id: claimed._id }, { $set: {
      "credit.reservation.amount": remainingDebt,
      "credit.reservation.status": remainingDebt > CREDIT_AMOUNT_TOLERANCE ? RESERVATION.RESERVED : RESERVATION.RELEASED,
      "credit.reservation.releasedAt": remainingDebt > CREDIT_AMOUNT_TOLERANCE ? null : now,
      "credit.cancellationSettlement.status": nextStatus,
      "credit.cancellationSettlement.refundDue": refundDue,
      "credit.cancellationSettlement.refundConfirmed": totals.refunded,
      "credit.cancellationSettlement.remainingDebt": remainingDebt,
      "credit.cancellationSettlement.settledAt": now,
    } }, { session });
    await updateCreditCancellationSnapshot({
      bookingId: booking._id,
      decision: { ...booking.cancellationDecision.toObject(), retainedAmount, grossPaid: totals.captured },
      remainingDebt, refundDue, refundConfirmed: totals.refunded,
      settlementStatus: refundDue > CREDIT_AMOUNT_TOLERANCE ? "CREDIT_REFUND_PENDING" : "SETTLED",
      session,
    });
    await createAuditLog({
      req,
      action: AUDIT_ACTIONS.CREDIT_CANCELLATION_REFUND_CONFIRMED,
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: collection._id,
      metadata: { operationKey, amount, refundMethod: method },
      session,
    });
    return { amount, remainingDebt, refundDue, bookingId: booking._id, collectionTransactionId: collection._id };
  });
};

// قراءة فقط: يقارن العداد على User بمجموع الحجوزات المثبتة على المعاملات.
export const reconcileCreditUsageService = async ({ userId }) => {
  validateObjectId(userId, "userId");
  const user = await User.findById(userId).select(ACCOUNT_PROJECTION);
  if (!user) throw new AppError("USER_NOT_FOUND", 404, "user");

  const [row] = await PaymentTransaction.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(String(userId)),
        methodCode: PAYMENT_METHOD_CODES.CREDIT,
        isDeleted: false,
        "credit.reservation.status": RESERVATION.RESERVED,
      },
    },
    { $group: { _id: null, total: { $sum: "$credit.reservation.amount" } } },
  ]);

  const recordedUsedAmount = buildCreditBalance(user).usedAmount;
  const reservedByTransactions = roundPrice(row?.total || 0);
  const drift = roundPrice(recordedUsedAmount - reservedByTransactions);
  return {
    recordedUsedAmount,
    reservedByTransactions,
    drift,
    inSync: Math.abs(drift) < CREDIT_AMOUNT_TOLERANCE,
  };
};

export const updateCreditAccountService = async ({
  targetUserId,
  data,
  actor,
  req = null,
}) => {
  validateObjectId(targetUserId, "userId");
  if (actor?.role !== USER_ROLES.SUPER_ADMIN) {
    throw new AppError("CREDIT_ACCOUNT_UPDATE_FORBIDDEN", 403, "creditAccount");
  }
  const target = await User.findById(targetUserId).select(ACCOUNT_PROJECTION);
  if (!target) throw new AppError("USER_NOT_FOUND", 404, "user");
  assertCanManageUser({ actor, targetUser: target });

  const before = buildCreditBalance(target);
  const changes = {};
  for (const field of EDITABLE_ACCOUNT_FIELDS) {
    if (data[field] === undefined) continue;
    changes[field] =
      field === "creditLimit"
        ? roundPrice(data[field])
        : field === "limitMode"
          ? normalizeCreditLimitMode(data[field])
        : field === "currency"
          ? normalizeCurrency(data[field])
          : data[field];
  }

  // حساب جديد: تُثبت كل الحقول الافتراضية كي لا يبقى الحساب بنصف إعدادات.
  const initialFields = target.creditAccount
    ? {}
    : {
        enabled: false,
        limitMode: CREDIT_LIMIT_MODES.LIMITED,
        creditLimit: 0,
        currency: DEFAULT_CURRENCY,
        defaultTermsDays: CREDIT_DEFAULT_TERMS_DAYS,
        usedAmount: 0,
      };
  const fields = { ...initialFields, ...changes };
  const $set = Object.fromEntries(
    Object.entries({
      ...fields,
      updatedBy: actor?._id || null,
      updatedAt: new Date(),
    }).map(([key, value]) => [`creditAccount.${key}`, value]),
  );

  const filter = { _id: targetUserId };
  const changesCurrency =
    changes.currency && changes.currency !== before.currency;
  if (changesCurrency)
    filter["creditAccount.usedAmount"] = { $not: { $gt: 0 } };

  const updated = await User.findOneAndUpdate(
    filter,
    { $set },
    {
      new: true,
      runValidators: true,
    },
  ).select(ACCOUNT_PROJECTION);

  if (!updated) {
    if (changesCurrency) {
      throw new AppError("CREDIT_CURRENCY_CHANGE_BLOCKED", 409, "currency");
    }
    throw new AppError("USER_NOT_FOUND", 404, "user");
  }

  const after = buildCreditBalance(updated);
  await createAuditLog({
    req,
    action: changes.limitMode !== undefined
      ? AUDIT_ACTIONS.CREDIT_LIMIT_MODE_UPDATED
      : AUDIT_ACTIONS.CREDIT_ACCOUNT_UPDATED,
    entity: AUDIT_ENTITIES.USER,
    entityId: updated._id,
    before,
    after,
    metadata: { targetUserId: updated._id },
  });
  return after;
};

export const updateCommercialProfileService = async ({
  targetUserId,
  data,
  actor,
  req = null,
}) => {
  validateObjectId(targetUserId, "userId");
  if (actor?.role !== USER_ROLES.SUPER_ADMIN) {
    throw new AppError("COMMERCIAL_PROFILE_UPDATE_FORBIDDEN", 403, "commercialProfile");
  }
  const target = await User.findById(targetUserId).select(ACCOUNT_PROJECTION);
  if (!target) throw new AppError("USER_NOT_FOUND", 404, "user");
  assertCanManageUser({ actor, targetUser: target });

  const accountType = String(data?.accountType || "").trim().toUpperCase();
  if (!Object.values(COMMERCIAL_ACCOUNT_TYPES).includes(accountType)) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 400, "commercialProfile.accountType");
  }
  const before = getCommercialProfile(target);
  const agentApprovalStatus = accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT
    ? String(data?.agentApprovalStatus || AGENT_APPROVAL_STATUSES.PENDING).trim().toUpperCase()
    : AGENT_APPROVAL_STATUSES.NOT_APPLICABLE;
  if (
    accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT &&
    !Object.values(AGENT_APPROVAL_STATUSES).includes(agentApprovalStatus)
  ) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 400, "commercialProfile.agentApprovalStatus");
  }

  target.commercialProfile = { accountType, agentApprovalStatus };
  await target.save();
  const after = getCommercialProfile(target);
  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.COMMERCIAL_PROFILE_UPDATED,
    entity: AUDIT_ENTITIES.USER,
    entityId: target._id,
    before,
    after,
    metadata: { targetUserId: target._id },
  });
  return after;
};

export const updateCreditSectionGrantService = async ({
  targetUserId,
  sectionCode,
  data,
  actor,
  req = null,
}) => {
  validateObjectId(targetUserId, "userId");
  if (actor?.role !== USER_ROLES.SUPER_ADMIN) {
    throw new AppError("CREDIT_SECTION_GRANT_UPDATE_FORBIDDEN", 403, "creditSectionGrants");
  }
  const normalizedSectionCode = normalizeSectionCode(sectionCode);
  if (!PAYMENT_SECTION_CODE_VALUES.includes(normalizedSectionCode)) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 400, "sectionCode");
  }
  const target = await User.findById(targetUserId).select(ACCOUNT_PROJECTION);
  if (!target) throw new AppError("USER_NOT_FOUND", 404, "user");
  assertCanManageUser({ actor, targetUser: target });

  const mode = String(data?.mode || "").trim().toUpperCase();
  if (!Object.values(CREDIT_SECTION_GRANT_MODES).includes(mode)) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 400, "mode");
  }
  const grants = Array.isArray(target.creditSectionGrants)
    ? target.creditSectionGrants.map((item) => (typeof item.toObject === "function" ? item.toObject() : item))
    : [];
  const index = grants.findIndex((grant) => normalizeSectionCode(grant.sectionCode) === normalizedSectionCode);
  const before = index >= 0 ? grants[index] : null;
  const next = {
    sectionCode: normalizedSectionCode,
    mode,
    limitMode: mode === CREDIT_SECTION_GRANT_MODES.CUSTOM
      ? normalizeCreditLimitMode(data.limitMode)
      : CREDIT_LIMIT_MODES.LIMITED,
    creditLimit: mode === CREDIT_SECTION_GRANT_MODES.CUSTOM
      ? (normalizeCreditLimitMode(data.limitMode) === CREDIT_LIMIT_MODES.UNLIMITED
        ? 0
        : roundPrice(Number(data.creditLimit)))
      : null,
    termsDays: mode === CREDIT_SECTION_GRANT_MODES.CUSTOM ? Number(data.termsDays) : null,
    currency: mode === CREDIT_SECTION_GRANT_MODES.CUSTOM ? normalizeCurrency(data.currency) : null,
    updatedBy: actor._id,
    updatedAt: new Date(),
  };
  if (
    mode === CREDIT_SECTION_GRANT_MODES.CUSTOM &&
    ((next.limitMode !== CREDIT_LIMIT_MODES.UNLIMITED &&
      (!Number.isFinite(next.creditLimit) || next.creditLimit < 0)) ||
      !Number.isInteger(next.termsDays) || !next.currency)
  ) {
    throw new AppError("CREDIT_NOT_ELIGIBLE", 400, "creditSectionGrants");
  }
  if (index >= 0) grants[index] = next;
  else grants.push(next);
  target.creditSectionGrants = grants;
  await target.save();
  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.CREDIT_SECTION_GRANT_UPDATED,
    entity: AUDIT_ENTITIES.USER,
    entityId: target._id,
    before,
    after: next,
    metadata: { targetUserId: target._id, sectionCode: normalizedSectionCode },
  });
  return next;
};

/*
انتهاء مهلة الموافقة (24 ساعة) مستقل تمامًا عن انتهاء InventoryHold:
الـ hold يُحرَّر عند انتهائه دون إنهاء الطلب، والطلب لا يُنهى إلا هنا.
claim الانتهاء شرطي على approvalStatus وعلى غياب أي حجز رصيد جارٍ، فلا
يستطيع الانتهاء والاعتماد المتزامن النجاح معًا.
*/
export const expireCreditRequestsService = async ({
  now = new Date(),
  limit = 100,
  req = null,
  dependencies = {},
} = {}) => {
  const updateTransactionStatus =
    dependencies.updateTransactionStatus ||
    updatePaymentTransactionStatusService;
  const findHoldByPayment =
    dependencies.findHoldByPayment ||
    findInventoryHoldByPaymentTransactionService;
  const releaseHold = dependencies.releaseHold || releaseInventoryHoldService;
  const releaseCouponClaim =
    dependencies.releaseCouponClaim || releaseDraftCouponClaim;

  const candidates = await PaymentTransaction.find({
    isDeleted: false,
    methodCode: PAYMENT_METHOD_CODES.CREDIT,
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    $or: [
      {
        "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.PENDING,
        "credit.approvalExpiresAt": { $lte: now },
      },
      // claim سابق نجح لكن إكمال الانتهاء انقطع؛ يُعاد بأمان.
      { "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.EXPIRED },
    ],
  })
    .select("_id credit")
    .sort({ "credit.approvalExpiresAt": 1 })
    .limit(Math.max(1, Math.min(Number(limit) || 100, 500)));

  const results = [];
  for (const candidate of candidates) {
    try {
      if (
        candidate.credit.approvalStatus === CREDIT_APPROVAL_STATUSES.PENDING
      ) {
        const claimed = await PaymentTransaction.findOneAndUpdate(
          {
            _id: candidate._id,
            status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
            "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.PENDING,
            "credit.approvalExpiresAt": { $lte: now },
            "credit.reservation.status": {
              $in: [RESERVATION.NONE, RESERVATION.RELEASED],
            },
          },
          {
            $set: {
              "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.EXPIRED,
              "credit.decidedAt": now,
            },
          },
          { new: true },
        );
        if (!claimed) {
          results.push({ transactionId: candidate._id, status: "skipped" });
          continue;
        }
      }

      const hold = await findHoldByPayment({
        paymentTransaction: candidate._id,
      });
      if (hold?._id && hold.isActive) {
        await releaseHold({
          holdId: hold._id,
          reason: "credit_request_expired",
          req,
        });
      }

      await updateTransactionStatus({
        transactionId: candidate._id,
        toStatus: PAYMENT_TRANSACTION_STATUSES.EXPIRED,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.CREDIT_REQUEST_EXPIRED,
        message: "Credit request approval window expired",
        req,
      });
      await releaseCouponClaim({ paymentTransactionId: candidate._id, now });
      results.push({ transactionId: candidate._id, status: "expired" });
    } catch (error) {
      results.push({
        transactionId: candidate._id,
        status: "failed",
        error: error?.message || "Credit request expiry failed",
      });
    }
  }

  return {
    processed: results.length,
    expired: results.filter(({ status }) => status === "expired").length,
    skipped: results.filter(({ status }) => status === "skipped").length,
    failed: results.filter(({ status }) => status === "failed").length,
    results,
  };
};

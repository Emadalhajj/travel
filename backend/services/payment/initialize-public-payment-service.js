/*
=============================================================================
Initialize Public Payment Service
=============================================================================

نقطة الدخول الموحدة لبدء الدفع من صفحة العميل.

المسؤوليات:
-----------------------------------------------------------------------------
1. التحقق من المسودة وإعداد الدفع.
2. حساب المبلغ من الخادم.
3. تحديد مسار التنفيذ:
   - PROVIDER
   - BANK_ACCOUNT
   - MANUAL
4. إنشاء PaymentTransaction عبر الطبقة المركزية فقط.
=============================================================================
*/

import mongoose from "mongoose";
import { visaCartTestEnabled } from "../../config/visa-cart-test-gate.js";
import { getFxCheckoutConfiguration } from "../../config/environment.js";

import AppError from "../../utils/AppError.js";

import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { buildInventoryRequirementsFromDraft } from "../draft-bookings/draft-inventory-builder.js";
import { getPaymentProviderByIdService, hasHyperPayFxMerchantApproval } from "./payment-provider-service.js";
import { verifyProviderPayment } from "./providers/payment-provider-factory.js";

import {
  createPaymentReference,
  createProviderCheckoutService,
  assertProviderCurrencySupported,
} from "./payment-checkout-service.js";
import {
  createPaymentTransactionService,
  findBlockingPublicPaymentForDraftService,
  findPaymentTransactionService,
  initializeExternalFulfillmentService,
  markPaymentTransactionFailedService,
} from "./paymentTransaction-service.js";
import { buildBookingPricingFromDraft } from "../draft-bookings/draft-booking-service.js";
import {
  buildAuthoritativeDraftQuote,
  pricingQuoteChanged,
  quoteFingerprint,
} from "../pricing/draft-pricing-service.js";
import {
  claimDraftCoupon,
  releaseDraftCouponClaim,
  resolveCouponForDraft,
} from "../pricing/coupon-service.js";
import { revalidateDraftExternalFlight } from "../trips/external-flight-revalidation-service.js";
import { buildExternalFlightPassengers } from "../trips/providers/external-flight-passenger-mapper.js";
import { assertDraftAccommodationAvailable } from "../availability/accommodation-availability-service.js";
import { ensureDraftInventoryHoldService } from "../draft-bookings/draft-inventory-hold-service.js";
import { releaseInventoryHoldService } from "../booking/inventory-hold-service.js";
import {
  buildBankAccountSnapshot,
  isPublicBankAccountOperational,
} from "./payment-operational-policy.js";
import { assertCreditEligibleService } from "./credit-account-service.js";
import { payDraftWithAdvanceBalanceService } from "./advance-balance-service.js";
import { buildCreditRequest } from "./credit-request-policy.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_CONFIGURATION_TYPES } from "../../constants/payments/payment-configuration-types.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { PAYMENT_TRANSACTION_EVENT_SOURCES } from "../../constants/payments/payment-transaction-events.js";
import { PAYMENT_SECTION_CODES } from "../../constants/payments/payment-section-codes.js";
import { resolveDraftPaymentSectionCode } from "./payment-section-resolver.js";
export { resolveDraftPaymentSectionCode } from "./payment-section-resolver.js";
import { assertPaymentMethodAllowedForSection } from "./payment-section-policy.js";
import {
  applyDraftPolicySnapshots,
  assertCurrentTermsAcceptance,
} from "../policies/cancellation-policy-service.js";
import { V1_SELLING_CURRENCIES } from "../../constants/currencies.js";
import { summarizeCurrencyPayments } from "./payment-financial-event-service.js";

export const assertV1SellingCurrency = (currency) => {
  const normalized = String(currency || "")
    .trim()
    .toUpperCase();
  if (!V1_SELLING_CURRENCIES.includes(normalized)) {
    throw new AppError(
      "SELLING_CURRENCY_NOT_AVAILABLE",
      409,
      "pricing.currency",
      { currency: normalized },
    );
  }
  return normalized;
};

// Internal contract only: it does not open the public multi-currency gate or
// contact a provider. The draft write fences concurrent cart modifications.
export const createDraftPaymentGroupService = async ({ draftId, userId, expectedVersion, idempotencyKey, configurations = [] }) => {
  const key = String(idempotencyKey || "").trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(key) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "expectedVersion");
  }
  const groupKey = `${String(draftId)}:${key}`;
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: "draft", isDeleted: { $ne: true }, finalBooking: null }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
      const fingerprint = quoteFingerprint(draft.pricing);
      const group = draft.paymentGroup;
      if (group) {
        if (group.key !== groupKey || group.expectedVersion !== expectedVersion || group.draftVersion !== draft.__v || group.pricingFingerprint !== fingerprint) {
          throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
        }
        const latestQuote = await buildAuthoritativeDraftQuote({ draft, session, allowMixedCurrencies: true });
        if (quoteFingerprint(latestQuote) !== group.pricingFingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
        if (!draft.priceChangeConsent?.acceptedAt || String(draft.priceChangeConsent.acceptedBy || "") !== String(userId) || draft.priceChangeConsent.pricingFingerprint !== fingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
        const transactions = await PaymentTransaction.find({ draftBooking: draft._id, user: userId, paymentGroupKey: groupKey, isDeleted: false }).sort({ createdAt: 1, _id: 1 }).select("+financialEvents").session(session);
        if (group.currencyTotals.some(({ currency }) => !transactions.some((transaction) => transaction.currency === currency))) throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "paymentTransaction");
        if (configurations.length !== group.currencyTotals.length || transactions.some((transaction) => !configurations.some((item) => String(item.currency || "").toUpperCase() === transaction.currency && String(item.configurationId || "") === String(transaction.paymentConfigurationId) && String(item.paymentMethodCode || "").toUpperCase() === transaction.methodCode))) {
          throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "configurations");
        }
        result = { paymentGroup: group.toObject(), transactions, reused: true };
        return;
      }
      if (draft.__v !== expectedVersion) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      const consent = draft.priceChangeConsent;
      if (!consent?.acceptedAt || String(consent.acceptedBy || "") !== String(userId) || consent.pricingFingerprint !== fingerprint) {
        throw new AppError("PRICE_CHANGED", 409, "pricing");
      }
      const quote = await buildAuthoritativeDraftQuote({ draft, session, allowMixedCurrencies: true });
      if (quoteFingerprint(quote) !== fingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
      const totals = quote.currencyTotals || [];
      if (totals.length < 2 || configurations.length !== totals.length) throw new AppError("PAYMENT_TRANSACTION_INVALID", 400, "configurations");
      const selection = new Map(configurations.map((item) => [String(item.currency || "").toUpperCase(), item]));
      if (selection.size !== totals.length) throw new AppError("PAYMENT_CURRENCY_MISMATCH", 400, "configurations");
      const snapshot = { key: groupKey, expectedVersion, draftVersion: expectedVersion + 1, pricingFingerprint: fingerprint, currencyTotals: totals };
      const fenced = await DraftBooking.updateOne({ _id: draft._id, user: userId, status: "draft", __v: expectedVersion, paymentGroup: null }, { $set: { paymentGroup: snapshot }, $inc: { __v: 1 } }, { session });
      if (fenced.modifiedCount !== 1) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      const transactions = [];
      for (const total of totals) {
        const chosen = selection.get(total.currency);
        if (!chosen || !(Number(total.total) > 0)) throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "currencyTotals");
        const configuration = await PaymentConfiguration.findOne({ _id: chosen.configurationId, paymentMethodCode: String(chosen.paymentMethodCode || "").toUpperCase(), isActive: true, isDeleted: { $ne: true }, supportedCurrencies: total.currency }).session(session);
        if (!configuration) throw new AppError("PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING", 400, "configurationId");
        let provider = null;
        if (configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.PROVIDER) {
          provider = await PaymentProvider.findOne({ _id: configuration.providerId, isActive: true, isDeleted: { $ne: true }, supportedCurrencies: total.currency, supportedPaymentMethods: configuration.paymentMethodCode }).session(session);
          if (!provider) throw new AppError("PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED", 400, "currency", { currency: total.currency });
        }
        transactions.push(await createPaymentTransactionService({ draftBooking: draft._id, user: userId, paymentConfigurationId: configuration._id, paymentMethodCode: configuration.paymentMethodCode, paymentGroupKey: groupKey, providerId: provider?._id || null, providerCode: provider?.code || "", providerEnvironment: provider?.environment || "", amount: total.total, currency: total.currency, paymentReference: `${createPaymentReference(draft._id)}-${total.currency}`, idempotencyKey: `group:${groupKey}:${total.currency}`, session }));
      }
      result = { paymentGroup: snapshot, transactions, reused: false };
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const PROVIDER_PAYMENT_RESUMABLE_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.INITIATED,
  PAYMENT_TRANSACTION_STATUSES.PENDING,
  PAYMENT_TRANSACTION_STATUSES.PROCESSING,
]);

export const shouldResumeProviderPayment = ({
  existingPayment,
  configuration,
}) => {
  const existingProviderCode = String(
    existingPayment?.providerCode || "",
  ).toUpperCase();
  const existingMethodCode = String(
    existingPayment?.methodCode || "",
  ).toUpperCase();
  const requestedMethodCode = String(
    configuration?.paymentMethodCode || "",
  ).toUpperCase();

  return Boolean(
    existingPayment &&
    configuration?.configurationType === PAYMENT_CONFIGURATION_TYPES.PROVIDER &&
    ["STRIPE", "HYPERPAY"].includes(existingProviderCode) &&
    existingMethodCode &&
    existingMethodCode === requestedMethodCode &&
    PROVIDER_PAYMENT_RESUMABLE_STATUSES.has(existingPayment.status) &&
    String(existingPayment.paymentConfigurationId || "") ===
      String(configuration._id || ""),
  );
};

export const assertPaymentMethodOperational = async (
  paymentMethodCode,
  paymentMethodModel = PaymentMethod,
) => {
  const operationalMethod = await paymentMethodModel.exists({
    code: paymentMethodCode,
    isActive: true,
    isDeleted: { $ne: true },
  });
  if (!operationalMethod) {
    throw new AppError(
      "PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING",
      404,
      "paymentMethodCode",
    );
  }
};

const validateObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const getDraftBooking = async ({ draftId, userId }) => {
  validateObjectId(draftId, "draftId");
  validateObjectId(userId, "userId");

  const draft = await DraftBooking.findOne({
    _id: draftId,
    user: userId,
    status: "draft",
    isDeleted: { $ne: true },
  });

  if (!draft) {
    throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  }

  return draft;
};

const getActivePaymentConfiguration = async ({
  configurationId,
  sectionCode,
  paymentMethodCode,
  currency,
}) => {
  validateObjectId(configurationId, "configurationId");

  const now = new Date();

  const configuration = await PaymentConfiguration.findOne({
    _id: configurationId,
    sectionCode,
    paymentMethodCode,
    isActive: true,
    isDeleted: { $ne: true },
    $and: [
      {
        $or: [
          { supportedCurrencies: currency },
          { supportedCurrencies: { $size: 0 } },
          { supportedCurrencies: { $exists: false } },
        ],
      },
      {
        $or: [
          { availableFrom: null },
          { availableFrom: { $exists: false } },
          { availableFrom: { $lte: now } },
        ],
      },
      {
        $or: [
          { availableUntil: null },
          { availableUntil: { $exists: false } },
          { availableUntil: { $gte: now } },
        ],
      },
    ],
  })
    .populate({
      path: "providerId",
      select:
        "code nameAr nameEn environment supportedPaymentMethods supportedCurrencies isActive isDeleted",
    })
    .populate({
      path: "bankAccountIds",
      select:
        "bankNameAr bankNameEn accountNameAr accountNameEn beneficiaryName iban accountNumber swiftCode currency isActive isPublic isDeleted",
    });

  if (!configuration) {
    throw new AppError(
      "PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING",
      404,
      "configurationId",
    );
  }

  await assertPaymentMethodOperational(configuration.paymentMethodCode);

  return configuration;
};

const retryVerifiedGroupedPayment = async ({ previous, draftId, userId, group, configuration }) => {
  if (!["failed", "cancelled"].includes(previous.status) || !previous.checkoutId || !previous.paymentProvider) {
    throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
  }
  const provider = await getPaymentProviderByIdService({ providerId: previous.paymentProvider, exposeCredentials: true });
  const verified = await verifyProviderPayment({ providerCode: previous.providerCode, checkoutId: previous.checkoutId,
    providerConfig: { environment: provider.environment, baseUrl: provider.baseUrl, credentials: provider.credentials || {} } });
  if (verified.verificationStatus !== "FINAL_FAILED" || !verified.merchantTransactionId || verified.merchantTransactionId !== previous.paymentReference ||
      String(verified.currency || "").toUpperCase() !== previous.currency || !Number.isFinite(Number(verified.amount)) || Number(verified.amount) !== Number(previous.amount)) {
    throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
  }
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: "draft", __v: group.draftVersion, "paymentGroup.key": group.key, "paymentGroup.pricingFingerprint": group.pricingFingerprint }).session(session);
      if (!draft || quoteFingerprint(draft.pricing) !== group.pricingFingerprint || !draft.priceChangeConsent?.acceptedAt || String(draft.priceChangeConsent.acceptedBy || "") !== String(userId) || draft.priceChangeConsent.pricingFingerprint !== group.pricingFingerprint) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      const quote = await buildAuthoritativeDraftQuote({ draft, session, allowMixedCurrencies: true });
      if (quoteFingerprint(quote) !== group.pricingFingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
      const requirements = buildInventoryRequirementsFromDraft({ draft });
      if (requirements.programReservation || requirements.inventoryReservations.length) {
        const hold = await InventoryHold.findOne({ draftBooking: draft._id, paymentGroupKey: group.key, isActive: true, status: "held", expiresAt: { $gt: new Date() } }).session(session);
        if (!hold) throw new AppError("PAYMENT_HOLD_MISMATCH", 409, "inventoryHold");
      }
      const attempts = await PaymentTransaction.find({ draftBooking: draft._id, user: userId, paymentGroupKey: group.key, currency: previous.currency, isDeleted: false }).sort({ createdAt: 1, _id: 1 }).select("+financialEvents").session(session);
      const prior = attempts.find((item) => String(item._id) === String(previous._id));
      if (!prior || !["failed", "cancelled"].includes(prior.status)) throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
      if (attempts.some((item) => (item.financialEvents || []).some((event) => event.type === "CAPTURE"))) throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
      const existing = attempts.find((item) => String(item.metadata?.retryOf || "") === String(previous._id));
      if (existing) { result = existing; return; }
      if (String(attempts.at(-1)?._id || "") !== String(previous._id)) throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
      const fenced = await DraftBooking.updateOne({ _id: draft._id, __v: group.draftVersion, "paymentGroup.key": group.key, "paymentGroup.pricingFingerprint": group.pricingFingerprint }, { $inc: { "paymentGroup.retryFence": 1 } }, { session });
      if (fenced.modifiedCount !== 1) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      result = await createPaymentTransactionService({ draftBooking: draft._id, user: userId, paymentConfigurationId: configuration._id, paymentMethodCode: configuration.paymentMethodCode, paymentGroupKey: group.key, providerId: previous.paymentProvider, providerCode: previous.providerCode, providerEnvironment: previous.providerEnvironment, amount: previous.amount, currency: previous.currency, paymentReference: `${createPaymentReference(draft._id)}-${previous.currency}-${String(previous._id).slice(-6)}`, idempotencyKey: `group:${group.key}:retry:${previous._id}`, metadata: { retryOf: String(previous._id) }, session });
    });
    return result;
  } finally { await session.endSession(); }
};

// Internal execution entry point. No public route or production flag is added.
// An unresolved or failed attempt remains blocked until provider reconciliation
// can establish its final outcome and a replacement attempt is supported.
export const createGroupedProviderCheckoutsService = async ({ draftId, userId, expectedVersion, idempotencyKey, configurations, req = null }) => {
  const draft = await getDraftBooking({ draftId, userId });
  await assertCurrentTermsAcceptance(draft);
  await assertDraftAccommodationAvailable(draft);
  await revalidateDraftExternalFlight({ trip: draft.trip });
  const sectionCode = resolveDraftPaymentSectionCode(draft);
  const configured = new Map();
  for (const item of configurations || []) {
    const currency = String(item.currency || "").trim().toUpperCase();
    const method = String(item.paymentMethodCode || "").trim().toUpperCase();
    if (!currency || configured.has(currency)) throw new AppError("PAYMENT_CURRENCY_MISMATCH", 400, "configurations");
    assertPaymentMethodAllowedForSection({ sectionCode, paymentMethodCode: method });
    const configuration = await getActivePaymentConfiguration({ configurationId: item.configurationId, sectionCode, paymentMethodCode: method, currency });
    if (configuration.configurationType !== PAYMENT_CONFIGURATION_TYPES.PROVIDER || !configuration.providerId?.isActive || configuration.providerId?.isDeleted) {
      throw new AppError("PAYMENT_PROVIDER_UNAVAILABLE", 400, "providerId");
    }
    if (!(configuration.providerId.supportedPaymentMethods || []).includes(method)) throw new AppError("PAYMENT_PROVIDER_METHOD_UNSUPPORTED", 400, "paymentMethodCode");
    assertProviderCurrencySupported({ provider: configuration.providerId, currency, requireExplicit: true });
    configured.set(currency, configuration);
  }
  const group = await createDraftPaymentGroupService({ draftId, userId, expectedVersion, idempotencyKey, configurations });
  const checkouts = [];
  for (const currencyTotal of group.paymentGroup.currencyTotals) {
    const currentDraft = await getDraftBooking({ draftId, userId });
    if (currentDraft.__v !== group.paymentGroup.draftVersion || quoteFingerprint(currentDraft.pricing) !== group.paymentGroup.pricingFingerprint || !currentDraft.priceChangeConsent?.acceptedAt || String(currentDraft.priceChangeConsent.acceptedBy || "") !== String(userId) || currentDraft.priceChangeConsent.pricingFingerprint !== group.paymentGroup.pricingFingerprint) {
      throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
    }
    const attempts = await PaymentTransaction.find({ draftBooking: draftId, user: userId, paymentGroupKey: group.paymentGroup.key, currency: currencyTotal.currency, isDeleted: false }).sort({ createdAt: 1, _id: 1 }).select("+financialEvents");
    let transaction = attempts.at(-1);
    if (!transaction) throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "paymentTransaction");
    const payment = summarizeCurrencyPayments({ currencyTotals: [currencyTotal], transactions: attempts.map((attempt) => attempt.toObject()) });
    if (payment.fullyPaid) { checkouts.push({ currency: transaction.currency, status: "PAID", paymentTransactionId: transaction._id }); continue; }
    if (payment.payments[0].captured > 0) throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
    if (["failed", "cancelled"].includes(transaction.status)) {
      transaction = await retryVerifiedGroupedPayment({ previous: transaction, draftId, userId, group: group.paymentGroup, configuration: configured.get(transaction.currency) });
    }
    if (!["initiated", "pending", "processing"].includes(transaction.status)) throw new AppError("PAYMENT_PROVIDER_RESULT_UNCERTAIN", 409, "paymentTransaction");
    checkouts.push(await createProviderCheckoutService({ draft: currentDraft, configuration: configured.get(transaction.currency), transaction, req }));
  }
  return { paymentGroup: group.paymentGroup, checkouts, reused: group.reused };
};

const validateAmountRules = ({ configuration, amount }) => {
  const numericAmount = Number(amount);

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }

  if (
    configuration.minimumAmount !== null &&
    configuration.minimumAmount !== undefined &&
    numericAmount < configuration.minimumAmount
  ) {
    throw new AppError("PAYMENT_MINIMUM_NOT_MET", 400, "paymentMethodCode", {
      amount: configuration.minimumAmount,
    });
  }

  if (
    configuration.maximumAmount !== null &&
    configuration.maximumAmount !== undefined &&
    numericAmount > configuration.maximumAmount
  ) {
    throw new AppError("PAYMENT_MAXIMUM_EXCEEDED", 400, "paymentMethodCode", {
      amount: configuration.maximumAmount,
    });
  }
};

const resolveSelectedBankAccount = ({
  configuration,
  selectedBankAccountId,
}) => {
  const activeAccounts = (configuration.bankAccountIds || []).filter(
    isPublicBankAccountOperational,
  );

  if (activeAccounts.length === 0) {
    throw new AppError(
      "BANK_ACCOUNTS_UNAVAILABLE",
      400,
      "selectedBankAccountId",
    );
  }

  if (selectedBankAccountId) {
    const selectedAccount = activeAccounts.find(
      (account) => String(account._id) === String(selectedBankAccountId),
    );

    if (!selectedAccount) {
      throw new AppError(
        "BANK_ACCOUNT_UNAVAILABLE",
        400,
        "selectedBankAccountId",
      );
    }

    return selectedAccount;
  }

  if (activeAccounts.length === 1) return activeAccounts[0];

  throw new AppError(
    "BANK_ACCOUNT_SELECTION_REQUIRED",
    400,
    "selectedBankAccountId",
  );
};

const sanitizePublicInstructions = (value) => {
  const instructions = String(value || "").trim();

  if (
    (instructions.startsWith("{") || instructions.startsWith("[")) &&
    /"(?:success|message|field|errors)"\s*:/.test(instructions)
  ) {
    return "";
  }

  return instructions;
};

const initializeFlightFulfillment = async ({ transaction, draft }) => {
  const external = draft?.trip?.external;
  if (!external?.provider || !external?.offerId) return transaction;
  return (
    initializeExternalFulfillmentService({
      transactionId: transaction._id,
      provider: external.provider,
      offerId: external.offerId,
    }) || transaction
  );
};

const initializeNonProviderPaymentResources = async ({
  transaction,
  draft,
  userId,
  req,
}) => {
  let hold = null;

  try {
    await claimDraftCoupon({
      draft,
      userId: transaction.user || draft.user || userId,
      paymentTransactionId: transaction._id,
    });
    hold = await ensureDraftInventoryHoldService({
      draft,
      idempotencyKey: `payment:${transaction._id}`,
      paymentTransaction: transaction._id,
      expiresAt: transaction.expiresAt || null,
      userId: transaction.user || draft.user || userId || null,
      req,
    });
    await initializeFlightFulfillment({ transaction, draft });
    return hold;
  } catch (error) {
    try {
      await markPaymentTransactionFailedService({
        transactionId: transaction._id,
        reason: error?.message || "Payment resource initialization failed",
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
        updatedBy: userId || draft.user || null,
      });
    } catch (transactionError) {
      console.error(
        "Payment transaction failure update failed:",
        transactionError?.message || String(transactionError),
      );
    }

    if (hold?._id) {
      try {
        await releaseInventoryHoldService({
          holdId: hold._id,
          reason: "Payment resource initialization failed",
          req,
        });
      } catch (releaseError) {
        console.error(
          "Payment inventory hold release failed:",
          releaseError?.message || String(releaseError),
        );
      }
    }

    await releaseDraftCouponClaim({
      couponId: draft.pricing?.coupon?.couponId,
      paymentTransactionId: transaction._id,
    });

    throw error;
  }
};

const createNonProviderDraftTransaction = async ({ draft, userId, transactionData, req, experimentalVisaCart = false }) => {
  const session = await mongoose.startSession();
  let transaction;
  let savedDraft;
  try {
    await session.withTransaction(async () => {
      const current = await DraftBooking.findOne({ _id: draft._id, user: userId, status: "draft", isDeleted: { $ne: true } }).session(session);
      if (!current) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 409, "draftId");
      const previous = current.pricing?.toObject?.() || current.pricing || {};
      const couponCode = previous.couponCandidate?.code || previous.coupon?.code;
      const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft: current, userId, session }) : null;
      const quote = await buildAuthoritativeDraftQuote({ draft: current, coupon, session, experimentalVisaCart });
      const consent = current.priceChangeConsent;
      if ((Number(previous.version) === 2 && pricingQuoteChanged(previous, quote)) ||
          (consent && (!consent.acceptedAt || String(consent.acceptedBy || "") !== String(userId) ||
            consent.pricingFingerprint !== quoteFingerprint(quote)))) {
        const error = new AppError("PRICE_CHANGED", 409, "pricing");
        error.quote = quote;
        throw error;
      }
      if (pricingQuoteChanged(draft.pricing, quote)) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      savedDraft = await DraftBooking.findOneAndUpdate(
        { _id: current._id, user: userId, status: "draft", __v: current.__v },
        { $set: { pricing: quote, componentPricingSnapshots: current.componentPricingSnapshots }, $inc: { __v: 1 } },
        { new: true, session },
      );
      if (!savedDraft) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      transaction = await createPaymentTransactionService({ ...transactionData, draftBooking: current._id,
        user: current.user, amount: quote.total, currency: quote.currency, req, session });
      if (Number(transaction.amount) !== Number(quote.total) || transaction.currency !== quote.currency) {
        throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "amount");
      }
    });
  } finally { await session.endSession(); }
  return { transaction, draft: savedDraft };
};

const initializeBankTransfer = async ({
  draft,
  configuration,
  pricing,
  selectedBankAccountId,
  userId,
  req,
  experimentalVisaCart,
}) => {
  const selectedAccount = resolveSelectedBankAccount({
    configuration,
    selectedBankAccountId,
  });

  const created = await createNonProviderDraftTransaction({ draft, userId, req, experimentalVisaCart, transactionData: {
    draftBooking: draft._id,
    user: draft.user || userId || null,
    paymentConfigurationId: configuration._id,
    paymentMethodCode: configuration.paymentMethodCode,
    bankAccountId: selectedAccount._id,
    bankAccountSnapshot: buildBankAccountSnapshot(selectedAccount),
    amount: pricing.total,
    currency: pricing.currency || "SAR",
    paymentReference: createPaymentReference(draft._id),
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
    createdBy: userId || draft.user || null,
    reuseExisting: true,
    eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.PUBLIC_API,
  } });
  const { transaction } = created;

  await initializeNonProviderPaymentResources({
    transaction,
    draft: created.draft,
    userId,
    req,
  });
  return {
    action: "BANK_TRANSFER",
    paymentTransactionId: transaction._id,
    status: "PENDING_PROOF",
    requiresAttachment: Boolean(configuration.requiresAttachment),
    requiresReference: Boolean(configuration.requiresReference),
    instructionsAr: sanitizePublicInstructions(configuration.instructionsAr),
    instructionsEn: sanitizePublicInstructions(configuration.instructionsEn),
    bankAccounts: [
      {
        _id: selectedAccount._id,
        bankNameAr: selectedAccount.bankNameAr,
        bankNameEn: selectedAccount.bankNameEn,
        accountNameAr: selectedAccount.accountNameAr,
        accountNameEn: selectedAccount.accountNameEn,
        beneficiaryName: selectedAccount.beneficiaryName,
        iban: selectedAccount.iban,
        accountNumber: selectedAccount.accountNumber,
        swiftCode: selectedAccount.swiftCode,
        currency: selectedAccount.currency,
      },
    ],
  };
};

const initializeManualPayment = async ({
  draft,
  configuration,
  pricing,
  userId,
  req,
  experimentalVisaCart,
}) => {
  /*
  الائتمان طلب لا تحصيل: فحص الأهلية مبكر، وحجز الرصيد الذري يتم عند الموافقة.
  لا تُضبط transaction.expiresAt هنا حتى لا تمتد بها صلاحية InventoryHold.
  */
  const isCredit =
    String(configuration.paymentMethodCode || "").toUpperCase() ===
    PAYMENT_METHOD_CODES.CREDIT;
  let credit;
  if (isCredit) {
    const eligibility = await assertCreditEligibleService({
      userId: draft.user || userId,
      amount: pricing.total,
      currency: pricing.currency || "SAR",
      sectionCode: configuration.sectionCode,
    });
    credit = buildCreditRequest({
      termsDays: eligibility.termsDays,
      eligibilitySnapshot: eligibility,
    });
  }

  const created = await createNonProviderDraftTransaction({ draft, userId, req, experimentalVisaCart, transactionData: {
    draftBooking: draft._id,
    user: draft.user || userId || null,
    paymentConfigurationId: configuration._id,
    paymentMethodCode: configuration.paymentMethodCode,
    amount: pricing.total,
    currency: pricing.currency || "SAR",
    paymentReference: createPaymentReference(draft._id),
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    credit,
    createdBy: userId || draft.user || null,
    reuseExisting: true,
    eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.PUBLIC_API,
  } });
  const { transaction } = created;

  await initializeNonProviderPaymentResources({
    transaction,
    draft: created.draft,
    userId,
    req,
  });
  return {
    action: "PENDING_APPROVAL",
    paymentTransactionId: transaction._id,
    status: "PENDING_APPROVAL",
    paymentMethodCode: configuration.paymentMethodCode,
    requiresAttachment: Boolean(configuration.requiresAttachment),
    requiresReference: Boolean(configuration.requiresReference),
    instructionsAr: sanitizePublicInstructions(configuration.instructionsAr),
    instructionsEn: sanitizePublicInstructions(configuration.instructionsEn),
  };
};

// A frozen quote is required for converted collection; the flag gates only
// new collection, never verified callbacks or existing refund reconciliation.
export const fxCheckoutEnabled = () => getFxCheckoutConfiguration().enabled;

export const assertUsablePaymentCurrencyQuote = ({ draft, userId, pricing, now = new Date() }) => {
  const fx = draft.paymentCurrencyQuote;
  if (!fx) return;
  if (!fx.acceptedAt || String(fx.acceptedBy || "") !== String(userId) || fx.draftVersion !== draft.__v || new Date(fx.validUntil) <= now || !Number.isFinite(new Date(fx.validUntil).getTime()) || fx.pricingFingerprint !== quoteFingerprint(pricing) || fx.pricingVersion !== Number(pricing?.version)) {
    throw new AppError("PRICE_CHANGED", 409, "paymentCurrencyQuote");
  }
  const converted = (pricing?.currencyTotals?.length || 0) > 1 || fx.paymentCurrency !== pricing?.currency;
  if (converted && !fxCheckoutEnabled()) throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "paymentCurrencyQuote");
  if (converted) {
    if (!/^[1-9]\d*$/.test(String(fx.totalMinorUnits)) || !Number.isSafeInteger(Number(fx.totalMinorUnits))) throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "paymentCurrencyQuote");
    return;
  }
  const cents = Math.round(Number(pricing.total) * 100);
  if (!Number.isSafeInteger(cents) || cents < 0 || String(cents) !== fx.totalMinorUnits) throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "paymentCurrencyQuote");
};

export const initializePublicPaymentService = async ({
  draftId,
  configurationId,
  sectionCode,
  paymentMethodCode,
  selectedBankAccountId,
  userId,
  req,
}, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  if (paymentMethodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
    validateObjectId(draftId, "draftId");
    validateObjectId(userId, "userId");
    const completedDraft = await DraftBooking.findOne({ _id: draftId, user: userId, status: "completed", isDeleted: { $ne: true }, finalBooking: { $ne: null } }).select("finalBooking").lean();
    if (completedDraft) {
      const existing = await findBlockingPublicPaymentForDraftService({ draftBookingId: draftId });
      if (existing && existing.methodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE &&
          String(existing.paymentConfigurationId) === String(configurationId) &&
          String(existing.booking) === String(completedDraft.finalBooking) &&
          [PAYMENT_TRANSACTION_STATUSES.CAPTURED, PAYMENT_TRANSACTION_STATUSES.SUCCESS].includes(existing.status)) {
        return { action: "BOOKING_CONFIRMED", paymentTransactionId: existing._id, bookingId: completedDraft.finalBooking, status: "SUCCESS", paymentMethodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE, reused: true };
      }
      throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 409, "draftId");
    }
  }
  const draft = await getDraftBooking({ draftId, userId });
  const useFx = fxCheckoutEnabled() && Boolean(draft.paymentCurrencyQuote) && ((draft.pricing?.currencyTotals?.length || 0) > 1 || draft.paymentCurrencyQuote.paymentCurrency !== draft.pricing?.currency);
  await applyDraftPolicySnapshots(draft);
  await assertCurrentTermsAcceptance(draft);
  const expectedSectionCode = resolveDraftPaymentSectionCode(draft);

  if (sectionCode !== expectedSectionCode) {
    throw new AppError(
      "PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING",
      400,
      "sectionCode",
    );
  }

  assertPaymentMethodAllowedForSection({ sectionCode, paymentMethodCode });

  const refreshedExternal = await revalidateDraftExternalFlight({
    trip: draft.trip,
  });
  if (refreshedExternal) {
    draft.trip.external = refreshedExternal;
    draft.trip.unitPrice = refreshedExternal.pricing.total;
    draft.trip.currency = refreshedExternal.pricing.currency;
    draft.trip.quantity = 1;
    draft.trip.chargeType = "PER_BOOKING";
    buildExternalFlightPassengers({
      travelers: draft.travelers,
      providerPassengers: refreshedExternal.passengers.items,
      supportedIdentityDocumentTypes:
        refreshedExternal.supportedIdentityDocumentTypes,
    });
  }

  await assertDraftAccommodationAvailable(draft);

  const previousPricing =
    typeof draft.pricing?.toObject === "function"
      ? draft.pricing.toObject()
      : { ...(draft.pricing || {}) };
  let coupon = null;
  let couponInvalidated = false;
  if (previousPricing.couponCandidate?.code || previousPricing.coupon?.code) {
    try {
      coupon = await resolveCouponForDraft({
        code: previousPricing.couponCandidate?.code || previousPricing.coupon.code,
        draft,
        userId,
      });
    } catch (_error) {
      couponInvalidated = true;
    }
  }
  const authoritativeQuote = await buildAuthoritativeDraftQuote({
    draft,
    coupon,
    experimentalVisaCart,
    allowMixedCurrencies: useFx,
  });
  if (!useFx) assertV1SellingCurrency(authoritativeQuote.currency);
  const priceChanged = pricingQuoteChanged(previousPricing, authoritativeQuote);
  draft.pricing = authoritativeQuote;
  if (
    Number(previousPricing.version) === 2 &&
    (priceChanged || couponInvalidated)
  ) {
    const session = await mongoose.startSession();
    let blocked = false;
    let conflicted = false;
    try {
      await session.withTransaction(async () => {
        conflicted = false;
        blocked = Boolean(await findBlockingPublicPaymentForDraftService({ draftBookingId: draft._id, session }));
        if (blocked) return;
        const changes = {
          pricing: draft.pricing,
          priceChangeConsent: {
            previousPricing: draft.priceChangeConsent?.acceptedAt ? previousPricing : (draft.priceChangeConsent?.previousPricing || previousPricing),
            pricingFingerprint: quoteFingerprint(authoritativeQuote),
            pricingVersion: Number(authoritativeQuote.version),
            total: Number(authoritativeQuote.total),
            acceptedBy: null,
            acceptedAt: null,
          },
          componentPricingSnapshots: draft.componentPricingSnapshots,
          cancellationPolicySnapshot: draft.cancellationPolicySnapshot,
          componentCancellationPolicies: draft.componentCancellationPolicies,
          ...(draft.isModified("trip") ? { trip: draft.trip } : {}),
        };
        const updated = await DraftBooking.findOneAndUpdate(
          { _id: draft._id, user: userId, status: "draft", isDeleted: { $ne: true }, __v: draft.__v },
          { $set: changes, $inc: { __v: 1 } },
          { new: true, session },
        );
        if (!updated) conflicted = true;
      });
    } finally {
      await session.endSession();
    }
    if (blocked) throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
    if (conflicted) {
      const latest = await DraftBooking.findOne({ _id: draft._id, user: userId, status: "draft", isDeleted: { $ne: true } }).select("pricing").lean();
      if (latest && pricingQuoteChanged(previousPricing, latest.pricing)) {
        const error = new AppError("PRICE_CHANGED", 409, "pricing");
        error.quote = latest.pricing;
        throw error;
      }
      throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
    }
    const error = new AppError("PRICE_CHANGED", 409, "pricing");
    error.quote = authoritativeQuote;
    throw error;
  }

  if (draft.priceChangeConsent && (
    !draft.priceChangeConsent.acceptedAt ||
    String(draft.priceChangeConsent.acceptedBy || "") !== String(userId) ||
    draft.priceChangeConsent.pricingFingerprint !== quoteFingerprint(authoritativeQuote)
  )) {
    const error = new AppError("PRICE_CHANGED", 409, "pricing");
    error.quote = authoritativeQuote;
    throw error;
  }

  const existingPayment = await findBlockingPublicPaymentForDraftService({
    draftBookingId: draft._id,
  });

  if (!existingPayment) assertUsablePaymentCurrencyQuote({ draft, userId, pricing: authoritativeQuote });

  const originalPricing = await buildBookingPricingFromDraft(draft);
  const pricing = useFx ? { ...originalPricing, total: Number(draft.paymentCurrencyQuote.totalMinorUnits) / 100, currency: draft.paymentCurrencyQuote.paymentCurrency } : originalPricing;
  const currency = pricing.currency || draft.currency || "SAR";

  const configuration = await getActivePaymentConfiguration({
    configurationId,
    sectionCode,
    paymentMethodCode,
    currency,
  });
  if (useFx && (configuration.configurationType !== PAYMENT_CONFIGURATION_TYPES.PROVIDER || configuration.providerId?.environment !== getFxCheckoutConfiguration().providerEnvironment || !configuration.supportedCurrencies?.includes(currency) || !configuration.providerId?.supportedCurrencies?.includes(currency))) throw new AppError("PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED", 400, "currency");
  if (useFx && !existingPayment) {
    const merchant = await PaymentProvider.findOne({ _id: configuration.providerId._id, isActive: true, isDeleted: { $ne: true } }).select("code environment +credentials.entityId").lean();
    if (!hasHyperPayFxMerchantApproval({ provider: merchant, currency, paymentMethodCode: configuration.paymentMethodCode })) throw new AppError("PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED", 400, "currency");
  }

  if (configuration.configurationType !== PAYMENT_CONFIGURATION_TYPES.PROVIDER) {
    try {
      await draft.save();
    } catch (error) {
      if (error instanceof mongoose.Error.VersionError) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      throw error;
    }
  }

  assertPaymentMethodAllowedForSection({
    sectionCode: configuration.sectionCode,
    paymentMethodCode: configuration.paymentMethodCode,
    configurationType: configuration.configurationType,
    requireConfigurationType: true,
  });

  /*
  معاملة المزود غير المكتملة يجب أن تعيد فتح جلسة الدفع نفسها.
  يعيد createProviderCheckoutService استخدام المعاملة وcheckoutId
  الحاليين، لذلك لا تنشأ دفعة أو عملية حجز مكررة.
  */
  if (
    existingPayment &&
    !shouldResumeProviderPayment({ existingPayment, configuration })
  ) {
    if (
      configuration.configurationType ===
        PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT &&
      existingPayment.methodCode === configuration.paymentMethodCode &&
      configuration.paymentMethodCode === "BANK_TRANSFER" &&
      String(existingPayment.paymentConfigurationId || "") ===
        String(configuration._id || "") &&
      [
        PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
        PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
      ].includes(existingPayment.status)
    ) {
      if (!existingPayment.bankAccount) {
        return initializeBankTransfer({
          draft,
          configuration,
          pricing,
          selectedBankAccountId,
          userId,
          req,
          experimentalVisaCart,
        });
      }

      const savedAccount = existingPayment.bankAccountSnapshot || {};
      const configuredAccount = (configuration.bankAccountIds || []).find(
        (account) =>
          String(account._id) === String(existingPayment.bankAccount),
      );
      const account = configuredAccount || savedAccount;

      return {
        action: "BANK_TRANSFER",
        paymentTransactionId: existingPayment._id,
        status: String(existingPayment.status || "").toUpperCase(),
        requiresAttachment: Boolean(configuration.requiresAttachment),
        requiresReference: Boolean(configuration.requiresReference),
        instructionsAr: sanitizePublicInstructions(
          configuration.instructionsAr,
        ),
        instructionsEn: sanitizePublicInstructions(
          configuration.instructionsEn,
        ),
        bankAccounts: [
          {
            _id: existingPayment.bankAccount,
            bankNameAr: account.bankNameAr || savedAccount.bankNameAr || "",
            bankNameEn: account.bankNameEn || savedAccount.bankNameEn || "",
            accountNameAr:
              account.accountNameAr || savedAccount.accountNameAr || "",
            accountNameEn:
              account.accountNameEn || savedAccount.accountNameEn || "",
            beneficiaryName:
              account.beneficiaryName || savedAccount.beneficiaryName || "",
            iban: account.iban || savedAccount.iban || "",
            accountNumber:
              account.accountNumber || savedAccount.accountNumber || "",
            swiftCode: account.swiftCode || savedAccount.swiftCode || "",
            currency: account.currency || savedAccount.currency || "",
          },
        ],
      };
    }

    return {
      action: "EXISTING_PAYMENT",
      paymentTransactionId: existingPayment._id,
      status: String(existingPayment.status || "").toUpperCase(),
      paymentMethodCode: existingPayment.methodCode || "",
      providerCode: existingPayment.providerCode || "",
      bookingId: existingPayment.booking || null,
      reused: true,
    };
  }

  validateAmountRules({
    configuration,
    amount: pricing.total,
  });

  if (
    configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT
  ) {
    return initializeBankTransfer({
      draft,
      configuration,
      pricing,
      selectedBankAccountId,
      userId,
      req,
      experimentalVisaCart,
    });
  }

  if (
    configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.PROVIDER
  ) {
    const session = await mongoose.startSession();
    let savedDraft;
    let savedTransaction;
    try {
      await session.withTransaction(async () => {
        const current = await DraftBooking.findOne({ _id: draftId, user: userId, status: "draft", isDeleted: { $ne: true } }).session(session);
        if (!current) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 409, "draftId");
        const blocking = await findBlockingPublicPaymentForDraftService({ draftBookingId: current._id, session });
        if (blocking) {
          if (!shouldResumeProviderPayment({ existingPayment: blocking, configuration })) throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
          savedTransaction = await findPaymentTransactionService({ transactionId: blocking._id, session });
          savedDraft = current;
          return;
        }
        const previous = current.pricing?.toObject?.() || current.pricing || {};
        const couponCode = previous.couponCandidate?.code || previous.coupon?.code;
        const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft: current, userId, session }) : null;
        const quote = await buildAuthoritativeDraftQuote({ draft: current, coupon, session, experimentalVisaCart, allowMixedCurrencies: useFx });
        if (Number(previous.version) === 2 && pricingQuoteChanged(previous, quote)) {
          const error = new AppError("PRICE_CHANGED", 409, "pricing");
          error.quote = quote;
          throw error;
        }
        if (current.priceChangeConsent && (
          !current.priceChangeConsent.acceptedAt ||
          String(current.priceChangeConsent.acceptedBy || "") !== String(userId) ||
          current.priceChangeConsent.pricingFingerprint !== quoteFingerprint(quote)
        )) {
          const error = new AppError("PRICE_CHANGED", 409, "pricing");
          error.quote = quote;
          throw error;
        }
        assertUsablePaymentCurrencyQuote({ draft: current, userId, pricing: quote });
        await applyDraftPolicySnapshots(current, { session });
        savedDraft = await DraftBooking.findOneAndUpdate(
          { _id: current._id, user: userId, status: "draft", __v: current.__v },
          { $set: { pricing: quote, componentPricingSnapshots: current.componentPricingSnapshots, cancellationPolicySnapshot: current.cancellationPolicySnapshot, componentCancellationPolicies: current.componentCancellationPolicies }, $inc: { __v: 1 } },
          { new: true, session },
        );
        if (!savedDraft) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
        const provider = configuration.providerId;
        savedTransaction = await createPaymentTransactionService({
          draftBooking: current._id, user: current.user, paymentConfigurationId: configuration._id,
          paymentMethodCode: configuration.paymentMethodCode, providerId: provider?._id || provider,
          providerCode: provider?.code, providerEnvironment: provider?.environment,
          amount: useFx ? Number(current.paymentCurrencyQuote.totalMinorUnits) / 100 : quote.total, currency: useFx ? current.paymentCurrencyQuote.paymentCurrency : quote.currency, status: PAYMENT_TRANSACTION_STATUSES.INITIATED,
          paymentReference: createPaymentReference(current._id), createdBy: userId,
          metadata: { pricingSnapshot: quote, draftVersion: savedDraft.__v, ...(current.paymentCurrencyQuote ? { paymentCurrencyQuote: current.paymentCurrencyQuote.toObject() } : {}) },
          reuseExisting: true, eventSource: PAYMENT_TRANSACTION_EVENT_SOURCES.PUBLIC_API, req, session,
        });
        if (Number(savedTransaction.amount) !== Number(pricing.total) || savedTransaction.currency !== pricing.currency) {
          throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "amount");
        }
      });
    } finally {
      await session.endSession();
    }
    const currentFxConfiguration = getFxCheckoutConfiguration();
    if (useFx && !savedTransaction?.checkoutId && (!currentFxConfiguration.enabled ||
        savedTransaction?.providerEnvironment !== currentFxConfiguration.providerEnvironment)) {
      throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "paymentCurrencyQuote");
    }
    if (useFx && !savedTransaction?.checkoutId) {
      const merchant = await PaymentProvider.findOne({ _id: configuration.providerId._id, isActive: true, isDeleted: { $ne: true } }).select("code environment supportedCurrencies supportedPaymentMethods +credentials.entityId").lean();
      if (merchant?.environment !== currentFxConfiguration.providerEnvironment || !merchant?.supportedCurrencies?.includes(currency) || !merchant?.supportedPaymentMethods?.includes(configuration.paymentMethodCode) || !hasHyperPayFxMerchantApproval({ provider: merchant, currency, paymentMethodCode: configuration.paymentMethodCode })) throw new AppError("PAYMENT_PROVIDER_CURRENCY_UNSUPPORTED", 400, "currency");
    }
    const frontendUrl = String(
      process.env.FRONTEND_URL || "http://localhost:3000",
    ).replace(/\/$/, "");

    return createProviderCheckoutService({
      draft: savedDraft,
      configuration,
      pricing,
      transaction: savedTransaction,
      customer: {
        email: draft.customer?.email,
        firstName: draft.customer?.firstName,
        lastName: draft.customer?.lastName,
        phone: draft.customer?.phone,
      },
      returnUrl: `${frontendUrl}/booking/payment/${draft._id}/result`,
      req,
    });
  }

  if (configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.MANUAL) {
    if (configuration.paymentMethodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
      return payDraftWithAdvanceBalanceService({
        draftId: draft._id,
        userId,
        configurationId: configuration._id,
        amount: pricing.total,
        currency: pricing.currency || draft.currency || "SAR",
        req,
      }, { experimentalVisaCart }).then((result) => ({
        action: "BOOKING_CONFIRMED",
        paymentTransactionId: result.transaction?._id || null,
        bookingId: result.booking?._id || null,
        status: "SUCCESS",
        paymentMethodCode: PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
        reused: Boolean(result.alreadyProcessed),
      }));
    }
    return initializeManualPayment({
      draft,
      configuration,
      pricing,
      userId,
      req,
      experimentalVisaCart,
    });
  }

  throw new AppError(
    "PAYMENT_CONFIGURATION_TYPE_UNSUPPORTED",
    400,
    "configurationType",
  );
};

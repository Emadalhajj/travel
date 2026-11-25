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

import AppError from "../../utils/AppError.js";

import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";

import {
  createPaymentReference,
  createProviderCheckoutService,
} from "./payment-checkout-service.js";
import {
  createPaymentTransactionService,
  findBlockingPublicPaymentForDraftService,
  initializeExternalFulfillmentService,
  markPaymentTransactionFailedService,
} from "./paymentTransaction-service.js";
import { buildBookingPricingFromDraft } from "../draft-bookings/draft-booking-service.js";
import {
  buildAuthoritativeDraftQuote,
  pricingQuoteChanged,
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
    existingProviderCode === "STRIPE" &&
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
        "code nameAr nameEn environment supportedPaymentMethods isActive isDeleted",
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

const initializeBankTransfer = async ({
  draft,
  configuration,
  pricing,
  selectedBankAccountId,
  userId,
  req,
}) => {
  const selectedAccount = resolveSelectedBankAccount({
    configuration,
    selectedBankAccountId,
  });

  const transaction = await createPaymentTransactionService({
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
  });

  await initializeNonProviderPaymentResources({
    transaction,
    draft,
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

  const transaction = await createPaymentTransactionService({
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
  });

  await initializeNonProviderPaymentResources({
    transaction,
    draft,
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

export const initializePublicPaymentService = async ({
  draftId,
  configurationId,
  sectionCode,
  paymentMethodCode,
  selectedBankAccountId,
  userId,
  req,
}) => {
  const draft = await getDraftBooking({ draftId, userId });
  await applyDraftPolicySnapshots(draft);
  await draft.save();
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
  if (previousPricing.coupon?.code) {
    try {
      coupon = await resolveCouponForDraft({
        code: previousPricing.coupon.code,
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
  });
  assertV1SellingCurrency(authoritativeQuote.currency);
  const priceChanged = pricingQuoteChanged(previousPricing, authoritativeQuote);
  draft.pricing = authoritativeQuote;
  await draft.save();
  if (
    Number(previousPricing.version) === 2 &&
    (priceChanged || couponInvalidated)
  ) {
    const error = new AppError("PRICE_CHANGED", 409, "pricing");
    error.quote = authoritativeQuote;
    throw error;
  }

  const existingPayment = await findBlockingPublicPaymentForDraftService({
    draftBookingId: draft._id,
  });

  const pricing = await buildBookingPricingFromDraft(draft);
  const currency = pricing.currency || draft.currency || "SAR";

  const configuration = await getActivePaymentConfiguration({
    configurationId,
    sectionCode,
    paymentMethodCode,
    currency,
  });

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
    });
  }

  if (
    configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.PROVIDER
  ) {
    const frontendUrl = String(
      process.env.FRONTEND_URL || "http://localhost:3000",
    ).replace(/\/$/, "");

    return createProviderCheckoutService({
      draft,
      configuration,
      pricing,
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
      }).then((result) => ({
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
    });
  }

  throw new AppError(
    "PAYMENT_CONFIGURATION_TYPE_UNSUPPORTED",
    400,
    "configurationType",
  );
};

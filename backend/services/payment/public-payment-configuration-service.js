import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";

import {
  isPaymentProviderAdapterSupported,
} from "./providers/payment-provider-factory.js";
import { isPublicBankAccountOperational } from "./payment-operational-policy.js";
import { isPaymentConfigurationAllowedForSection } from "./payment-section-policy.js";
import { getCreditEligibilityForDisplayService } from "./credit-account-service.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { assertAdvanceBalanceEligibleService } from "./advance-balance-service.js";

const createServiceError = (message, statusCode = 400) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

export const keepConfigurationsWithActiveMethods = (
  configurations,
  activeMethodCodes,
) => configurations.filter((configuration) =>
  activeMethodCodes.has(configuration.paymentMethodCode),
);

/*
=============================================================================
Availability Filter
=============================================================================
*/

const buildAvailabilityFilter = (now = new Date()) => ({
  $and: [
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
});

/*
=============================================================================
Amount Validation
=============================================================================
*/

const isAmountAllowed = (configuration, amount) => {
  if (amount === undefined || amount === null) return true;

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return false;

  if (
    configuration.minimumAmount !== null &&
    configuration.minimumAmount !== undefined &&
    numericAmount < configuration.minimumAmount
  ) {
    return false;
  }

  if (
    configuration.maximumAmount !== null &&
    configuration.maximumAmount !== undefined &&
    numericAmount > configuration.maximumAmount
  ) {
    return false;
  }

  return true;
};

/*
=============================================================================
Provider Sanitizer
=============================================================================

لا ترسل credentials للواجهة العامة.
=============================================================================
*/

const sanitizeProvider = (provider) => {
  if (!provider) return null;

  return {
    _id: provider._id,
    code: provider.code,
    nameAr: provider.nameAr,
    nameEn: provider.nameEn,
    supportedPaymentMethods:
      provider.supportedPaymentMethods || provider.paymentMethodCodes || [],
    isActive: provider.isActive,
  };
};

/*
=============================================================================
Bank Account Serializer
=============================================================================
*/

const serializeBankAccount = (account) => ({
  _id: account._id,
  bankNameAr: account.bankNameAr,
  bankNameEn: account.bankNameEn,
  accountNameAr: account.accountNameAr,
  accountNameEn: account.accountNameEn,
  beneficiaryName: account.beneficiaryName,
  iban: account.iban,
  accountNumber: account.accountNumber,
  swiftCode: account.swiftCode,
  currency: account.currency,
  isActive: account.isActive,
  isPublic: account.isPublic,
});

/*
=============================================================================
Public Instructions Sanitizer
=============================================================================
*/

const sanitizePublicInstructions = (value) => {
  const instructions = String(value || "").trim();
  if (!instructions) return "";

  if (
    (instructions.startsWith("{") || instructions.startsWith("[")) &&
    /"(?:success|message|field|errors)"\s*:/.test(instructions)
  ) {
    return "";
  }

  return instructions;
};

/*
=============================================================================
Public Configuration Serializer
=============================================================================
*/

const serializeConfiguration = (configuration) => {
  const data =
    typeof configuration.toObject === "function"
      ? configuration.toObject()
      : configuration;

  return {
    _id: data._id,
    sectionCode: data.sectionCode,
    paymentMethodCode: data.paymentMethodCode,
    configurationType: data.configurationType,
    supportedCurrencies: data.supportedCurrencies || [],
    displayNameAr: data.displayNameAr,
    displayNameEn: data.displayNameEn,
    instructionsAr: sanitizePublicInstructions(data.instructionsAr),
    instructionsEn: sanitizePublicInstructions(data.instructionsEn),
    requiresAttachment: Boolean(data.requiresAttachment),
    requiresReference: Boolean(data.requiresReference),
    minimumAmount: data.minimumAmount,
    maximumAmount: data.maximumAmount,
    sortOrder: data.sortOrder || 0,
    provider: sanitizeProvider(data.providerId),
    bankAccounts: Array.isArray(data.bankAccountIds)
      ? data.bankAccountIds
          .filter(isPublicBankAccountOperational)
          .map(serializeBankAccount)
      : [],
  };
};

/*
=============================================================================
Get Public Payment Configurations
=============================================================================

أي طريقة مفعلة لهذا القسم يمكن أن تظهر للعميل.
التنفيذ الفعلي يظل محكومًا بنوع الإعداد:
PROVIDER / BANK_ACCOUNT / MANUAL.
=============================================================================
*/

export const getPublicPaymentConfigurationsService = async ({
  sectionCode,
  currency = "SAR",
  amount,
  userId = null,
}) => {
  if (!sectionCode) {
    throw createServiceError("sectionCode is required");
  }

  const filter = {
    sectionCode,
    isActive: true,
    isDeleted: { $ne: true },
    $or: [
      { supportedCurrencies: currency },
      { supportedCurrencies: { $size: 0 } },
      { supportedCurrencies: { $exists: false } },
    ],
    ...buildAvailabilityFilter(),
  };

  const configurations = await PaymentConfiguration.find(filter)
    .populate({
      path: "providerId",
      select:
        "code nameAr nameEn supportedPaymentMethods paymentMethodCodes isActive",
    })
    .populate({
      path: "bankAccountIds",
      select:
        "bankNameAr bankNameEn accountNameAr accountNameEn beneficiaryName iban accountNumber swiftCode currency isActive isPublic isDeleted",
    })
    .sort({ sortOrder: 1, createdAt: 1 });

  const activeMethodCodes = new Set(
    (
      await PaymentMethod.find({
        code: { $in: configurations.map((item) => item.paymentMethodCode) },
        isActive: true,
        isDeleted: { $ne: true },
      }).select("code").lean()
    ).map((method) => method.code),
  );

  const candidates = keepConfigurationsWithActiveMethods(configurations, activeMethodCodes)
    .filter(isPaymentConfigurationAllowedForSection)
    .filter((configuration) => isAmountAllowed(configuration, amount))
    .filter((configuration) => {
      if (configuration.configurationType === "PROVIDER") {
        return (
          configuration.providerId &&
          configuration.providerId.isActive !== false &&
          isPaymentProviderAdapterSupported(configuration.providerId.code)
        );
      }

      if (configuration.configurationType === "BANK_ACCOUNT") {
        return (
          Array.isArray(configuration.bankAccountIds) &&
          configuration.bankAccountIds.some(
            isPublicBankAccountOperational,
          )
        );
      }

      return configuration.configurationType === "MANUAL";
    });

  const eligibility = userId
    ? await getCreditEligibilityForDisplayService({ userId, sectionCode, currency })
    : { eligible: false };

  const creditFiltered = candidates
    // Generic public configuration remains safe for unauthenticated callers:
    // CREDIT is disclosed only through the authenticated eligibility view.
    .filter((configuration) =>
      configuration.paymentMethodCode !== PAYMENT_METHOD_CODES.CREDIT || eligibility.eligible,
    );

  const eligibleConfigurations = [];
  for (const configuration of creditFiltered) {
    if (configuration.paymentMethodCode === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
      if (!userId) continue;
      try {
        await assertAdvanceBalanceEligibleService({ userId, configuration, currency, amount });
      } catch (_error) {
        continue;
      }
    }
    eligibleConfigurations.push(configuration);
  }
  return eligibleConfigurations.map(serializeConfiguration);
};

import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";
import { calculatePaymentCurrencyQuote, quoteFingerprint } from "../pricing/draft-pricing-service.js";
import { getFxCheckoutConfiguration } from "../../config/environment.js";
import { hasHyperPayFxMerchantApproval } from "./payment-provider-service.js";
import AppError from "../../utils/AppError.js";
import { V1_SELLING_CURRENCIES } from "../../constants/currencies.js";
import { getPaymentCurrencySettingsService } from "./payment-configuration-service.js";
import { resolveDraftPaymentSectionCode } from "./payment-section-resolver.js";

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

// The converted-currency checkout is not active. Without a verified FX quote,
// only a draft already priced wholly in an enabled launch currency is eligible.
export const getAvailablePaymentCurrenciesService = async ({ draftId, userId }) => {
  const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: "draft", isDeleted: { $ne: true } }).lean();
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  const totals = draft.pricing?.currencyTotals?.length ? draft.pricing.currencyTotals : draft.pricing?.currency ? [draft.pricing] : [];
  const sourceCurrencies = [...new Set(totals.map((item) => String(item.currency || "").toUpperCase()).filter(Boolean))];
  const settings = await getPaymentCurrencySettingsService();
  const fxConfiguration = getFxCheckoutConfiguration();
  if (fxConfiguration.enabled) {
    const policy = await PaymentCurrencySettings.findById("global").lean() || { enabledCurrencies: ["SAR"], exchangeRates: [] };
    const sectionCode = resolveDraftPaymentSectionCode(draft);
    const configs = await PaymentConfiguration.find({ sectionCode, configurationType: "PROVIDER", isActive: true, isDeleted: { $ne: true }, ...buildAvailabilityFilter() }).populate({ path: "providerId", select: "code environment isActive isDeleted supportedCurrencies supportedPaymentMethods +credentials.entityId" }).lean();
    const active = new Set((await PaymentMethod.find({ code: { $in: configs.map((item) => item.paymentMethodCode) }, isActive: true, isDeleted: { $ne: true } }).select("code").lean()).map((item) => item.code));
    const currencies = [];
    const configurationIdsByCurrency = {};
    for (const currency of policy.enabledCurrencies) {
      let quote;
      const frozen = draft.paymentCurrencyQuote;
      const accepted = frozen && frozen.paymentCurrency === currency && frozen.acceptedAt && String(frozen.acceptedBy || "") === String(userId) && frozen.draftVersion === draft.__v && new Date(frozen.validUntil) > new Date() && frozen.pricingFingerprint === quoteFingerprint(draft.pricing);
      try { quote = accepted ? frozen : calculatePaymentCurrencyQuote({ pricing: draft.pricing, paymentCurrency: currency, settings: policy }); }
      catch (error) { if (["PRICING_CURRENCY_MISMATCH", "PAYMENT_CURRENCY_SETTINGS_INVALID"].includes(error.code)) continue; throw error; }
      const amount = Number(quote.totalMinorUnits) / 100;
      if (!Number.isSafeInteger(Number(quote.totalMinorUnits)) || amount <= 0) continue;
      const requiresConversion = sourceCurrencies.length !== 1 || sourceCurrencies[0] !== currency;
      const eligible = configs.filter((item) => isPaymentConfigurationAllowedForSection(item) && isAmountAllowed(item, amount) && active.has(item.paymentMethodCode) && item.supportedCurrencies?.includes(currency) && item.providerId?.environment === fxConfiguration.providerEnvironment && item.providerId?.isActive === true && item.providerId?.isDeleted !== true && isPaymentProviderAdapterSupported(item.providerId.code) && item.providerId.supportedCurrencies?.includes(currency) && item.providerId.supportedPaymentMethods?.includes(item.paymentMethodCode) && (!requiresConversion || hasHyperPayFxMerchantApproval({ provider: item.providerId, currency, paymentMethodCode: item.paymentMethodCode })));
      if (eligible.length) { currencies.push(currency); configurationIdsByCurrency[currency] = eligible.map((item) => String(item._id)); }
    }
    return { currencies, defaultCurrency: currencies.includes(settings.defaultCurrency) ? settings.defaultCurrency : null, exchangeRateAvailable: currencies.length > 0, fxCheckoutEnabled: true, configurationIdsByCurrency };
  }
  if (sourceCurrencies.length !== 1 || totals.some((item) => !Number.isFinite(Number(item.total)) || Number(item.total) <= 0)) return { currencies: [], defaultCurrency: null, exchangeRateAvailable: false };
  const currency = sourceCurrencies[0];
  if (!settings.enabledCurrencies.includes(currency) || !V1_SELLING_CURRENCIES.includes(currency)) return { currencies: [], defaultCurrency: null, exchangeRateAvailable: false };
  const sectionCode = resolveDraftPaymentSectionCode(draft);
  const configurations = await PaymentConfiguration.find({ sectionCode, configurationType: "PROVIDER", isActive: true, isDeleted: { $ne: true }, supportedCurrencies: currency, ...buildAvailabilityFilter() }).populate({ path: "providerId", select: "code isActive isDeleted supportedCurrencies supportedPaymentMethods" }).lean();
  const activeMethods = new Set((await PaymentMethod.find({ code: { $in: configurations.map((item) => item.paymentMethodCode) }, isActive: true, isDeleted: { $ne: true } }).select("code").lean()).map((item) => item.code));
  const eligible = configurations.some((item) => isPaymentConfigurationAllowedForSection(item) && isAmountAllowed(item, Number(totals[0].total)) && activeMethods.has(item.paymentMethodCode) && item.providerId?.isActive === true && item.providerId.isDeleted !== true && isPaymentProviderAdapterSupported(item.providerId.code) && item.providerId.supportedCurrencies?.includes(currency) && item.providerId.supportedPaymentMethods?.includes(item.paymentMethodCode));
  return { currencies: eligible ? [currency] : [], defaultCurrency: eligible && settings.defaultCurrency === currency ? currency : null, exchangeRateAvailable: false };
};

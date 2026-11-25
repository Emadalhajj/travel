import LegalDocument from "../models/legal-document-model.js";
import PaymentProvider from "../models/payments/payment-provider-model.js";
import PaymentConfiguration from "../models/payments/payment-configuration-model.js";
import CancellationPolicy from "../models/cancellation-policy-model.js";
import { createLegalDocument } from "../services/legal-document-service.js";
import { createCancellationPolicy } from "../services/cancellation-policy-admin-service.js";
import { createPaymentProviderService } from "../services/payment/payment-provider-service.js";
import { createPaymentConfigurationService, updatePaymentConfigurationService } from "../services/payment/payment-configuration-service.js";
import { CANCELLATION_POLICY_REGISTRY, CANCELLATION_POLICY_CODES } from "../constants/cancellation/cancellation-policy-registry.js";
import { PAYMENT_SECTION_CODES } from "../constants/payments/payment-section-codes.js";

export const STAGING_LEGAL_VERSION = "STAGING-LEGAL-2026-01";
export const STAGING_LEGAL_EFFECTIVE_FROM = new Date("2026-01-01T00:00:00.000Z");

export const PROGRAM_BOOKING_LEGAL_DOCUMENTS = Object.freeze([
  { documentType: "TERMS", titleAr: "شروط الحجز التجريبية", titleEn: "Staging Booking Terms", contentAr: "نص تجريبي لبيئة Staging فقط لا يمثل شروطًا قانونية معتمدة للإنتاج.", contentEn: "Staging-only test content. This is not approved production legal text." },
  { documentType: "PRIVACY", titleAr: "سياسة الخصوصية التجريبية", titleEn: "Staging Privacy Notice", contentAr: "إشعار تجريبي لمعالجة بيانات الاختبار في بيئة Staging فقط، وليس سياسة إنتاج معتمدة.", contentEn: "Test-data processing notice for Staging only; not an approved production privacy policy." },
  { documentType: "CANCELLATION_NOTICE", titleAr: "إشعار الإلغاء التجريبي", titleEn: "Staging Cancellation Notice", contentAr: "هذا النص للعرض القانوني التجريبي فقط. تبقى قواعد الإلغاء المالية المخزنة في النظام هي المرجع الحسابي.", contentEn: "Presentation-only staging notice. Stored cancellation policy rules remain authoritative for calculations." },
  { documentType: "REFUND_NOTICE", titleAr: "إشعار الاسترداد التجريبي", titleEn: "Staging Refund Notice", contentAr: "هذا إشعار تجريبي ولا يغيّر استحقاق الاسترداد أو التسوية المالية المعتمدة في النظام.", contentEn: "This staging notice does not alter the system-authoritative refund entitlement or settlement." },
].map((item) => Object.freeze({
  ...item, sectionCode: "PROGRAM_BOOKING", version: STAGING_LEGAL_VERSION,
  isActive: true, effectiveFrom: STAGING_LEGAL_EFFECTIVE_FROM, effectiveUntil: null,
})));

export const STAGING_FINANCIAL_POLICY_VERSION = "STAGING-FINANCIAL-2026-01";
export const STAGING_FINANCIAL_POLICY_EFFECTIVE_FROM = new Date("2026-01-01T00:00:00.000Z");
const policyNames = Object.freeze({
  ACCOMMODATION: ["سياسة الإقامة التجريبية", "Staging accommodation policy"],
  TRIP: ["سياسة الرحلات التجريبية", "Staging trip policy"],
  ZIYARAT: ["سياسة الزيارات التجريبية", "Staging Ziyarat policy"],
  VISA: ["سياسة التأشيرة التجريبية", "Staging Visa policy"],
  EXTRA_SERVICE: ["سياسة الخدمات الإضافية التجريبية", "Staging extra-service policy"],
});
export const PROGRAM_BOOKING_CANCELLATION_POLICIES = Object.freeze([
  CANCELLATION_POLICY_CODES.HOTEL, CANCELLATION_POLICY_CODES.TRIP,
  CANCELLATION_POLICY_CODES.ZIYARAT, CANCELLATION_POLICY_CODES.VISA,
  CANCELLATION_POLICY_CODES.EXTRA_SERVICE,
].map((registryCode) => {
  const baseline = CANCELLATION_POLICY_REGISTRY[registryCode];
  const [nameAr, nameEn] = policyNames[baseline.serviceType];
  return Object.freeze({
    code: `STAGING_PROGRAM_${baseline.serviceType}_STANDARD`, nameAr, nameEn,
    version: STAGING_FINANCIAL_POLICY_VERSION, isActive: true,
    sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING, serviceType: baseline.serviceType,
    countryCode: "", supplierId: null, productId: null,
    effectiveFrom: STAGING_FINANCIAL_POLICY_EFFECTIVE_FROM, effectiveTo: null,
    anchor: baseline.anchor, timezone: baseline.timezone,
    windows: structuredClone(baseline.windows || []),
    ...(baseline.noShow ? { noShow: structuredClone(baseline.noShow) } : {}),
    ...(baseline.fulfillmentStarted ? { fulfillmentStarted: structuredClone(baseline.fulfillmentStarted) } : {}),
    ...(baseline.beforeFulfillmentStep ? { beforeFulfillmentStep: structuredClone(baseline.beforeFulfillmentStep) } : {}),
    ...(baseline.atOrAfterFulfillmentStep ? { atOrAfterFulfillmentStep: structuredClone(baseline.atOrAfterFulfillmentStep) } : {}),
    deductions: structuredClone(baseline.deductions || {}),
    supplierCancellation: structuredClone(baseline.supplierCancellation || {}),
  });
}));

const secretText = (env, key) => String(env[key] || "").trim();

export const readOptionalStagingStripeCredentials = (env = process.env) => {
  const values = {
    publishableKey: secretText(env, "STAGING_STRIPE_TEST_PUBLISHABLE_KEY"),
    secretKey: secretText(env, "STAGING_STRIPE_TEST_SECRET_KEY"),
    webhookSecret: secretText(env, "STAGING_STRIPE_TEST_WEBHOOK_SECRET"),
  };
  const present = Object.values(values).filter(Boolean).length;
  if (present === 0) return null;
  if (present !== 3) throw new Error("Staging Stripe TEST credentials must be supplied as a complete group");
  if (!values.publishableKey.startsWith("pk_test_") || !values.secretKey.startsWith("sk_test_") || !values.webhookSecret.startsWith("whsec_")) {
    throw new Error("Staging Stripe credentials must use TEST key prefixes");
  }
  return Object.freeze(values);
};

const lean = async (query) => typeof query?.lean === "function" ? query.lean() : query;

export const seedFreshStagingLegalAndPayment = async ({
  execute = false, env = process.env, userId = null,
  models = { LegalDocument, PaymentProvider, PaymentConfiguration, CancellationPolicy },
  services = { createLegalDocument, createPaymentProviderService, createPaymentConfigurationService, updatePaymentConfigurationService, createCancellationPolicy },
} = {}) => {
  const summary = {
    mode: execute ? "execute" : "dry-run",
    legalDocuments: { created: 0, unchanged: 0, pending: 0 },
    stripeProvider: "PENDING",
    paymentConfiguration: "PENDING",
    cancellationPolicies: { created: 0, unchanged: 0, pending: 0 },
  };

  for (const document of PROGRAM_BOOKING_LEGAL_DOCUMENTS) {
    const existing = await lean(models.LegalDocument.findOne({ sectionCode: document.sectionCode, documentType: document.documentType, version: document.version, isDeleted: { $ne: true } }));
    if (existing) { summary.legalDocuments.unchanged += 1; continue; }
    if (!execute) { summary.legalDocuments.pending += 1; continue; }
    await services.createLegalDocument({ data: document, userId });
    summary.legalDocuments.created += 1;
  }

  for (const policy of PROGRAM_BOOKING_CANCELLATION_POLICIES) {
    const existing = await lean(models.CancellationPolicy.findOne({ code: policy.code, version: policy.version, isDeleted: { $ne: true } }));
    if (existing) {
      const comparable = (value) => JSON.stringify(value ?? null);
      const expected = models.CancellationPolicy === CancellationPolicy
        ? new CancellationPolicy(policy).toObject() : policy;
      const fields = ["sectionCode", "serviceType", "anchor", "timezone", "windows", "noShow", "fulfillmentStarted", "beforeFulfillmentStep", "atOrAfterFulfillmentStep", "deductions", "supplierCancellation"];
      if (fields.some((field) => comparable(existing[field]) !== comparable(expected[field]))) {
        throw new Error(`Published staging cancellation policy differs from canonical seed: ${policy.code}`);
      }
      summary.cancellationPolicies.unchanged += 1;
      continue;
    }
    if (!execute) { summary.cancellationPolicies.pending += 1; continue; }
    await services.createCancellationPolicy({ data: policy, userId, preserveCode: true });
    summary.cancellationPolicies.created += 1;
  }

  let provider = await lean(models.PaymentProvider.findOne({ code: "STRIPE", environment: "TEST", isActive: true, isDeleted: { $ne: true } }));
  if (provider) {
    summary.stripeProvider = "PRESERVED";
  } else {
    const credentials = readOptionalStagingStripeCredentials(env);
    const anyStripe = await lean(models.PaymentProvider.findOne({ code: "STRIPE" }));
    if (anyStripe) {
      summary.stripeProvider = "PENDING_EXISTING_PROVIDER_REVIEW";
    } else if (!credentials) {
      summary.stripeProvider = "SKIPPED_PENDING_CREDENTIALS";
    } else if (!execute) {
      summary.stripeProvider = "PENDING_CREATE";
    } else {
      provider = await services.createPaymentProviderService({ payload: {
        code: "STRIPE", nameAr: "سترايب تجريبي", nameEn: "Stripe Test",
        descriptionAr: "مزود Stripe TEST لبيئة Staging فقط", descriptionEn: "Staging-only Stripe TEST provider",
        environment: "TEST", baseUrl: "https://api.stripe.com", credentials,
        supportedPaymentMethods: ["CARD", "VISA", "MASTERCARD", "MADA", "APPLE_PAY"],
        isActive: true, sortOrder: 0,
      }, userId });
      summary.stripeProvider = "CREATED";
    }
  }

  const providerId = provider?._id || provider?.id;
  if (!providerId) return summary;
  const existingConfiguration = await models.PaymentConfiguration.findOne({ sectionCode: "PROGRAM_BOOKING", paymentMethodCode: "CARD", isDeleted: { $ne: true } });
  const payload = { sectionCode: "PROGRAM_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId, bankAccountIds: [], supportedCurrencies: ["SAR"], isActive: true };
  if (!existingConfiguration) {
    if (execute) await services.createPaymentConfigurationService({ payload, userId });
    summary.paymentConfiguration = execute ? "CREATED" : "PENDING_CREATE";
  } else {
    const plain = existingConfiguration.toObject?.() || existingConfiguration;
    const valid = String(plain.providerId) === String(providerId) && plain.configurationType === "PROVIDER" && plain.isActive === true && Array.isArray(plain.supportedCurrencies) && plain.supportedCurrencies.length === 1 && plain.supportedCurrencies[0] === "SAR";
    if (!valid && execute) await services.updatePaymentConfigurationService({ configurationId: plain._id, payload, userId });
    summary.paymentConfiguration = valid ? "PRESERVED" : execute ? "UPDATED" : "PENDING_UPDATE";
  }
  return summary;
};

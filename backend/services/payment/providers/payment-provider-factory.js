import AppError from "../../../utils/AppError.js";

import {
  cancelHyperPayPayment,
  captureHyperPayPayment,
  createHyperPayCheckout,
  refundHyperPayPayment,
  verifyHyperPayFinancialOperation,
  verifyHyperPayPayment,
} from "../hyperpay-service.js";

import {
  cancelStripePayment,
  captureStripePayment,
  createStripeCheckoutSession,
  getStripeEmbeddedCheckoutPresentation,
  refundStripePayment,
  verifyStripeFinancialOperation,
  verifyStripePayment,
} from "../stripe-service.js";

export const getProviderCheckoutPresentation = async ({
  providerCode,
  checkoutId,
  providerConfig,
  redirectUrl = "",
}) => {
  const code = String(
    providerCode || "",
  ).toUpperCase();

  if (code === "STRIPE") {
    return getStripeEmbeddedCheckoutPresentation({
      checkoutId,
      providerConfig,
    });
  }

  return {
    presentationMode: "REDIRECT",
    redirectUrl,
  };
};

export const SUPPORTED_PAYMENT_PROVIDER_CODES = Object.freeze([
  "HYPERPAY",
  "STRIPE",
]);

export const PAYMENT_PROVIDER_CAPABILITIES = Object.freeze({
  AUTHORIZE: "authorize",
  CAPTURE: "capture",
  CANCEL: "cancel",
  REFUND: "refund",
  PARTIAL_REFUND: "partialRefund",
  WEBHOOK: "webhook",
  IDEMPOTENCY: "idempotency",
  RECONCILIATION: "reconciliation",
});

const PROVIDER_ADAPTERS = Object.freeze({
  HYPERPAY: Object.freeze({
    capabilities: Object.freeze({
      authorize: false,
      capture: true,
      cancel: true,
      refund: true,
      partialRefund: false,
      webhook: true,
      idempotency: true,
      reconciliation: true,
    }),
    operations: Object.freeze({
      capture: captureHyperPayPayment,
      cancel: cancelHyperPayPayment,
      refund: refundHyperPayPayment,
      reconciliation: verifyHyperPayFinancialOperation,
    }),
  }),
  STRIPE: Object.freeze({
    capabilities: Object.freeze({
      authorize: false,
      capture: true,
      cancel: true,
      refund: true,
      partialRefund: false,
      webhook: true,
      idempotency: true,
      reconciliation: true,
    }),
    operations: Object.freeze({
      capture: captureStripePayment,
      cancel: cancelStripePayment,
      refund: refundStripePayment,
      reconciliation: verifyStripeFinancialOperation,
    }),
  }),
});

const normalizeProviderCode = (providerCode) =>
  String(providerCode || "").trim().toUpperCase();

const getProviderAdapter = (providerCode) => {
  const code = normalizeProviderCode(providerCode);
  const adapter = PROVIDER_ADAPTERS[code];
  if (!adapter) {
    throw new AppError("PAYMENT_PROVIDER_UNSUPPORTED", 400, "providerCode", {
      provider: code,
    });
  }
  return { code, adapter };
};

export const getPaymentProviderCapabilities = (providerCode) => ({
  ...getProviderAdapter(providerCode).adapter.capabilities,
});

export const supportsPaymentProviderCapability = (providerCode, capability) =>
  getProviderAdapter(providerCode).adapter.capabilities[capability] === true;

export const isPaymentProviderAdapterSupported = (providerCode) =>
  SUPPORTED_PAYMENT_PROVIDER_CODES.includes(
    normalizeProviderCode(providerCode),
  );

export const createProviderCheckout = async ({
  providerCode,
  amount,
  currency,
  paymentMethodCode,
  merchantTransactionId,
  customer,
  draftId,
  paymentConfigurationId,
  returnUrl,
  providerConfig,
}) => {
  const normalizedProviderCode = String(
    providerCode || "",
  ).toUpperCase();

  switch (normalizedProviderCode) {
    case "HYPERPAY":
      return createHyperPayCheckout({
        amount,
        currency,
        paymentMethodCode,
        merchantTransactionId,
        customer,
        draftId,
        paymentConfigurationId,
        returnUrl,
        providerConfig,
      });

    case "STRIPE":
      return createStripeCheckoutSession({
        amount,
        currency,
        paymentMethodCode,
        merchantTransactionId,
        customer,
        draftId,
        paymentConfigurationId,
        returnUrl,
        providerConfig,
      });

    default:
      throw new AppError(
        "PAYMENT_PROVIDER_UNSUPPORTED",
        400,
        "providerCode",
        { provider: normalizedProviderCode },
      );
  }
};


/*
=====================================================
Verify Provider Payment
=====================================================

يوحد التحقق من نتيجة الدفع بين المزودين.
الـFactory لا يتعامل مع MongoDB.
=====================================================
*/

export const verifyProviderPayment = async ({
  providerCode,
  checkoutId,
  resourcePath,
  providerConfig,
}) => {
  const normalizedProviderCode = String(
    providerCode || "",
  ).toUpperCase();

  switch (normalizedProviderCode) {
    case "HYPERPAY":
      return verifyHyperPayPayment({
        checkoutId,
        resourcePath,
        providerConfig,
      });

    case "STRIPE":
      return verifyStripePayment({
        checkoutId,
        providerConfig,
      });

    default:
      throw new AppError(
        "PAYMENT_PROVIDER_UNSUPPORTED",
        400,
        "providerCode",
        { provider: normalizedProviderCode },
      );
  }
};

const executeProviderOperation = async ({
  operation,
  providerCode,
  ...payload
}) => {
  const code = String(providerCode || "").toUpperCase();
  const { adapter } = getProviderAdapter(code);
  const operationHandler = adapter.operations[operation];
  if (!adapter.capabilities[operation] || !operationHandler) {
    throw new AppError(
      "PAYMENT_PROVIDER_OPERATION_UNSUPPORTED",
      409,
      "providerOperation",
      { provider: code, operation },
    );
  }
  return operationHandler(payload);
};

export const captureProviderPayment = (payload) =>
  executeProviderOperation({ operation: "capture", ...payload });

export const refundProviderPayment = (payload) =>
  executeProviderOperation({ operation: "refund", ...payload });

export const cancelProviderPayment = (payload) =>
  executeProviderOperation({ operation: "cancel", ...payload });

export const verifyProviderFinancialOperation = ({
  providerCode,
  ...payload
}) => executeProviderOperation({
  operation: PAYMENT_PROVIDER_CAPABILITIES.RECONCILIATION,
  providerCode,
  ...payload,
});

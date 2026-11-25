/*
=====================================================
HyperPay Webhook Controller
=====================================================

يفك تشفير رسالة HyperPay قبل أي وصول إلى MongoDB ثم
يعتمد خدمة المعاملة المركزية للتحقق S2S والحالات.
لا يحفظ payload الخام أو أسرار المزود.
=====================================================
*/

import AppError from "../../utils/AppError.js";
import {
  getActivePaymentProviderByCodeService,
} from "../../services/payment/payment-provider-service.js";
import {
  findPaymentTransactionService,
} from "../../services/payment/paymentTransaction-service.js";
import {
  completeProviderPaymentService,
} from "../../services/payment/complete-provider-payment-service.js";
import {
  finalizePendingRefundService,
} from "../../services/payment/payment-transaction-admin-service.js";
import {
  verifyProviderFinancialOperation,
} from "../../services/payment/providers/payment-provider-factory.js";
import {
  buildHyperPayWebhookEventId,
  decryptHyperPayWebhookEvent,
} from "../../services/payment/hyperpay-service.js";
import {
  processProviderWebhookEvent,
} from "../../services/payment/provider-webhook-idempotency-service.js";

const PAYMENT_EVENT_TYPE = "PAYMENT";
const HANDLED_PAYMENT_TYPES = new Set(["PA", "CP", "RF"]);

const buildProviderConfig = (provider) => ({
  environment: provider.environment,
  baseUrl: provider.baseUrl,
  credentials: provider.credentials || {},
});

const assertSecureProductionTransport = (req) => {
  if (process.env.NODE_ENV === "production" && !req.secure) {
    throw new AppError("HYPERPAY_WEBHOOK_HTTPS_REQUIRED", 400, "protocol");
  }
};

const resolvePaymentReference = (payload = {}) =>
  String(payload.merchantTransactionId || "").trim();

const assertProviderAndEntityMatch = ({
  transaction,
  provider,
  payload,
}) => {
  if (
    String(transaction.providerCode || "").toUpperCase() !== "HYPERPAY" ||
    String(transaction.paymentProvider || "") !== String(provider._id)
  ) {
    throw new AppError("HYPERPAY_PROVIDER_MISMATCH", 400, "providerCode");
  }

  if (
    transaction.providerEnvironment &&
    String(transaction.providerEnvironment).toUpperCase() !==
      String(provider.environment || "").toUpperCase()
  ) {
    throw new AppError("HYPERPAY_ENVIRONMENT_MISMATCH", 400, "providerEnvironment");
  }

  const expectedEntityId = String(provider.credentials?.entityId || "").trim();
  const receivedEntityId = String(payload.authentication?.entityId || "").trim();
  if (!expectedEntityId || !receivedEntityId || expectedEntityId !== receivedEntityId) {
    throw new AppError("HYPERPAY_ENTITY_MISMATCH", 400, "authentication.entityId");
  }
};

const processRefundWebhook = async ({
  transaction,
  payload,
  providerConfig,
  req,
  verifyFinancialOperation,
  finalizePendingRefund,
}) => {
  const pendingOperationReference = String(
    transaction.financialOperation?.providerOperationReference || "",
  ).trim();
  if (
    pendingOperationReference &&
    pendingOperationReference !== String(payload.id || "").trim()
  ) {
    throw new AppError("HYPERPAY_REFUND_REFERENCE_MISMATCH", 400, "payload.id");
  }

  const providerResult = await verifyFinancialOperation({
    providerCode: "HYPERPAY",
    operationType: "REFUND",
    referencedPaymentId: transaction.providerReference,
    providerOperationReference: payload.id,
    providerConfig,
  });
  const operationStatus = String(providerResult?.operationStatus || "UNKNOWN").toUpperCase();

  if (operationStatus === "PENDING") {
    return { verificationStatus: "PENDING" };
  }

  if (!["SUCCESS", "FAILED"].includes(operationStatus)) {
    throw new AppError("HYPERPAY_REFUND_VERIFICATION_UNKNOWN", 502, "providerOperation");
  }

  await finalizePendingRefund({
    transactionId: transaction._id,
    succeeded: operationStatus === "SUCCESS",
    providerResult,
    req,
  });
  return { verificationStatus: operationStatus };
};

export const createHyperPayWebhookHandler = ({
  getActiveProvider = getActivePaymentProviderByCodeService,
  decryptWebhook = decryptHyperPayWebhookEvent,
  findTransaction = findPaymentTransactionService,
  processWebhookEvent = processProviderWebhookEvent,
  completePayment = completeProviderPaymentService,
  verifyFinancialOperation = verifyProviderFinancialOperation,
  finalizePendingRefund = finalizePendingRefundService,
} = {}) => async (req, res, next) => {
  try {
    assertSecureProductionTransport(req);

    const provider = await getActiveProvider({
      providerCode: "HYPERPAY",
    });
    const providerConfig = buildProviderConfig(provider);
    const event = decryptWebhook({
      rawBody: req.body,
      headers: req.headers,
      providerConfig,
    });

    if (String(event.type || "").toUpperCase() !== PAYMENT_EVENT_TYPE) {
      return res.status(200).json({ received: true, ignored: true });
    }

    const payload = event.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new AppError("HYPERPAY_WEBHOOK_EVENT_INVALID", 400, "payload");
    }

    const paymentType = String(payload.paymentType || "").trim().toUpperCase();
    if (!HANDLED_PAYMENT_TYPES.has(paymentType)) {
      return res.status(200).json({ received: true, ignored: true });
    }

    const paymentReference = resolvePaymentReference(payload);
    if (!paymentReference) {
      throw new AppError("HYPERPAY_WEBHOOK_REFERENCE_MISSING", 400, "merchantTransactionId");
    }

    const transaction = await findTransaction({
      paymentReference,
      includeFinancialOperation: paymentType === "RF",
      includeFinancialEvents: paymentType === "RF",
    });
    assertProviderAndEntityMatch({ transaction, provider, payload });

    const processing = await processWebhookEvent({
      transactionId: transaction._id,
      eventId: buildHyperPayWebhookEventId({ type: event.type, payload }),
      eventType: `HYPERPAY_${paymentType}`,
      handle: async () => {
        if (paymentType === "RF") {
          return processRefundWebhook({
            transaction,
            payload,
            providerConfig,
            req,
            verifyFinancialOperation,
            finalizePendingRefund,
          });
        }

        return completePayment({
          transactionId: transaction._id,
          req,
        });
      },
    });

    return res.status(200).json({
      received: true,
      duplicate: processing.duplicate,
    });
  } catch (error) {
    return next(error);
  }
};

export const handleHyperPayWebhook = createHyperPayWebhookHandler();

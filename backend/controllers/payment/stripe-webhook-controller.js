import AppError from "../../utils/AppError.js";

import PaymentProvider from "../../models/payments/payment-provider-model.js";

import {
  completeProviderPaymentService,
} from "../../services/payment/complete-provider-payment-service.js";

import {
  findPaymentTransactionService,
} from "../../services/payment/paymentTransaction-service.js";

import {
  constructStripeWebhookEvent,
} from "../../services/payment/stripe-service.js";
import {
  finalizePendingRefundService,
} from "../../services/payment/payment-transaction-admin-service.js";
import { processProviderWebhookEvent } from
  "../../services/payment/provider-webhook-idempotency-service.js";

const HANDLED_STRIPE_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "payment_intent.amount_capturable_updated",
  "payment_intent.payment_failed",
  "payment_intent.canceled",
  "refund.updated",
]);

const resolvePaymentReference = (payload) => {
  const object = payload?.data?.object || {};

  return String(
    object.metadata?.paymentReference ||
      object.payment_intent?.metadata?.paymentReference ||
      "",
  ).trim();
};

export const handleStripeWebhook = async (req, res, next) => {
  try {
    const provider = await PaymentProvider.findOne({
      code: "STRIPE",
      isActive: true,
      isDeleted: { $ne: true },
    }).select(
      "+credentials.secretKey +credentials.webhookSecret code environment baseUrl",
    );

    if (!provider) {
      throw new AppError("STRIPE_PROVIDER_UNAVAILABLE", 503, "providerId");
    }

    const event = constructStripeWebhookEvent({
      rawBody: req.body,
      signature: req.headers["stripe-signature"],
      providerConfig: {
        environment: provider.environment,
        baseUrl: provider.baseUrl,
        credentials: provider.credentials || {},
      },
    });

    if (!HANDLED_STRIPE_EVENTS.has(event.type)) {
      return res.status(200).json({ received: true });
    }

    const paymentReference = resolvePaymentReference(event);

    if (!paymentReference) {
      throw new AppError(
        "STRIPE_WEBHOOK_REFERENCE_MISSING",
        400,
        "paymentReference",
      );
    }

    const transaction = await findPaymentTransactionService({
      paymentReference,
    });

    if (
      String(transaction.providerCode || "").toUpperCase() !== "STRIPE" ||
      String(transaction.paymentProvider || "") !== String(provider._id)
    ) {
      throw new AppError("STRIPE_PROVIDER_MISMATCH", 400, "providerCode");
    }

    const processing = await processProviderWebhookEvent({
      transactionId: transaction._id,
      eventId: event.id,
      eventType: event.type,
      handle: async () => {
        if (event.type === "refund.updated") {
          const refund = event.data?.object || {};
          if (["succeeded", "failed", "canceled"].includes(refund.status)) {
            await finalizePendingRefundService({
              transactionId: transaction._id,
              succeeded: refund.status === "succeeded",
              providerResult: {
                operationStatus:
                  refund.status === "succeeded" ? "SUCCESS" : "FAILED",
                resultCode: refund.status,
                providerReference: transaction.providerReference,
                operationReference: refund.id || "",
                amount: Number(refund.amount || 0) / 100,
                currency: String(refund.currency || transaction.currency || "").toUpperCase(),
                timestamp: refund.created
                  ? new Date(refund.created * 1000).toISOString()
                  : null,
              },
              req,
            });
          }
          return;
        }

        await completeProviderPaymentService({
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

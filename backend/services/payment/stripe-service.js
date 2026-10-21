import Stripe from "stripe";

import AppError from "../../utils/AppError.js";
import { operationalLogger } from "../../utils/operational-logger.js";

const STRIPE_CARD_METHOD_CODES = new Set([
  "CARD",
  "VISA",
  "MASTERCARD",
  "MADA",
  "APPLE_PAY",
]);

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW",
  "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF",
  "XOF", "XPF",
]);

const stripeClients = new Map();
const STRIPE_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.STRIPE_TIMEOUT_MS) || 20000,
);
const configuredStripeRetries = Number(process.env.STRIPE_MAX_NETWORK_RETRIES);
const STRIPE_MAX_NETWORK_RETRIES = Number.isFinite(configuredStripeRetries)
  ? Math.max(0, Math.min(configuredStripeRetries, 5))
  : 2;

const getStripeClient = (providerConfig = {}) => {
  if (providerConfig.stripeClient) {
    return providerConfig.stripeClient;
  }

  const secretKey = String(
    providerConfig.credentials?.secretKey || providerConfig.secretKey || "",
  ).trim();

  if (!secretKey) {
    throw new AppError(
      "STRIPE_SECRET_KEY_MISSING",
      500,
      "credentials.secretKey",
    );
  }

  if (!stripeClients.has(secretKey)) {
    stripeClients.set(
      secretKey,
      new Stripe(secretKey, {
        timeout: STRIPE_TIMEOUT_MS,
        maxNetworkRetries: STRIPE_MAX_NETWORK_RETRIES,
      }),
    );
  }

  return stripeClients.get(secretKey);
};

const toMinorAmount = (amount, currency) => {
  const numericAmount = Number(amount);
  const normalizedCurrency = String(currency || "SAR").toUpperCase();

  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }

  return Math.round(
    numericAmount *
      (ZERO_DECIMAL_CURRENCIES.has(normalizedCurrency) ? 1 : 100),
  );
};

const fromMinorAmount = (amount, currency) => {
  const normalizedCurrency = String(currency || "SAR").toUpperCase();
  const divisor = ZERO_DECIMAL_CURRENCIES.has(normalizedCurrency) ? 1 : 100;

  return Number(amount || 0) / divisor;
};

const normalizeStripeError = (error) => {
  if (error instanceof AppError) return error;

  return new AppError(
    "PAYMENT_PROVIDER_REQUEST_FAILED",
    Number(error?.statusCode) >= 500 ? 502 : 400,
    "stripe",
  );
};

const resolvePaymentIntent = (session) => {
  const paymentIntent = session?.payment_intent;

  return paymentIntent && typeof paymentIntent === "object"
    ? paymentIntent
    : null;
};

/*
=============================================================================
Create Embedded Stripe Checkout Session
=============================================================================

Stripe تستقبل بيانات البطاقة داخل iframe آمن داخل نفس صفحة الدفع.
لا تمر بيانات البطاقة أو CVV عبر Backend الخاص بالمشروع.

manual capture يحافظ على التدفق:
AUTHORIZED -> CAPTURED -> BOOKING -> SUCCESS.

redirect_on_completion = if_required يمنع الانتقال إلى صفحة أخرى
للدفع بالبطاقات، مع إبقاء return_url متاحًا فقط إذا احتاجت
طريقة دفع مستقبلية إلى Redirect خارجي.
=============================================================================
*/

export const createStripeCheckoutSession = async ({
  amount,
  currency = "SAR",
  paymentMethodCode,
  merchantTransactionId,
  customer = {},
  draftId,
  paymentConfigurationId,
  returnUrl,
  providerConfig = {},
}) => {
  const normalizedMethod = String(paymentMethodCode || "").toUpperCase();

  if (!STRIPE_CARD_METHOD_CODES.has(normalizedMethod)) {
    throw new AppError(
      "STRIPE_METHOD_UNSUPPORTED",
      400,
      "paymentMethodCode",
      { method: normalizedMethod },
    );
  }

  const stripe = getStripeClient(providerConfig);
  const normalizedCurrency = String(currency || "SAR").toLowerCase();

  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        ui_mode: "embedded_page",
        redirect_on_completion: "if_required",
        payment_method_types: ["card"],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: normalizedCurrency,
              unit_amount: toMinorAmount(amount, currency),
              product_data: {
                name: `Booking payment ${merchantTransactionId}`,
              },
            },
          },
        ],
        payment_intent_data: {
          capture_method: "manual",
          metadata: {
            paymentReference: String(merchantTransactionId || ""),
            draftId: String(draftId || ""),
            paymentConfigurationId: String(paymentConfigurationId || ""),
            paymentMethodCode: normalizedMethod,
          },
        },
        metadata: {
          paymentReference: String(merchantTransactionId || ""),
          draftId: String(draftId || ""),
          paymentConfigurationId: String(paymentConfigurationId || ""),
          paymentMethodCode: normalizedMethod,
        },
        customer_email: customer.email || undefined,
        return_url: returnUrl,
      },
      {
        idempotencyKey: String(merchantTransactionId || ""),
      },
    );

    if (!session.client_secret) {
      throw new AppError(
        "STRIPE_SESSION_SECRET_MISSING",
        502,
        "stripe.clientSecret",
      );
    }

    const publishableKey = String(
      providerConfig.publishableKey ||
        providerConfig.credentials?.publishableKey ||
        "",
    ).trim();

    if (!session.client_secret || !publishableKey) {
      throw new AppError(
        "STRIPE_SESSION_DATA_INCOMPLETE",
        502,
        "stripe",
      );
    }

    return {
      id: session.id,
      checkoutId: session.id,
      providerReference: session.id,
      redirectUrl: "",
      clientSecret: session.client_secret,
      publishableKey,
      presentationMode: "EMBEDDED",
      expiresAt: session.expires_at
        ? new Date(session.expires_at * 1000)
        : null,
      result: {
        code: "EMBEDDED_CHECKOUT_SESSION_CREATED",
        description: "Stripe Embedded Checkout Session created",
      },
    };
  } catch (error) {
    operationalLogger.error(
      "stripe_provider_request_failed",
      buildStripeSafeErrorContext(error, "checkout_session_create"),
    );
    throw normalizeStripeError(error, "تعذر إنشاء جلسة Stripe");
  }
};

/*
=====================================================
Get Stripe Embedded Checkout Presentation
=====================================================

تستخدم عند إعادة استعمال PaymentTransaction موجودة.
لا نخزن client_secret داخل MongoDB؛ نسترجعه من Stripe
باستخدام Secret Key على الخادم ثم نعيده للعميل.
=====================================================
*/

export const getStripeEmbeddedCheckoutPresentation = async ({
  checkoutId,
  providerConfig = {},
}) => {
  if (!checkoutId) {
    throw new AppError(
      "STRIPE_SESSION_ID_REQUIRED",
      400,
      "checkoutId",
    );
  }

  const stripe = getStripeClient(providerConfig);

  try {
    const session =
      await stripe.checkout.sessions.retrieve(
        checkoutId,
      );

    const publishableKey = String(
      providerConfig.publishableKey ||
        providerConfig.credentials?.publishableKey ||
        "",
    ).trim();

    /*
    دعم الجلسات القديمة التي أُنشئت بنمط hosted قبل
    تفعيل Embedded Checkout.
    */
    if (!session?.client_secret && session?.url) {
      return {
        presentationMode: "REDIRECT",
        redirectUrl: session.url,
      };
    }

    if (!session?.client_secret || !publishableKey) {
      throw new AppError(
        "STRIPE_SESSION_DATA_INCOMPLETE",
        502,
        "stripe",
      );
    }

    return {
      clientSecret: session.client_secret,
      publishableKey,
      presentationMode: "EMBEDDED",
    };
  } catch (error) {
    throw normalizeStripeError(
      error,
      "تعذر استرجاع جلسة Stripe المضمنة",
    );
  }
};

export const verifyStripePayment = async ({
  checkoutId,
  providerConfig = {},
}) => {
  if (!checkoutId) {
    throw new AppError("STRIPE_SESSION_ID_REQUIRED", 400, "checkoutId");
  }

  const stripe = getStripeClient(providerConfig);

  try {
    const session = await stripe.checkout.sessions.retrieve(checkoutId, {
      expand: ["payment_intent", "payment_intent.latest_charge"],
    });

    const paymentIntent = resolvePaymentIntent(session);
    const intentStatus = paymentIntent?.status || "";

    let verificationStatus = "PENDING";
    let paymentType = "";

    if (intentStatus === "requires_capture") {
      verificationStatus = "SUCCESS";
      paymentType = "PA";
    } else if (intentStatus === "succeeded") {
      verificationStatus = "SUCCESS";
      paymentType = "CP";
    } else if (["canceled", "requires_payment_method"].includes(intentStatus)) {
      verificationStatus = "FAILED";
    }

    const currency = String(
      paymentIntent?.currency || session.currency || "",
    ).toUpperCase();
    const minorAmount = paymentIntent?.amount ?? session.amount_total ?? 0;

    return {
      verificationStatus,
      resultCode: intentStatus || session.status || "",
      resultDescription:
        paymentIntent?.last_payment_error?.message ||
        intentStatus ||
        session.status ||
        "",
      providerReference: paymentIntent?.id || session.id,
      merchantTransactionId:
        paymentIntent?.metadata?.paymentReference ||
        session.metadata?.paymentReference ||
        "",
      paymentType,
      amount: fromMinorAmount(minorAmount, currency),
      currency,
      timestamp: paymentIntent?.latest_charge?.created
        ? new Date(paymentIntent.latest_charge.created * 1000).toISOString()
        : null,
      paymentBrand: paymentIntent?.payment_method_types?.[0] || "card",
    };
  } catch (error) {
    throw normalizeStripeError(error, "تعذر التحقق من دفعة Stripe");
  }
};

export const captureStripePayment = async ({
  referencedPaymentId,
  amount,
  currency,
  providerConfig = {},
}) => {
  const stripe = getStripeClient(providerConfig);

  try {
    let paymentIntentId = referencedPaymentId;

    /*
    السجلات التي لم يكتمل تحققها قد تحمل Checkout Session
    كمرجع مؤقت. نستخرج منها PaymentIntent بدل إرسال cs_ إلى
    PaymentIntents API.
    */
    if (String(referencedPaymentId || "").startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(
        referencedPaymentId,
      );

      paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id || "";

      if (!paymentIntentId) {
        throw new AppError(
          "STRIPE_PAYMENT_INTENT_MISSING",
          409,
          "providerReference",
        );
      }
    }

    const current = await stripe.paymentIntents.retrieve(paymentIntentId);
    const paymentIntent = current.status === "requires_capture"
      ? await stripe.paymentIntents.capture(paymentIntentId, {
          amount_to_capture: toMinorAmount(amount, currency),
        })
      : current;

    if (paymentIntent.status !== "succeeded") {
      throw new AppError(
        "STRIPE_CAPTURE_STATUS_INVALID",
        409,
        "providerOperation",
        { status: paymentIntent.status },
      );
    }

    return {
      operationStatus: "SUCCESS",
      resultCode: paymentIntent.status,
      resultDescription: "Stripe payment captured",
      providerReference: paymentIntent.id,
      amount,
      currency,
      timestamp: new Date().toISOString(),
    };
  } catch (error) {
    throw normalizeStripeError(error, "تعذر تحصيل دفعة Stripe");
  }
};

export const refundStripePayment = async ({
  referencedPaymentId,
  amount,
  currency,
  operationKey,
  paymentReference,
  providerConfig = {},
}) => {
  const stripe = getStripeClient(providerConfig);

  try {
    const paymentIntent = await stripe.paymentIntents.retrieve(
      referencedPaymentId,
    );

    if (paymentIntent.status !== "succeeded") {
      throw new AppError(
        "STRIPE_REFUND_STATUS_INVALID",
        409,
        "providerOperation",
        { status: paymentIntent.status },
      );
    }

    const refundPayload = {
      payment_intent: referencedPaymentId,
      amount: toMinorAmount(amount, currency),
    };
    if (paymentReference || operationKey) {
      refundPayload.metadata = {
        paymentReference: String(paymentReference || ""),
        financialOperationKey: String(operationKey || ""),
      };
    }

    const refund = await stripe.refunds.create(
      refundPayload,
      operationKey ? { idempotencyKey: operationKey } : undefined,
    );

    if (!["succeeded", "pending"].includes(refund.status)) {
      throw new AppError(
        "STRIPE_REFUND_FAILED",
        409,
        "providerOperation",
        { status: refund.status },
      );
    }

    return {
      operationStatus: refund.status === "succeeded" ? "SUCCESS" : "PENDING",
      resultCode: refund.status,
      resultDescription: "Stripe refund created",
      providerReference: referencedPaymentId,
      operationReference: refund.id,
      amount: fromMinorAmount(refund.amount, refund.currency || currency),
      currency: String(refund.currency || currency || "").toUpperCase(),
      timestamp: refund.created ? new Date(refund.created * 1000).toISOString() : null,
    };
  } catch (error) {
    throw normalizeStripeError(error, "تعذر استرجاع دفعة Stripe");
  }
};

export const cancelStripePayment = async ({
  referencedPaymentId,
  providerConfig = {},
}) => {
  const stripe = getStripeClient(providerConfig);

  try {
    let paymentIntentId = referencedPaymentId;

    if (String(referencedPaymentId || "").startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(
        referencedPaymentId,
      );

      paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id || "";

      if (!paymentIntentId) {
        const expiredSession =
          session.status === "open"
            ? await stripe.checkout.sessions.expire(referencedPaymentId)
            : session;

        return {
          operationStatus: "SUCCESS",
          resultCode: expiredSession.status,
          resultDescription: "Stripe Checkout Session expired",
          providerReference: expiredSession.id,
        };
      }
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (paymentIntent.status === "succeeded") {
      throw new AppError(
        "STRIPE_CAPTURED_CANCEL_FORBIDDEN",
        409,
        "providerOperation",
      );
    }

    if (paymentIntent.status === "canceled") {
      return {
        operationStatus: "SUCCESS",
        resultCode: paymentIntent.status,
        resultDescription: "Stripe PaymentIntent already canceled",
        providerReference: paymentIntent.id,
      };
    }

    const canceled = await stripe.paymentIntents.cancel(paymentIntentId);

    return {
      operationStatus: "SUCCESS",
      resultCode: canceled.status,
      resultDescription: "Stripe PaymentIntent canceled",
      providerReference: canceled.id,
    };
  } catch (error) {
    throw normalizeStripeError(error, "تعذر إلغاء دفعة Stripe");
  }
};

export const buildStripeSafeErrorContext = (error, operation) => ({
  provider: "STRIPE",
  operation: String(operation || "request").slice(0, 80),
  errorType: String(error?.type || error?.name || "StripeError").slice(0, 80),
  errorCode: String(error?.code || "STRIPE_REQUEST_FAILED").slice(0, 80),
  statusCode: Number(error?.statusCode || error?.status || 0) || undefined,
  requestId:
    String(
      error?.requestId ||
        error?.request_id ||
        error?.raw?.requestId ||
        error?.headers?.["request-id"] ||
        "",
    ).slice(0, 120) || undefined,
});

export const verifyStripeFinancialOperation = async ({
  operationType,
  referencedPaymentId,
  operationKey,
  providerConfig = {},
}) => {
  const stripe = getStripeClient(providerConfig);
  const type = String(operationType || "").toUpperCase();

  try {
    if (type === "REFUND") {
      const refunds = await stripe.refunds.list({
        payment_intent: referencedPaymentId,
        limit: 100,
      });
      const refund = (refunds.data || []).find(
        (item) => item.metadata?.financialOperationKey === operationKey,
      );
      if (!refund) return { operationStatus: "UNKNOWN" };
      if (refund.status === "succeeded") {
        return {
          operationStatus: "SUCCESS",
          operationReference: refund.id,
          providerReference: referencedPaymentId,
          amount: fromMinorAmount(refund.amount, refund.currency),
          currency: String(refund.currency || "").toUpperCase(),
          timestamp: refund.created ? new Date(refund.created * 1000).toISOString() : null,
        };
      }
      if (refund.status === "pending") {
        return {
          operationStatus: "PENDING",
          operationReference: refund.id,
          providerReference: referencedPaymentId,
        };
      }
      if (["failed", "canceled"].includes(refund.status)) {
        return {
          operationStatus: "FAILED",
          operationReference: refund.id,
          providerReference: referencedPaymentId,
        };
      }
      return { operationStatus: "UNKNOWN" };
    }

    let paymentIntentId = referencedPaymentId;
    if (String(paymentIntentId || "").startsWith("cs_")) {
      const session = await stripe.checkout.sessions.retrieve(paymentIntentId);
      paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id || "";
      if (!paymentIntentId && type === "CANCEL" && session.status === "expired") {
        return {
          operationStatus: "SUCCESS",
          operationReference: session.id,
          providerReference: session.id,
        };
      }
    }

    if (!paymentIntentId) return { operationStatus: "UNKNOWN" };
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ["latest_charge"],
    });

    if (type === "CAPTURE") {
      if (intent.status === "succeeded") {
        return {
          operationStatus: "SUCCESS",
          operationReference: intent.id,
          providerReference: intent.id,
          amount: fromMinorAmount(intent.amount_received || intent.amount, intent.currency),
          currency: String(intent.currency || "").toUpperCase(),
          timestamp: intent.latest_charge?.created
            ? new Date(intent.latest_charge.created * 1000).toISOString()
            : null,
        };
      }
      if (["requires_capture", "processing"].includes(intent.status)) {
        return { operationStatus: "PENDING", providerReference: intent.id };
      }
      if (["canceled", "requires_payment_method"].includes(intent.status)) {
        return { operationStatus: "FAILED", providerReference: intent.id };
      }
    }

    if (type === "CANCEL") {
      if (intent.status === "canceled") {
        return {
          operationStatus: "SUCCESS",
          operationReference: intent.id,
          providerReference: intent.id,
        };
      }
      if (intent.status === "succeeded") {
        return { operationStatus: "FAILED", providerReference: intent.id };
      }
      return { operationStatus: "PENDING", providerReference: intent.id };
    }

    return { operationStatus: "UNKNOWN" };
  } catch (error) {
    throw normalizeStripeError(error, "تعذر التحقق من العملية المالية لدى Stripe");
  }
};

export const constructStripeWebhookEvent = ({
  rawBody,
  signature,
  webhookSecret,
  providerConfig = {},
}) => {
  const secret = String(
    webhookSecret || providerConfig.credentials?.webhookSecret || "",
  ).trim();

  if (!secret) {
    throw new AppError(
      "STRIPE_WEBHOOK_SECRET_MISSING",
      500,
      "webhookSecret",
    );
  }

  if (!signature) {
    throw new AppError("STRIPE_SIGNATURE_MISSING", 400, "stripe-signature");
  }

  try {
    return getStripeClient(providerConfig).webhooks.constructEvent(
      rawBody,
      signature,
      secret,
    );
  } catch {
    throw new AppError("STRIPE_SIGNATURE_INVALID", 400, "stripe-signature");
  }
};

import {
  createDecipheriv,
  createHash,
} from "node:crypto";

import AppError from "../../utils/AppError.js";
import { hyperpayConfig } from "../../config/hyperpay.js";

const HYPERPAY_TIMEOUT_MS = Math.max(
  1000,
  Number(process.env.HYPERPAY_TIMEOUT_MS) || 15000,
);

const fetchHyperPay = async (url, options = {}) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HYPERPAY_TIMEOUT_MS);
  timeout.unref?.();

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new AppError("PROVIDER_TIMEOUT", 504, "hyperpay");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
};

const parseHyperPayResponse = async (response) => {
  if (typeof response?.text !== "function") {
    if (typeof response?.json === "function") {
      return response.json();
    }

    throw new AppError(
      "PROVIDER_RESPONSE_READ_FAILED",
      502,
      "hyperpay",
    );
  }

  const responseText = await response.text();

  if (!responseText.trim()) {
    throw new AppError(
      "PROVIDER_EMPTY_RESPONSE",
      502,
      "hyperpay",
    );
  }

  try {
    return JSON.parse(responseText);
  } catch {
    throw new AppError(
      "HYPERPAY_RESPONSE_INVALID",
      502,
      "hyperpay",
    );
  }
};

const resolveHyperPayCredentials = (providerConfig = {}) => ({
  entityId:
    providerConfig.entityId ||
    providerConfig.credentials?.entityId ||
    hyperpayConfig.entityId,
  accessToken:
    providerConfig.accessToken ||
    providerConfig.credentials?.accessToken ||
    hyperpayConfig.accessToken,
  webhookSecret:
    providerConfig.webhookSecret ||
    providerConfig.credentials?.webhookSecret ||
    hyperpayConfig.webhookSecret,
  environment: String(
    providerConfig.environment ||
      providerConfig.configuration?.environment ||
      hyperpayConfig.environment ||
      "",
  ).trim().toUpperCase(),
  baseUrl: String(
    providerConfig.baseUrl ||
      providerConfig.configuration?.baseUrl ||
      hyperpayConfig.baseUrl ||
      "",
  ).replace(/\/+$/, ""),
});

const isLoopbackHost = (hostname) =>
  ["127.0.0.1", "localhost", "::1"].includes(
    String(hostname || "").toLowerCase(),
  );

export const assertHyperPayEnvironmentConfiguration = ({
  environment,
  baseUrl,
} = {}) => {
  const normalizedEnvironment = String(environment || "").trim().toUpperCase();
  if (!["TEST", "LIVE"].includes(normalizedEnvironment)) {
    throw new AppError("HYPERPAY_ENVIRONMENT_INVALID", 500, "hyperpay");
  }

  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new AppError("HYPERPAY_BASE_URL_INVALID", 500, "hyperpay");
  }

  const allowLoopbackForIsolatedTests =
    process.env.NODE_ENV === "test" && isLoopbackHost(url.hostname);
  if (!allowLoopbackForIsolatedTests && url.protocol !== "https:") {
    throw new AppError("HYPERPAY_BASE_URL_HTTPS_REQUIRED", 500, "hyperpay");
  }

  const host = url.hostname.toLowerCase();
  const isTestHost = host.includes("test.oppwa.com");
  if (normalizedEnvironment === "TEST" && !allowLoopbackForIsolatedTests && !isTestHost) {
    throw new AppError("HYPERPAY_TEST_ENDPOINT_REQUIRED", 500, "hyperpay");
  }
  if (normalizedEnvironment === "LIVE" && isTestHost) {
    throw new AppError("HYPERPAY_LIVE_ENDPOINT_FORBIDDEN", 500, "hyperpay");
  }

  return normalizedEnvironment;
};

const readWebhookHeader = (headers = {}, name) => {
  const value = headers[String(name).toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
};

const decodeHex = (value, field) => {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(normalized)) {
    throw new AppError("HYPERPAY_WEBHOOK_PAYLOAD_INVALID", 400, field);
  }
  return Buffer.from(normalized, "hex");
};

const extractEncryptedWebhookBody = (rawBody) => {
  const body = Buffer.isBuffer(rawBody)
    ? rawBody.toString("utf8")
    : String(rawBody || "");
  const normalizedBody = body.trim();
  if (!normalizedBody) {
    throw new AppError("HYPERPAY_WEBHOOK_PAYLOAD_INVALID", 400, "body");
  }

  if (normalizedBody.startsWith("{")) {
    try {
      const wrapper = JSON.parse(normalizedBody);
      if (typeof wrapper?.encryptedBody !== "string") {
        throw new Error("encryptedBody is required");
      }
      return wrapper.encryptedBody;
    } catch {
      throw new AppError("HYPERPAY_WEBHOOK_PAYLOAD_INVALID", 400, "body");
    }
  }

  return normalizedBody;
};

export const decryptHyperPayWebhookEvent = ({
  rawBody,
  headers = {},
  providerConfig = {},
}) => {
  const { webhookSecret, environment, baseUrl } =
    resolveHyperPayCredentials(providerConfig);
  assertHyperPayEnvironmentConfiguration({ environment, baseUrl });

  const normalizedSecret = String(webhookSecret || "").trim();
  if (!/^[0-9a-f]{64}$/i.test(normalizedSecret)) {
    throw new AppError("HYPERPAY_WEBHOOK_SECRET_INVALID", 500, "webhookSecret");
  }

  const initializationVector = decodeHex(
    readWebhookHeader(headers, "x-initialization-vector"),
    "x-initialization-vector",
  );
  const authenticationTag = decodeHex(
    readWebhookHeader(headers, "x-authentication-tag"),
    "x-authentication-tag",
  );
  if (!initializationVector.length || authenticationTag.length !== 16) {
    throw new AppError("HYPERPAY_WEBHOOK_PAYLOAD_INVALID", 400, "headers");
  }

  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(normalizedSecret, "hex"),
      initializationVector,
    );
    decipher.setAuthTag(authenticationTag);
    const decrypted = Buffer.concat([
      decipher.update(decodeHex(extractEncryptedWebhookBody(rawBody), "body")),
      decipher.final(),
    ]).toString("utf8");
    const event = JSON.parse(decrypted);
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new Error("Webhook event must be an object");
    }
    return event;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("HYPERPAY_WEBHOOK_DECRYPTION_FAILED", 400, "body");
  }
};

export const buildHyperPayWebhookEventId = ({ type, payload = {} } = {}) => {
  const identity = [
    "hyperpay",
    String(type || "").trim().toUpperCase(),
    String(payload.id || "").trim(),
    String(payload.paymentType || "").trim().toUpperCase(),
    String(payload.result?.code || "").trim(),
  ].join(":");

  if (identity.split(":").some((value) => !value)) {
    throw new AppError("HYPERPAY_WEBHOOK_EVENT_INVALID", 400, "payload");
  }

  return createHash("sha256").update(identity).digest("hex");
};

export const createHyperPayCheckout = async ({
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
  /*
  الأولوية:
  1- إعدادات المزود القادمة من قاعدة البيانات.
  2- إعدادات config/.env الحالية كـ fallback.
  */

  const { entityId, accessToken, baseUrl, environment } =
    resolveHyperPayCredentials(providerConfig);

  const frontendUrl = (
    providerConfig.frontendUrl ||
    providerConfig.configuration?.frontendUrl ||
    hyperpayConfig.frontendUrl ||
    process.env.FRONTEND_URL ||
    "http://localhost:3000"
  ).replace(/\/$/, "");

  if (!entityId || !accessToken) {
    throw new AppError(
      "HYPERPAY_CREDENTIALS_MISSING",
      500,
      "hyperpay",
    );
  }

  if (!baseUrl) {
    throw new AppError(
      "HYPERPAY_BASE_URL_MISSING",
      500,
      "hyperpay",
    );
  }
  assertHyperPayEnvironmentConfiguration({ environment, baseUrl });

  const url = `${baseUrl}/v1/checkouts`;

  const params = new URLSearchParams();

  params.append("entityId", entityId);
  params.append(
    "amount",
    Number(amount).toFixed(2),
  );
  params.append("currency", currency);
  // نفصل التفويض عن التحصيل: نجاح Checkout يعني PA فقط.
  params.append("paymentType", "PA");

  params.append(
    "merchantTransactionId",
    merchantTransactionId,
  );

  params.append(
    "shopperResultUrl",
    returnUrl ||
      `${frontendUrl}/booking/payment/${draftId}/result` +
        `?reference=${encodeURIComponent(
          merchantTransactionId,
        )}`,
  );

  if (customer.email) {
    params.append(
      "customer.email",
      customer.email,
    );
  }

  const customerName =
    customer.name ||
    [
      customer.firstName,
      customer.lastName,
    ]
      .filter(Boolean)
      .join(" ");

  if (customerName) {
    params.append(
      "customer.givenName",
      customerName,
    );
  }

  const response = await fetchHyperPay(url, {
    method: "POST",

    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type":
        "application/x-www-form-urlencoded",
    },

    body: params.toString(),
  });

  const data = await parseHyperPayResponse(response);

  if (!response.ok || !data?.id) {
    throw new AppError(
      "HYPERPAY_CHECKOUT_FAILED",
      400,
      "hyperpay",
    );
  }

  return data;
};

/*
=====================================================
HyperPay Result Classification
=====================================================

تصنيف Result Code القادم من HyperPay.
لا نثق في status مرسل من Frontend أو Callback Body.
=====================================================
*/

const HYPERPAY_SUCCESS_CODE_PATTERNS = [
  /^(000\.000\.)/,
  /^(000\.100\.1)/,
  /^(000\.[36])/,
];

const HYPERPAY_PENDING_CODE_PATTERNS = [
  /^(000\.200)/,
  /^(800\.400\.5)/,
  /^(100\.400\.500)/,
];

export const classifyHyperPayResultCode = (
  resultCode = "",
) => {
  const normalizedCode = String(
    resultCode || "",
  ).trim();

  if (
    HYPERPAY_SUCCESS_CODE_PATTERNS.some(
      (pattern) => pattern.test(normalizedCode),
    )
  ) {
    return "SUCCESS";
  }

  if (
    HYPERPAY_PENDING_CODE_PATTERNS.some(
      (pattern) => pattern.test(normalizedCode),
    )
  ) {
    return "PENDING";
  }

  // Only explicitly documented declines qualify as final. Unknown, timeout,
  // connector, and malformed codes are never safe evidence for a retry.
  if (normalizedCode === "800.100.100") return "FINAL_FAILED";
  return "UNKNOWN";
};

/*
=====================================================
Verify HyperPay Payment
=====================================================

تنفذ طلب Server-to-Server إلى HyperPay للتحقق من
النتيجة الفعلية باستخدام checkoutId أو resourcePath.

لا تعيد Raw Payload إلى Controller، بل نتيجة منقحة.
=====================================================
*/

export const verifyHyperPayPayment = async ({
  checkoutId,
  resourcePath = "",
  providerConfig = {},
}) => {
  const { entityId, accessToken, baseUrl, environment } =
    resolveHyperPayCredentials(providerConfig);

  if (!entityId || !accessToken || !baseUrl) {
    throw new AppError(
      "HYPERPAY_VERIFICATION_CONFIG_MISSING",
      500,
      "hyperpay",
    );
  }
  assertHyperPayEnvironmentConfiguration({ environment, baseUrl });

  const normalizedBaseUrl = String(baseUrl)
    .replace(/\/+$/, "");

  let statusUrl;

  if (resourcePath) {
    const safeResourcePath = String(resourcePath)
      .trim();

    let baseUrlObject;
    let statusUrlObject;

    try {
      baseUrlObject = new URL(
        normalizedBaseUrl,
      );
      statusUrlObject = new URL(
        safeResourcePath,
        `${normalizedBaseUrl}/`,
      );
    } catch {
      throw new AppError(
        "HYPERPAY_RESOURCE_PATH_INVALID",
        400,
        "resourcePath",
      );
    }

    /*
    لا نرسل Access Token إلى نطاق قادم من الطلب.
    يجب أن يبقى resourcePath داخل نفس HyperPay origin.
    */
    if (
      statusUrlObject.origin !==
      baseUrlObject.origin
    ) {
      throw new AppError(
        "HYPERPAY_RESOURCE_ORIGIN_FORBIDDEN",
        400,
        "resourcePath",
      );
    }

    statusUrl =
      statusUrlObject.toString();
  } else {
    if (!checkoutId) {
      throw new AppError(
        "HYPERPAY_CHECKOUT_ID_REQUIRED",
        400,
        "checkoutId",
      );
    }

    statusUrl =
      `${normalizedBaseUrl}/v1/checkouts/` +
      `${encodeURIComponent(checkoutId)}/payment`;
  }

  const separator = statusUrl.includes("?")
    ? "&"
    : "?";

  const response = await fetchHyperPay(
    `${statusUrl}${separator}entityId=${encodeURIComponent(
      entityId,
    )}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    },
  );

  const data = await parseHyperPayResponse(response);

  if (!response.ok) {
    throw new AppError(
      "HYPERPAY_VERIFICATION_FAILED",
      response.status >= 500 ? 502 : 400,
      "hyperpay",
    );
  }

  const resultCode =
    data?.result?.code || "";

  return {
    verificationStatus:
      classifyHyperPayResultCode(
        resultCode,
      ),
    resultCode,
    resultDescription:
      data?.result?.description || "",
    providerReference:
      data?.id || "",
    merchantTransactionId:
      data?.merchantTransactionId || "",
    paymentType:
      data?.paymentType || "",
    amount:
      data?.amount || "",
    currency:
      data?.currency || "",
    paymentBrand:
      data?.paymentBrand || "",
  };
};

const executeHyperPayReferencedPayment = async ({
  referencedPaymentId,
  paymentType,
  amount,
  currency,
  providerConfig = {},
}) => {
  const { entityId, accessToken, baseUrl, environment } =
    resolveHyperPayCredentials(providerConfig);

  if (!entityId || !accessToken || !baseUrl) {
    throw new AppError(
      "HYPERPAY_OPERATION_CONFIG_MISSING",
      500,
      "hyperpay",
    );
  }
  assertHyperPayEnvironmentConfiguration({ environment, baseUrl });

  if (!referencedPaymentId) {
    throw new AppError(
      "HYPERPAY_PAYMENT_ID_REQUIRED",
      400,
      "providerReference",
    );
  }

  const params = new URLSearchParams();
  params.append("entityId", entityId);
  params.append("paymentType", paymentType);

  if (amount !== undefined && amount !== null) {
    const normalizedAmount = Number(amount);
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
    }
    params.append("amount", normalizedAmount.toFixed(2));
  }

  if (currency) {
    params.append("currency", String(currency).toUpperCase());
  }

  const response = await fetchHyperPay(
    `${baseUrl}/v1/payments/${encodeURIComponent(referencedPaymentId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: params.toString(),
    },
  );

  const data = await parseHyperPayResponse(response);
  const resultCode = data?.result?.code || "";
  const operationStatus = classifyHyperPayResultCode(resultCode);
  const refundPending =
    String(paymentType || "").toUpperCase() === "RF" &&
    operationStatus === "PENDING";

  if (!response.ok || (operationStatus !== "SUCCESS" && !refundPending)) {
    throw new AppError(
      "HYPERPAY_OPERATION_FAILED",
      response.status >= 500 ? 502 : 409,
      "providerOperation",
      { operation: paymentType },
    );
  }

  // لا نعيد Raw Payload إلى طبقات النظام الأعلى.
  return {
    operationStatus,
    resultCode,
    resultDescription: data?.result?.description || "",
    providerReference: data?.id || "",
    referencedPaymentId,
    paymentType: data?.paymentType || paymentType,
    amount: data?.amount || amount || "",
    currency: data?.currency || currency || "",
    timestamp: data?.timestamp || null,
  };
};

export const captureHyperPayPayment = (payload) =>
  executeHyperPayReferencedPayment({ ...payload, paymentType: "CP" });

export const refundHyperPayPayment = (payload) =>
  executeHyperPayReferencedPayment({ ...payload, paymentType: "RF" });

export const cancelHyperPayPayment = (payload) =>
  executeHyperPayReferencedPayment({ ...payload, paymentType: "RV" });

export const verifyHyperPayFinancialOperation = async ({
  operationType,
  referencedPaymentId,
  providerOperationReference,
  providerConfig = {},
}) => {
  const { entityId, accessToken, baseUrl, environment } =
    resolveHyperPayCredentials(providerConfig);
  if (!entityId || !accessToken || !baseUrl || !referencedPaymentId) {
    throw new AppError("HYPERPAY_OPERATION_CONFIG_MISSING", 500, "hyperpay");
  }
  assertHyperPayEnvironmentConfiguration({ environment, baseUrl });

  const lookupReference = providerOperationReference || referencedPaymentId;
  const response = await fetchHyperPay(
    `${baseUrl}/v1/payments/${encodeURIComponent(lookupReference)}?entityId=${encodeURIComponent(entityId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    },
  );
  const data = await parseHyperPayResponse(response);
  if (!response.ok) {
    throw new AppError("HYPERPAY_OPERATION_FAILED", 502, "providerOperation");
  }

  const expectedPaymentType = {
    CAPTURE: "CP",
    REFUND: "RF",
    CANCEL: "RV",
  }[String(operationType || "").toUpperCase()];
  const status = classifyHyperPayResultCode(data?.result?.code || "");

  if (String(data?.paymentType || "").toUpperCase() !== expectedPaymentType) {
    return { operationStatus: "UNKNOWN" };
  }

  return {
    operationStatus: status === "FINAL_FAILED" ? "FAILED" : status,
    operationReference: data?.id || "",
    providerReference: referencedPaymentId,
    resultCode: data?.result?.code || "",
    resultDescription: data?.result?.description || "",
    amount: data?.amount || "",
    currency: data?.currency || "",
    timestamp: data?.timestamp || null,
  };
};

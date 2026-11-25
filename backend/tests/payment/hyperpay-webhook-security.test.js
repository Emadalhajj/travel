import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertHyperPayEnvironmentConfiguration,
  buildHyperPayWebhookEventId,
  decryptHyperPayWebhookEvent,
} from "../../services/payment/hyperpay-service.js";
import {
  createHyperPayWebhookHandler,
} from "../../controllers/payment/hyperpay-webhook-controller.js";

const secret = "a".repeat(64);
const provider = {
  _id: "provider-1",
  code: "HYPERPAY",
  environment: "TEST",
  baseUrl: "https://eu-test.oppwa.com",
  credentials: {
    entityId: "entity-test",
    accessToken: "token-test",
    webhookSecret: secret,
  },
};

const paymentEvent = (overrides = {}) => ({
  type: "PAYMENT",
  payload: {
    id: "provider-operation-1",
    merchantTransactionId: "PAY-1",
    paymentType: "CP",
    result: { code: "000.000.000" },
    authentication: { entityId: "entity-test" },
    ...overrides,
  },
});

const encryptEvent = (event) => {
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(secret, "hex"),
    initializationVector,
  );
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(event), "utf8"),
    cipher.final(),
  ]);
  return {
    encryptedBody: encrypted.toString("hex"),
    headers: {
      "x-initialization-vector": initializationVector.toString("hex"),
      "x-authentication-tag": cipher.getAuthTag().toString("hex"),
    },
  };
};

const decrypt = ({ encryptedBody, headers }, body = encryptedBody) =>
  decryptHyperPayWebhookEvent({
    rawBody: Buffer.from(body),
    headers,
    providerConfig: provider,
  });

const response = () => {
  const state = {};
  return {
    state,
    status(code) {
      state.statusCode = code;
      return this;
    },
    json(body) {
      state.body = body;
      return this;
    },
  };
};

test("decrypts HyperPay AES-256-GCM plain and JSON-wrapped webhook bodies", () => {
  const encrypted = encryptEvent(paymentEvent());
  assert.deepEqual(decrypt(encrypted), paymentEvent());
  assert.deepEqual(
    decrypt(
      encrypted,
      JSON.stringify({ encryptedBody: encrypted.encryptedBody }),
    ),
    paymentEvent(),
  );
});

test("rejects missing, malformed, and tampered HyperPay webhook encryption data", () => {
  const encrypted = encryptEvent(paymentEvent());
  assert.throws(
    () => decryptHyperPayWebhookEvent({
      rawBody: Buffer.from(encrypted.encryptedBody),
      headers: {},
      providerConfig: provider,
    }),
    (error) => error.code === "HYPERPAY_WEBHOOK_PAYLOAD_INVALID",
  );
  assert.throws(
    () => decrypt(
      {
        ...encrypted,
        headers: {
          ...encrypted.headers,
          "x-authentication-tag": "00".repeat(16),
        },
      },
    ),
    (error) => error.code === "HYPERPAY_WEBHOOK_DECRYPTION_FAILED",
  );
  assert.throws(
    () => decryptHyperPayWebhookEvent({
      rawBody: Buffer.from(encrypted.encryptedBody),
      headers: encrypted.headers,
      providerConfig: {
        ...provider,
        credentials: { ...provider.credentials, webhookSecret: "not-a-secret" },
      },
    }),
    (error) => error.code === "HYPERPAY_WEBHOOK_SECRET_INVALID",
  );
});

test("enforces TEST/LIVE HyperPay endpoint separation", () => {
  assert.equal(
    assertHyperPayEnvironmentConfiguration({
      environment: "TEST",
      baseUrl: "https://eu-test.oppwa.com",
    }),
    "TEST",
  );
  assert.throws(
    () => assertHyperPayEnvironmentConfiguration({
      environment: "LIVE",
      baseUrl: "https://eu-test.oppwa.com",
    }),
    (error) => error.code === "HYPERPAY_LIVE_ENDPOINT_FORBIDDEN",
  );
  assert.throws(
    () => assertHyperPayEnvironmentConfiguration({
      environment: "TEST",
      baseUrl: "https://eu.oppwa.com",
    }),
    (error) => error.code === "HYPERPAY_TEST_ENDPOINT_REQUIRED",
  );
});

test("processes an encrypted CP event through idempotency and S2S completion", async () => {
  const event = paymentEvent();
  const calls = { complete: 0, claim: null };
  const handler = createHyperPayWebhookHandler({
    getActiveProvider: async () => provider,
    decryptWebhook: () => event,
    findTransaction: async () => ({
      _id: "transaction-1",
      providerCode: "HYPERPAY",
      paymentProvider: "provider-1",
      providerEnvironment: "TEST",
    }),
    processWebhookEvent: async (input) => {
      calls.claim = input;
      await input.handle();
      return { duplicate: false };
    },
    completePayment: async ({ transactionId }) => {
      calls.complete += 1;
      assert.equal(transactionId, "transaction-1");
    },
  });
  const res = response();
  let nextError;
  await handler({ body: Buffer.alloc(0), headers: {}, secure: true }, res, (error) => {
    nextError = error;
  });

  assert.equal(nextError, undefined);
  assert.equal(calls.complete, 1);
  assert.equal(calls.claim.eventType, "HYPERPAY_CP");
  assert.equal(
    calls.claim.eventId,
    buildHyperPayWebhookEventId(event),
  );
  assert.deepEqual(res.state, {
    statusCode: 200,
    body: { received: true, duplicate: false },
  });
});

test("acknowledges duplicate HyperPay events without replaying financial effects", async () => {
  let completed = 0;
  const handler = createHyperPayWebhookHandler({
    getActiveProvider: async () => provider,
    decryptWebhook: () => paymentEvent(),
    findTransaction: async () => ({
      _id: "transaction-1",
      providerCode: "HYPERPAY",
      paymentProvider: "provider-1",
      providerEnvironment: "TEST",
    }),
    processWebhookEvent: async () => ({ duplicate: true }),
    completePayment: async () => { completed += 1; },
  });
  const res = response();
  await handler({ body: Buffer.alloc(0), headers: {}, secure: true }, res, assert.fail);
  assert.equal(completed, 0);
  assert.deepEqual(res.state.body, { received: true, duplicate: true });
});

test("finalizes a pending refund only after S2S verification", async () => {
  const event = paymentEvent({
    id: "refund-operation-1",
    paymentType: "RF",
  });
  const calls = { verify: null, finalize: null };
  const handler = createHyperPayWebhookHandler({
    getActiveProvider: async () => provider,
    decryptWebhook: () => event,
    findTransaction: async () => ({
      _id: "transaction-1",
      providerCode: "HYPERPAY",
      paymentProvider: "provider-1",
      providerEnvironment: "TEST",
      providerReference: "original-payment-1",
      financialOperation: {
        providerOperationReference: "refund-operation-1",
      },
    }),
    processWebhookEvent: async ({ handle }) => {
      await handle();
      return { duplicate: false };
    },
    verifyFinancialOperation: async (input) => {
      calls.verify = input;
      return {
        operationStatus: "SUCCESS",
        operationReference: "refund-operation-1",
        amount: "10.00",
        currency: "SAR",
        timestamp: "2026-01-01T00:00:00.000Z",
      };
    },
    finalizePendingRefund: async (input) => { calls.finalize = input; },
  });
  await handler({ body: Buffer.alloc(0), headers: {}, secure: true }, response(), assert.fail);
  assert.equal(calls.verify.referencedPaymentId, "original-payment-1");
  assert.equal(calls.verify.providerOperationReference, "refund-operation-1");
  assert.equal(calls.finalize.succeeded, true);
  assert.equal(calls.finalize.providerResult.operationReference, "refund-operation-1");
});

test("rejects a decrypted event whose HyperPay entity does not match the transaction provider", async () => {
  const handler = createHyperPayWebhookHandler({
    getActiveProvider: async () => provider,
    decryptWebhook: () => paymentEvent({
      authentication: { entityId: "wrong-entity" },
    }),
    findTransaction: async () => ({
      _id: "transaction-1",
      providerCode: "HYPERPAY",
      paymentProvider: "provider-1",
      providerEnvironment: "TEST",
    }),
  });
  let nextError;
  await handler({ body: Buffer.alloc(0), headers: {}, secure: true }, response(), (error) => {
    nextError = error;
  });
  assert.equal(nextError.code, "HYPERPAY_ENTITY_MISMATCH");
});

test("registers HyperPay before JSON parsing with a bounded raw body", async () => {
  const current = path.dirname(fileURLToPath(import.meta.url));
  const source = await readFile(path.resolve(current, "../../server.js"), "utf8");
  assert.match(
    source,
    /\/api\/payment\/webhooks\/hyperpay[\s\S]*express\.raw\(\{ type: \["text\/plain", "application\/json"\], limit: "256kb" \}\)/,
  );
});

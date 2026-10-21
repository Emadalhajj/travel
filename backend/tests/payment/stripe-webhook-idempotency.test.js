import assert from "node:assert/strict";
import test from "node:test";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { processProviderWebhookEvent } from
  "../../services/payment/provider-webhook-idempotency-service.js";
import { constructStripeWebhookEvent } from "../../services/payment/stripe-service.js";

test("duplicate Stripe payment event is acknowledged without repeating effects", async () => {
  const claimed = new Set();
  const processed = new Set();
  let bookingConversions = 0;
  const claim = async ({ eventId }) => {
    if (claimed.has(eventId)) return { claimed: false, duplicate: true };
    claimed.add(eventId);
    return { claimed: true, duplicate: false };
  };
  const markProcessed = async ({ eventId }) => processed.add(eventId);
  const run = () => processProviderWebhookEvent({
    transactionId: "transaction-1",
    eventId: "evt_payment_1",
    eventType: "checkout.session.completed",
    claim,
    markProcessed,
    handle: async () => { bookingConversions += 1; },
  });

  assert.deepEqual(await run(), { duplicate: false, result: undefined });
  assert.deepEqual(await run(), { duplicate: true });
  assert.equal(bookingConversions, 1);
  assert.equal(processed.has("evt_payment_1"), true);
});

test("duplicate refund.updated after a partial refund causes no financial duplication", async () => {
  const claimed = new Set();
  const financialEvents = [];
  const claim = async ({ eventId }) => {
    if (claimed.has(eventId)) return { claimed: false, duplicate: true };
    claimed.add(eventId);
    return { claimed: true, duplicate: false };
  };
  const run = () => processProviderWebhookEvent({
    transactionId: "transaction-1",
    eventId: "evt_refund_partial_1",
    eventType: "refund.updated",
    claim,
    markProcessed: async () => {},
    handle: async () => financialEvents.push({ type: "REFUND", amount: 50 }),
  });

  await run();
  assert.deepEqual(await run(), { duplicate: true });
  assert.deepEqual(financialEvents, [{ type: "REFUND", amount: 50 }]);
});

test("provider webhook metadata is bounded, private, and excludes raw payloads", () => {
  const path = PaymentTransaction.schema.path("providerWebhookEvents");
  assert.equal(path.options.select, false);
  assert.equal(path.schema.path("eventId").options.maxlength, 255);
  assert.equal(path.schema.path("eventType").options.maxlength, 128);
  assert.equal(path.schema.path("payload"), undefined);
});

test("Stripe webhook verification still rejects missing and invalid signatures", () => {
  assert.throws(
    () => constructStripeWebhookEvent({
      rawBody: Buffer.from("{}"),
      providerConfig: { credentials: { secretKey: "test", webhookSecret: "whsec_test" }, stripeClient: {} },
    }),
    (error) => error.message === "STRIPE_SIGNATURE_MISSING",
  );
  assert.throws(
    () => constructStripeWebhookEvent({
      rawBody: Buffer.from("{}"),
      signature: "invalid",
      providerConfig: {
        credentials: { webhookSecret: "whsec_test" },
        stripeClient: { webhooks: { constructEvent: () => { throw new Error("invalid"); } } },
      },
    }),
    (error) => error.message === "STRIPE_SIGNATURE_INVALID",
  );
});

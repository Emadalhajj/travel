import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";

const MAX_PROVIDER_WEBHOOK_EVENTS = 100;
const PROCESSING_LEASE_MS = 5 * 60 * 1000;

const bounded = (value, maximum) => String(value || "").trim().slice(0, maximum);

export const claimProviderWebhookEventService = async ({
  transactionId,
  eventId,
  eventType,
  now = new Date(),
  PaymentTransactionModel = PaymentTransaction,
}) => {
  const normalizedEventId = bounded(eventId, 255);
  const normalizedEventType = bounded(eventType, 128);
  if (!normalizedEventId || !normalizedEventType) {
    throw new AppError("PAYMENT_PROVIDER_EVENT_ID_REQUIRED", 400, "providerEvent");
  }

  const claimed = await PaymentTransactionModel.findOneAndUpdate(
    {
      _id: transactionId,
      "providerWebhookEvents.eventId": { $ne: normalizedEventId },
    },
    {
      $push: {
        providerWebhookEvents: {
          $each: [{
            eventId: normalizedEventId,
            eventType: normalizedEventType,
            status: "PROCESSING",
            receivedAt: now,
            processedAt: null,
          }],
          $slice: -MAX_PROVIDER_WEBHOOK_EVENTS,
        },
      },
    },
    { new: true },
  ).select("+providerWebhookEvents");
  if (claimed) return { claimed: true, duplicate: false };

  const existing = await PaymentTransactionModel.findById(transactionId)
    .select("+providerWebhookEvents");
  const event = existing?.providerWebhookEvents?.find(
    ({ eventId: storedId }) => storedId === normalizedEventId,
  );
  if (!event) return { claimed: false, duplicate: true };
  if (event.status === "PROCESSED") return { claimed: false, duplicate: true };

  const staleBefore = new Date(now.getTime() - PROCESSING_LEASE_MS);
  const retry = await PaymentTransactionModel.findOneAndUpdate(
    {
      _id: transactionId,
      providerWebhookEvents: {
        $elemMatch: {
          eventId: normalizedEventId,
          $or: [
            { status: "FAILED" },
            { status: "PROCESSING", receivedAt: { $lte: staleBefore } },
          ],
        },
      },
    },
    {
      $set: {
        "providerWebhookEvents.$.status": "PROCESSING",
        "providerWebhookEvents.$.receivedAt": now,
        "providerWebhookEvents.$.processedAt": null,
      },
    },
    { new: true },
  ).select("+providerWebhookEvents");

  return retry
    ? { claimed: true, duplicate: false, retry: true }
    : { claimed: false, duplicate: true };
};

export const markProviderWebhookEventProcessedService = ({
  transactionId,
  eventId,
  now = new Date(),
  PaymentTransactionModel = PaymentTransaction,
}) => PaymentTransactionModel.updateOne(
  { _id: transactionId, "providerWebhookEvents.eventId": bounded(eventId, 255) },
  {
    $set: {
      "providerWebhookEvents.$.status": "PROCESSED",
      "providerWebhookEvents.$.processedAt": now,
    },
  },
);

export const markProviderWebhookEventFailedService = ({
  transactionId,
  eventId,
  PaymentTransactionModel = PaymentTransaction,
}) => PaymentTransactionModel.updateOne(
  { _id: transactionId, "providerWebhookEvents.eventId": bounded(eventId, 255) },
  { $set: { "providerWebhookEvents.$.status": "FAILED" } },
);

export const processProviderWebhookEvent = async ({
  transactionId,
  eventId,
  eventType,
  handle,
  claim = claimProviderWebhookEventService,
  markProcessed = markProviderWebhookEventProcessedService,
  markFailed = markProviderWebhookEventFailedService,
}) => {
  const ownership = await claim({ transactionId, eventId, eventType });
  if (!ownership.claimed) return { duplicate: true };
  try {
    const result = await handle();
    await markProcessed({ transactionId, eventId });
    return { duplicate: false, result };
  } catch (error) {
    await markFailed({ transactionId, eventId }).catch(() => {});
    throw error;
  }
};

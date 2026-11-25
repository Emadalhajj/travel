import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Notification from "../../models/notification-model.js";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUS,
  NOTIFICATION_TYPES,
} from "../../constants/notifications/notification-constants.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  buildBookingConfirmedNotificationIntent,
  buildPaymentReceivedNotificationIntent,
  createNotificationServiceLayer,
} from "../../services/notifications/notification-service.js";
import { sendPaymentReceivedNotification } from "../../services/notifications/payment-notification-service.js";
import { createPaymentRecoveryServiceLayer } from "../../services/payment/payment-recovery-service.js";

const databaseUrl = String(process.env.NOTIFICATION_TEST_MONGO_URL || "").trim();
let available = Boolean(databaseUrl);
let unavailableReason = "NOTIFICATION_TEST_MONGO_URL is required for this real Replica Set test";
let sequence = 0;

before(async () => {
  if (!available) return;
  try {
    await mongoose.connect(databaseUrl);
    await mongoose.connection.dropDatabase();
    await Promise.all([Booking.init(), PaymentTransaction.init(), Notification.init()]);
  } catch (error) {
    available = false;
    unavailableReason = error?.message || "Replica Set connection failed";
    await mongoose.disconnect().catch(() => {});
  }
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
});

const createBooking = async ({ email = "original@example.test", intent = true, confirmed = true } = {}) => {
  sequence += 1;
  const id = new mongoose.Types.ObjectId();
  const confirmedAt = confirmed ? new Date("2026-11-03T00:00:00.000Z") : null;
  return Booking.create({
    _id: id,
    bookingNumber: `BK-INTENT-${sequence}`,
    sourceDraft: new mongoose.Types.ObjectId(),
    user: new mongoose.Types.ObjectId(),
    customer: { name: "Intent customer", email },
    bookingStatus: confirmed ? "confirmed" : "pending",
    confirmedAt,
    ...(intent && confirmed ? {
      notificationDeliveryIntent: buildBookingConfirmedNotificationIntent({
        bookingId: id,
        recipientEmail: email,
        now: confirmedAt,
      }),
    } : {}),
  });
};

const createPayment = async ({ booking, email = "original@example.test", intent = true, status = PAYMENT_TRANSACTION_STATUSES.SUCCESS } = {}) => {
  const id = new mongoose.Types.ObjectId();
  return PaymentTransaction.create({
    _id: id,
    booking: booking._id,
    user: booking.user,
    methodCode: "MADA",
    amount: 125,
    currency: "SAR",
    status,
    ...(intent && status === PAYMENT_TRANSACTION_STATUSES.SUCCESS ? {
      notificationDeliveryIntent: buildPaymentReceivedNotificationIntent({
        transactionId: id,
        recipientEmail: email,
        now: new Date("2026-11-03T00:00:00.000Z"),
      }),
    } : {}),
  });
};

const createRecovery = ({ mockSmtp, throwAfterPersist = false } = {}) => {
  const notificationService = createNotificationServiceLayer({
    NotificationModel: Notification,
    emailAdapter: async ({ to }) => { mockSmtp.push(to); },
  });
  const persist = async ({ event, booking, transaction = null, recipientEmail }) => {
    const base = event === "booking_confirmed"
      ? `booking:${booking._id}:confirmed`
      : `payment:${transaction._id}:received`;
    const type = event === "booking_confirmed"
      ? NOTIFICATION_TYPES.BOOKING_CONFIRMED
      : NOTIFICATION_TYPES.PAYMENT_RECEIVED;
    const message = event === "booking_confirmed"
      ? `Booking ${booking.bookingNumber} confirmed.`
      : `Payment received for ${booking.bookingNumber}.`;
    const database = await notificationService.createNotification({
      user: booking.user,
      booking: booking._id,
      titleAr: "إشعار",
      titleEn: "Notification",
      messageAr: "إشعار اختبار",
      messageEn: message,
      channel: NOTIFICATION_CHANNELS.DATABASE,
      type,
      deduplicationKey: `${base}:database`,
    });
    const email = await notificationService.createNotification({
      user: booking.user,
      booking: booking._id,
      titleAr: "إشعار",
      titleEn: "Notification",
      messageAr: "إشعار اختبار",
      messageEn: message,
      channel: NOTIFICATION_CHANNELS.EMAIL,
      type,
      deduplicationKey: `${base}:email`,
      delivery: { deferred: true, recipientEmail },
    });
    if (throwAfterPersist) throw new Error("simulated process stop after notification persistence");
    return { database, email };
  };
  return createPaymentRecoveryServiceLayer({
    sendBookingConfirmed: async ({ booking, recipientEmail }) =>
      persist({ event: "booking_confirmed", booking, recipientEmail }),
    sendPaymentReceived: async ({ transaction, booking, recipientEmail }) =>
      persist({ event: "payment_received", booking, transaction, recipientEmail }),
  });
};

test("real Replica Set recovers only new durable intents, preserves recipient snapshots, and deduplicates concurrent workers", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking();
  const transaction = await createPayment({ booking });
  await createBooking({ intent: false });
  await createPayment({ booking, intent: false, status: PAYMENT_TRANSACTION_STATUSES.FAILED });
  await Booking.updateOne({ _id: booking._id }, { $set: { "customer.email": "changed@example.test" } });

  const mockSmtp = [];
  const firstWorker = createRecovery({ mockSmtp });
  const secondWorker = createRecovery({ mockSmtp });
  const [first, second] = await Promise.all([
    firstWorker.recoverMissingNotificationIntentsService({ limit: 20 }),
    secondWorker.recoverMissingNotificationIntentsService({ limit: 20 }),
  ]);
  assert.equal(first.recovered + second.recovered, 2);
  assert.equal(await Notification.countDocuments({}), 4);

  const emails = await Notification.find({ channel: NOTIFICATION_CHANNELS.EMAIL })
    .select("+delivery.recipientEmail")
    .lean();
  assert.deepEqual(emails.map((item) => item.delivery.recipientEmail).sort(), ["original@example.test", "original@example.test"]);
  const deliveryService = createNotificationServiceLayer({
    NotificationModel: Notification,
    emailAdapter: async ({ to }) => { mockSmtp.push(to); },
  });
  await Promise.all(emails.map((item) => deliveryService.claimAndDeliverDeferredEmail({ notificationId: item._id })));
  assert.deepEqual(mockSmtp.sort(), ["original@example.test", "original@example.test"]);
  assert.equal(await Notification.countDocuments({}), 4);

  const [storedBooking, storedPayment] = await Promise.all([
    Booking.findById(booking._id).select("+notificationDeliveryIntent").lean(),
    PaymentTransaction.findById(transaction._id).select("+notificationDeliveryIntent").lean(),
  ]);
  assert.equal(storedBooking.notificationDeliveryIntent.status, "recorded");
  assert.equal(storedPayment.notificationDeliveryIntent.status, "recorded");
});

test("a crash after Notification persistence leaves a stale intent recoverable without duplicate rows", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking({ email: "crash@example.test" });
  const interrupted = createRecovery({ mockSmtp: [], throwAfterPersist: true });
  const first = await interrupted.recoverMissingNotificationIntentsService({ limit: 10 });
  assert.equal(first.pending, 1);
  assert.equal(await Notification.countDocuments({ booking: booking._id }), 2);

  const resumed = createRecovery({ mockSmtp: [] });
  const second = await resumed.recoverMissingNotificationIntentsService({
    limit: 10,
    now: new Date(Date.now() + (6 * 60 * 1000)),
  });
  assert.equal(second.recovered, 1);
  assert.equal(await Notification.countDocuments({ booking: booking._id }), 2);
  const stored = await Booking.findById(booking._id).select("+notificationDeliveryIntent").lean();
  assert.equal(stored.notificationDeliveryIntent.status, "recorded");
});

test("payment recovery uses the captured recipient and records an invalid snapshot without redirecting it", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking({ intent: false, email: "payment-original@example.test" });
  const transaction = await createPayment({
    booking,
    email: "payment-original@example.test",
  });
  await Booking.updateOne(
    { _id: booking._id },
    { $set: { "customer.email": "payment-changed@example.test" } },
  );

  const recovery = createPaymentRecoveryServiceLayer({
    sendPaymentReceived: sendPaymentReceivedNotification,
  });
  const result = await recovery.recoverMissingNotificationIntentsService({ limit: 10 });
  assert.equal(result.recovered, 1);

  const emailNotification = await Notification.findOne({
    type: NOTIFICATION_TYPES.PAYMENT_RECEIVED,
    booking: booking._id,
    channel: NOTIFICATION_CHANNELS.EMAIL,
  }).select("+delivery.recipientEmail").lean();
  assert.equal(emailNotification.delivery.recipientEmail, "payment-original@example.test");

  const mockSmtp = [];
  const deliveryService = createNotificationServiceLayer({
    NotificationModel: Notification,
    emailAdapter: async ({ to }) => { mockSmtp.push(to); },
  });
  const delivery = await deliveryService.claimAndDeliverDeferredEmail({
    notificationId: emailNotification._id,
  });
  assert.equal(delivery.status, "sent");
  assert.deepEqual(mockSmtp, ["payment-original@example.test"]);

  const invalidBooking = await createBooking({ intent: false, email: "safe-current@example.test" });
  const invalidTransaction = await createPayment({
    booking: invalidBooking,
    email: "not-an-email",
  });
  const invalid = await recovery.recoverMissingNotificationIntentsService({ limit: 10 });
  assert.equal(invalid.recovered, 1);
  const invalidNotification = await Notification.findOne({
    type: NOTIFICATION_TYPES.PAYMENT_RECEIVED,
    booking: invalidBooking._id,
    channel: NOTIFICATION_CHANNELS.EMAIL,
  }).select("+delivery.recipientEmail").lean();
  assert.equal(invalidNotification.delivery.recipientEmail, "not-an-email");
  assert.equal(invalidNotification.status, NOTIFICATION_STATUS.FAILED);
  assert.notEqual(invalidNotification.delivery.recipientEmail, "safe-current@example.test");
  assert.ok(invalidTransaction._id);
});

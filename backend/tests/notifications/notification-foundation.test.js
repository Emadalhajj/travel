import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUS,
  NOTIFICATION_TYPES,
} from "../../constants/notifications/notification-constants.js";
import { createNotificationServiceLayer } from "../../services/notifications/notification-service.js";
import { sendNotificationChannels } from "../../services/notifications/notification-channel-service.js";
import { sendSMS } from "../../services/notifications/sms-service.js";
import Notification from "../../models/notification-model.js";
import { validateStartupEnvironment } from "../../config/environment.js";

const createStore = () => {
  const rows = [];
  let sequence = 0;
  const asDocument = (payload) => ({
    _id: `notification-${++sequence}`,
    isDeleted: false,
    isRead: false,
    failedReason: "",
    ...payload,
    async save() {
      return this;
    },
  });
  const NotificationModel = {
    create: async (payload) => {
      if (
        payload.deduplicationKey &&
        rows.some((row) => row.deduplicationKey === payload.deduplicationKey)
      ) {
        const error = new Error("duplicate key");
        error.code = 11000;
        throw error;
      }
      const document = asDocument(payload);
      rows.push(document);
      return document;
    },
    findOne: async ({ deduplicationKey }) =>
      rows.find((row) => row.deduplicationKey === deduplicationKey) || null,
  };
  return { NotificationModel, rows };
};

const message = {
  user: "user-1",
  messageAr: "رسالة",
  messageEn: "Message",
  type: NOTIFICATION_TYPES.GENERAL,
};

let replicaSet;
let replicaSetAvailable = true;
let replicaSetReason = "";
const externalReplicaSetUrl = String(process.env.NOTIFICATION_TEST_MONGO_URL || "").trim();

before(async () => {
  try {
    if (externalReplicaSetUrl) {
      await mongoose.connect(externalReplicaSetUrl);
      return;
    }
    replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: "wiredTiger" },
      instance: { launchTimeout: 30000 },
    });
    await mongoose.connect(replicaSet.getUri("notification_delivery"));
  } catch (error) {
    replicaSetAvailable = false;
    replicaSetReason = `MongoDB Replica Set unavailable: ${error.message}`;
    await mongoose.disconnect().catch(() => {});
  }
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await replicaSet?.stop().catch(() => {});
});

const createDeferredStore = ({ failSentWrite = false } = {}) => {
  const row = {
    _id: "deferred-1",
    user: null,
    booking: null,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    status: NOTIFICATION_STATUS.PENDING,
    isDeleted: false,
    titleAr: "عنوان",
    titleEn: "Subject",
    messageAr: "رسالة",
    messageEn: "Message",
    delivery: { deferred: true, recipientEmail: "recipient@example.com", attemptCount: 0 },
  };
  const model = {
    findOneAndUpdate: async (filter, update) => {
      if (filter._id !== row._id || row.isDeleted) return null;
      if (filter.status && filter.status !== row.status) return null;
      if (filter["delivery.deferred"] && !row.delivery.deferred) return null;
      if (filter["delivery.claimedAt"] && String(filter["delivery.claimedAt"]) !== String(row.delivery.claimedAt)) return null;
      if (failSentWrite && update.$set?.status === NOTIFICATION_STATUS.SENT) return null;
      Object.entries(update.$set || {}).forEach(([key, value]) => {
        if (key.startsWith("delivery.")) row.delivery[key.slice(9)] = value;
        else row[key] = value;
      });
      Object.entries(update.$inc || {}).forEach(([key, value]) => {
        if (key.startsWith("delivery.")) row.delivery[key.slice(9)] = (row.delivery[key.slice(9)] || 0) + value;
        else row[key] = (row[key] || 0) + value;
      });
      Object.keys(update.$unset || {}).forEach((key) => { delete row[key]; });
      return row;
    },
  };
  return { row, model };
};

test("creates a sent database notification", async () => {
  const store = createStore();
  const service = createNotificationServiceLayer({ NotificationModel: store.NotificationModel });
  const notification = await service.createNotification({
    ...message,
    channel: NOTIFICATION_CHANNELS.DATABASE,
  });

  assert.equal(notification.status, NOTIFICATION_STATUS.SENT);
  assert.ok(notification.sentAt instanceof Date);
  assert.equal(store.rows.length, 1);
});

test("duplicate deduplication key returns one notification and sends once", async () => {
  const store = createStore();
  let deliveries = 0;
  const service = createNotificationServiceLayer({
    NotificationModel: store.NotificationModel,
    emailAdapter: async () => {
      deliveries += 1;
    },
  });
  const input = {
    ...message,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    recipient: { email: "recipient@example.com" },
    deduplicationKey: "event-1:email",
  };
  const first = await service.sendNotification(input);
  const second = await service.sendNotification(input);

  assert.equal(first._id, second._id);
  assert.equal(store.rows.length, 1);
  assert.equal(deliveries, 1);
});

test("failed external channel remains recorded without throwing", async () => {
  const store = createStore();
  const service = createNotificationServiceLayer({
    NotificationModel: store.NotificationModel,
    emailAdapter: async () => {
      throw new Error("provider unavailable");
    },
  });
  const notification = await service.sendNotification({
    ...message,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    recipient: { email: "recipient@example.com" },
  });

  assert.equal(notification.status, NOTIFICATION_STATUS.FAILED);
  assert.equal(notification.failedReason, "provider unavailable");
  assert.equal(store.rows.length, 1);
});

test("marks a notification as read", async () => {
  const store = createStore();
  const now = new Date("2026-11-01T10:00:00.000Z");
  const service = createNotificationServiceLayer({
    NotificationModel: store.NotificationModel,
    now: () => now,
  });
  const notification = await service.createNotification(message);
  await service.markNotificationAsRead({ notification });

  assert.equal(notification.isRead, true);
  assert.equal(notification.readAt, now);
});

test("notification controller scopes user operations to database and active records", async () => {
  const source = await readFile(
    new URL("../../controllers/notifications/notification-controller.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /channel:\s*NOTIFICATION_CHANNELS\.DATABASE/);
  assert.match(source, /isDeleted:\s*false/);
  assert.match(source, /getMyUnreadCount/);
  assert.match(source, /markAllAsRead/);
  assert.match(source, /select\("titleAr titleEn messageAr messageEn type status isRead readAt booking createdAt"\)/);
  assert.match(source, /select\("status channel type failedReason booking user createdBy createdAt retryClaimedAt"\)/);
  assert.match(source, /buildNotificationRetryPolicy/);
  assert.match(source, /_id:\s*notification\._id/);
  assert.match(source, /isRead:\s*notification\.isRead/);
  assert.match(source, /readAt:\s*notification\.readAt/);
  assert.equal(source.includes(".select(\"metadata"), false);
});

test("notification routes separate protected user access from admin operations", async () => {
  const source = await readFile(
    new URL("../../routes/notifications/notification-route.js", import.meta.url),
    "utf8",
  );

  assert.match(source, /get\("\/notifications\/my\/unread-count",\s*protect/);
  assert.match(source, /patch\("\/notifications\/my\/read-all",\s*protect/);
  assert.match(source, /get\("\/notifications\/my",\s*protect/);
  assert.match(source, /patch\("\/notifications\/:id\/read",\s*protect/);
  assert.match(source, /authorize\("admin",\s*"superAdmin"\),\s*getAllNotifications/);
  assert.match(source, /authorize\("admin",\s*"superAdmin"\),\s*retryNotification/);
});

test("initial external delivery owns a fresh claim until it finishes", async () => {
  const store = createStore();
  let releaseDelivery;
  const delivery = new Promise((resolve) => { releaseDelivery = resolve; });
  const service = createNotificationServiceLayer({
    NotificationModel: store.NotificationModel,
    emailAdapter: async () => delivery,
  });
  const sending = service.sendNotification({
    ...message,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    recipient: { email: "recipient@example.com" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(store.rows[0].retryClaimedAt instanceof Date);
  releaseDelivery();
  const notification = await sending;
  assert.equal(notification.status, NOTIFICATION_STATUS.SENT);
  assert.equal(notification.retryClaimedAt, null);
});

test("deferred email claim is atomic and sends only once across concurrent workers", async () => {
  const store = createDeferredStore();
  let deliveries = 0;
  const service = createNotificationServiceLayer({
    NotificationModel: store.model,
    emailAdapter: async () => { deliveries += 1; },
  });
  const results = await Promise.all([
    service.claimAndDeliverDeferredEmail({ notificationId: store.row._id }),
    service.claimAndDeliverDeferredEmail({ notificationId: store.row._id }),
  ]);
  assert.equal(deliveries, 1);
  assert.equal(results.filter((item) => item.status === "sent").length, 1);
  assert.equal(store.row.status, NOTIFICATION_STATUS.SENT);
});

test("ambiguous SMTP errors and a post-SMTP persistence failure stay sending", async () => {
  const timeoutStore = createDeferredStore();
  const timeoutService = createNotificationServiceLayer({
    NotificationModel: timeoutStore.model,
    emailAdapter: async () => { const error = new Error("socket timeout"); error.code = "ETIMEDOUT"; throw error; },
  });
  const timeoutResult = await timeoutService.claimAndDeliverDeferredEmail({ notificationId: timeoutStore.row._id });
  assert.equal(timeoutResult.status, "sending");
  assert.equal(timeoutStore.row.status, NOTIFICATION_STATUS.SENDING);

  const persistenceStore = createDeferredStore({ failSentWrite: true });
  let deliveries = 0;
  const persistenceService = createNotificationServiceLayer({
    NotificationModel: persistenceStore.model,
    emailAdapter: async () => { deliveries += 1; },
  });
  const first = await persistenceService.claimAndDeliverDeferredEmail({ notificationId: persistenceStore.row._id });
  const second = await persistenceService.claimAndDeliverDeferredEmail({ notificationId: persistenceStore.row._id });
  assert.equal(first.status, "sending");
  assert.equal(second.status, "skipped");
  assert.equal(deliveries, 1);
});

test("MongoDB Replica Set atomically claims a deferred notification once", async (t) => {
  if (!replicaSetAvailable) return t.skip(replicaSetReason);
  await Notification.init();
  await Notification.deleteMany({});
  const notification = await Notification.create({
    ...message,
    user: new mongoose.Types.ObjectId(),
    channel: NOTIFICATION_CHANNELS.EMAIL,
    status: NOTIFICATION_STATUS.PENDING,
    deduplicationKey: "replica-notification-claim",
    delivery: { deferred: true, recipientEmail: "recipient@example.com" },
  });
  let deliveries = 0;
  const recipients = [];
  const service = createNotificationServiceLayer({
    emailAdapter: async ({ to }) => {
      deliveries += 1;
      recipients.push(to);
    },
  });
  const publicProjection = await Notification.findById(notification._id).lean();
  assert.equal(publicProjection.delivery?.recipientEmail, undefined);
  const results = await Promise.all([
    service.claimAndDeliverDeferredEmail({ notificationId: notification._id }),
    service.claimAndDeliverDeferredEmail({ notificationId: notification._id }),
  ]);
  assert.equal(deliveries, 1);
  assert.deepEqual(recipients, ["recipient@example.com"]);
  assert.equal(results.filter((item) => item.status === "sent").length, 1);
  const saved = await Notification.findById(notification._id).select("+delivery.recipientEmail").lean();
  assert.equal(saved.status, NOTIFICATION_STATUS.SENT);
  assert.equal(saved.delivery.recipientEmail, "recipient@example.com");
  assert.equal(saved.delivery.attemptCount, 1);

  const callbackFirst = await service.createNotification({
    ...message,
    user: notification.user,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    deduplicationKey: "replica-callback-deduplication",
    delivery: { deferred: true, recipientEmail: "recipient@example.com" },
  });
  const callbackDuplicate = await service.createNotification({
    ...message,
    user: notification.user,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    deduplicationKey: "replica-callback-deduplication",
    delivery: { deferred: true, recipientEmail: "recipient@example.com" },
  });
  assert.equal(String(callbackFirst._id), String(callbackDuplicate._id));
  assert.equal(await Notification.countDocuments({ deduplicationKey: "replica-callback-deduplication" }), 1);

  const timeoutNotification = await Notification.create({
    ...message,
    user: notification.user,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    status: NOTIFICATION_STATUS.PENDING,
    deduplicationKey: "replica-ambiguous-delivery",
    delivery: { deferred: true, recipientEmail: "recipient@example.com" },
  });
  const timeoutService = createNotificationServiceLayer({
    emailAdapter: async () => {
      const error = new Error("socket timeout");
      error.code = "ETIMEDOUT";
      throw error;
    },
  });
  assert.equal(
    (await timeoutService.claimAndDeliverDeferredEmail({ notificationId: timeoutNotification._id })).status,
    "sending",
  );
  assert.equal(
    (await timeoutService.claimAndDeliverDeferredEmail({ notificationId: timeoutNotification._id })).status,
    "skipped",
  );
  const timeoutSaved = await Notification.findById(timeoutNotification._id)
    .select("+delivery.recipientEmail")
    .lean();
  assert.equal(timeoutSaved.status, NOTIFICATION_STATUS.SENDING);
  assert.equal(timeoutSaved.delivery.attemptCount, 1);

  const manuallyRetried = await Notification.create({
    ...message,
    user: notification.user,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    status: NOTIFICATION_STATUS.FAILED,
    deduplicationKey: "replica-manual-retry-snapshot",
    delivery: { deferred: true, recipientEmail: "original@example.com" },
  });
  const manualRecipients = [];
  const manualRetryService = createNotificationServiceLayer({
    UserModel: {
      findById: () => ({
        select: () => ({ lean: async () => ({ email: "changed@example.com" }) }),
      }),
    },
    emailAdapter: async ({ to }) => { manualRecipients.push(to); },
    auditAdapter: async () => {},
  });
  const manualResult = await manualRetryService.retryNotification({
    notificationId: manuallyRetried._id,
    requestedBy: new mongoose.Types.ObjectId(),
  });
  assert.equal(manualResult.status, NOTIFICATION_STATUS.SENT);
  assert.deepEqual(manualRecipients, ["original@example.com"]);
});

test("notification record persistence failure remains a best-effort side effect", async () => {
  const originalCreate = Notification.create;
  Notification.create = async () => {
    throw new Error("notification database unavailable");
  };
  try {
    const result = await sendNotificationChannels({
      payload: message,
      deduplicationBase: "domain:event:1",
      email: "customer@example.com",
      emailEnabled: false,
    });
    assert.deepEqual(result, { database: null });
  } finally {
    Notification.create = originalCreate;
  }
});

test("SMS placeholder cannot report a successful delivery", async () => {
  await assert.rejects(
    () => sendSMS({ to: "966500000000", message: "Message" }),
    ({ code }) => code === "SMS_PROVIDER_NOT_CONFIGURED",
  );
});

test("production startup requires complete email configuration when enabled", () => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      NODE_ENV: "production",
      DB_URL: "mongodb://database.test/app",
      DB_NAME: "app",
      JWT_SECRET: "secret",
      JWT_EXPIRES_IN: "1h",
      FRONTEND_URL: "https://frontend.test",
      VAT_CONFIGURATION_REVIEWED: "true",
      EMAIL_ENABLED: "true",
      SERVICE_DOCUMENT_STORAGE_MODE: "single-node",
      SERVICE_DOCUMENT_STORAGE_PATH: process.cwd(),
    });
    for (const key of ["EMAIL_HOST", "EMAIL_USER", "EMAIL_PASS", "EMAIL_FROM"] ) {
      delete process.env[key];
    }
    assert.throws(validateStartupEnvironment, /Email configuration is incomplete/);
    Object.assign(process.env, {
      EMAIL_HOST: "smtp.test",
      EMAIL_USER: "smtp-user",
      EMAIL_PASS: "smtp-pass",
      EMAIL_FROM: "no-reply@test.local",
    });
    assert.doesNotThrow(validateStartupEnvironment);
  } finally {
    process.env = original;
  }
});

test("disabled email and WhatsApp channels do not require credentials", () => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      NODE_ENV: "production",
      DB_URL: "mongodb://database.test/app",
      DB_NAME: "app",
      JWT_SECRET: "secret",
      JWT_EXPIRES_IN: "1h",
      FRONTEND_URL: "https://frontend.test",
      VAT_CONFIGURATION_REVIEWED: "true",
      EMAIL_ENABLED: "false",
      WHATSAPP_ENABLED: "false",
      SERVICE_DOCUMENT_STORAGE_MODE: "single-node",
      SERVICE_DOCUMENT_STORAGE_PATH: process.cwd(),
    });
    for (const key of [
      "EMAIL_HOST", "EMAIL_USER", "EMAIL_PASS", "EMAIL_FROM",
      "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID",
    ]) delete process.env[key];
    assert.doesNotThrow(validateStartupEnvironment);
  } finally {
    process.env = original;
  }
});

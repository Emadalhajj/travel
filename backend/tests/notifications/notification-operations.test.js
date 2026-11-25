import assert from "node:assert/strict";
import test from "node:test";

import { NOTIFICATION_CHANNELS, NOTIFICATION_STATUS } from "../../constants/notifications/notification-constants.js";
import {
  buildNotificationRetryPolicy,
  createNotificationServiceLayer,
} from "../../services/notifications/notification-service.js";

const document = (overrides = {}) => ({
  _id: "notification-1",
  user: "user-1",
  booking: "booking-1",
  channel: NOTIFICATION_CHANNELS.EMAIL,
  status: NOTIFICATION_STATUS.FAILED,
  titleAr: "عنوان",
  titleEn: "Subject",
  messageAr: "رسالة",
  messageEn: "Message",
  isDeleted: false,
  failedReason: "old failure",
  async save() { return this; },
  ...overrides,
});

const createRetryStore = (row) => ({
  countDocuments: async (filter) => filter,
  updateMany: async (filter, update) => ({ modifiedCount: 2, filter, update }),
  findOneAndUpdate: async (filter, update) => {
    const staleBefore = filter.$or?.find((item) => item.retryClaimedAt?.$lte)?.retryClaimedAt?.$lte;
    const sendingAcknowledged = filter.$or?.some((item) => item.status === NOTIFICATION_STATUS.SENDING);
    const retryable = row.status === NOTIFICATION_STATUS.FAILED || (
      row.status === NOTIFICATION_STATUS.PENDING &&
      (!row.retryClaimedAt || (staleBefore && row.retryClaimedAt <= staleBefore))
    ) || (row.status === NOTIFICATION_STATUS.SENDING && sendingAcknowledged);
    if (row.claimed || !retryable || row.isDeleted) return null;
    if (row.channel === NOTIFICATION_CHANNELS.DATABASE) return null;
    row.claimed = true;
    row.status = NOTIFICATION_STATUS.PENDING;
    row.retryClaimedAt = update.$set.retryClaimedAt;
    row.retryClaimedBy = update.$set.retryClaimedBy;
    row.retryAttempts = (row.retryAttempts || 0) + 1;
    return row;
  },
});

const readQuery = (value, onSelect = () => {}) => ({
  select(fields) {
    onSelect(fields);
    return this;
  },
  lean: async () => value,
});

test("unread count and mark all read target active database notifications only", async () => {
  const row = document();
  const model = createRetryStore(row);
  let countFilter;
  let updateFilter;
  model.countDocuments = async (filter) => { countFilter = filter; return 3; };
  model.updateMany = async (filter) => { updateFilter = filter; return { modifiedCount: 2 }; };
  const service = createNotificationServiceLayer({ NotificationModel: model, auditAdapter: async () => {} });

  assert.equal(await service.getUnreadCount({ userId: "user-1" }), 3);
  await service.markAllNotificationsAsRead({ userId: "user-1" });
  assert.deepEqual(countFilter, { user: "user-1", channel: "database", isRead: false, isDeleted: false });
  assert.deepEqual(updateFilter, countFilter);
});

test("retry resolves current user email and sends the existing record once", async () => {
  const row = document();
  const model = createRetryStore(row);
  const deliveries = [];
  const service = createNotificationServiceLayer({
    NotificationModel: model,
    UserModel: { findById: () => readQuery({ email: "current@example.com" }) },
    BookingModel: { findById: () => readQuery({ customer: { email: "guest@example.com" } }) },
    emailAdapter: async (payload) => deliveries.push(payload),
    auditAdapter: async () => {},
  });
  const result = await service.retryNotification({ notificationId: row._id });
  assert.equal(result.status, NOTIFICATION_STATUS.SENT);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].to, "current@example.com");
});

test("two concurrent retries claim once and send one email", async () => {
  const row = document();
  const model = createRetryStore(row);
  let deliveries = 0;
  const service = createNotificationServiceLayer({
    NotificationModel: model,
    UserModel: { findById: () => readQuery({ email: "user@example.com" }) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async () => { deliveries += 1; },
    auditAdapter: async () => {},
  });
  const results = await Promise.allSettled([
    service.retryNotification({ notificationId: row._id }),
    service.retryNotification({ notificationId: row._id }),
  ]);
  assert.equal(deliveries, 1);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
});

test("retry falls back to booking customer email", async () => {
  const row = document();
  let recipient;
  let userSelect;
  let bookingSelect;
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery({ email: "" }, (value) => { userSelect = value; }) },
    BookingModel: { findById: () => readQuery(
      { customer: { email: "guest@example.com" } },
      (value) => { bookingSelect = value; },
    ) },
    emailAdapter: async ({ to }) => { recipient = to; },
    auditAdapter: async () => {},
  });
  await service.retryNotification({ notificationId: row._id });
  assert.equal(recipient, "guest@example.com");
  assert.equal(userSelect, "email phone whatsapp");
  assert.equal(bookingSelect, "customer.email customer.phone customer.whatsapp");
});

test("retry does not read booking when the user has the required recipient", async () => {
  const row = document();
  let bookingReads = 0;
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery({ email: "user@example.com" }) },
    BookingModel: { findById: () => { bookingReads += 1; return readQuery(null); } },
    emailAdapter: async () => {},
    auditAdapter: async () => {},
  });
  await service.retryNotification({ notificationId: row._id });
  assert.equal(bookingReads, 0);
});

test("retry delivery failure returns the same record to failed", async () => {
  const row = document();
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery(null) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async ({ to }) => {
      if (!to) throw new Error("Email recipient is missing");
    },
    auditAdapter: async () => {},
  });
  const result = await service.retryNotification({ notificationId: row._id });
  assert.equal(result.status, NOTIFICATION_STATUS.FAILED);
  assert.equal(result.failedReason, "Email recipient is missing");
});

test("sent and database notifications cannot be retried", async () => {
  for (const row of [
    document({ status: NOTIFICATION_STATUS.SENT }),
    document({ channel: NOTIFICATION_CHANNELS.DATABASE }),
  ]) {
    const service = createNotificationServiceLayer({ NotificationModel: createRetryStore(row), auditAdapter: async () => {} });
    await assert.rejects(
      () => service.retryNotification({ notificationId: row._id }),
      ({ code }) => code === "NOTIFICATION_NOT_RETRYABLE",
    );
  }
});

test("an uncertain sending notification requires explicit administrator acknowledgement", async () => {
  const row = document({ status: NOTIFICATION_STATUS.SENDING });
  const auditRows = [];
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery({ email: "user@example.com" }) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async () => {},
    auditAdapter: async (entry) => auditRows.push(entry),
  });
  await assert.rejects(
    () => service.retryNotification({ notificationId: row._id, requestedBy: "admin-1" }),
    ({ code }) => code === "NOTIFICATION_NOT_RETRYABLE",
  );
  const result = await service.retryNotification({
    notificationId: row._id,
    requestedBy: "admin-1",
    acknowledgePriorDelivery: true,
  });
  assert.equal(result.status, NOTIFICATION_STATUS.SENT);
  assert.equal(auditRows[0].metadata.acknowledgedPriorDelivery, true);
});

test("fresh pending retry claim cannot be reclaimed", async () => {
  const now = new Date("2026-10-01T10:00:00.000Z");
  const row = document({
    status: NOTIFICATION_STATUS.PENDING,
    retryClaimedAt: new Date("2026-10-01T09:59:00.000Z"),
  });
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    now: () => now,
    retryLeaseMs: 5 * 60 * 1000,
    auditAdapter: async () => {},
  });
  await assert.rejects(
    () => service.retryNotification({ notificationId: row._id }),
    ({ code }) => code === "NOTIFICATION_NOT_RETRYABLE",
  );
});

test("expired pending retry claim is reclaimable after a crash", async () => {
  const now = new Date("2026-10-01T10:10:00.000Z");
  const row = document({
    status: NOTIFICATION_STATUS.PENDING,
    retryClaimedAt: new Date("2026-10-01T10:00:00.000Z"),
  });
  let deliveries = 0;
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery({ email: "user@example.com" }) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async () => { deliveries += 1; },
    now: () => now,
    retryLeaseMs: 5 * 60 * 1000,
    auditAdapter: async () => {},
  });
  const result = await service.retryNotification({ notificationId: row._id });
  assert.equal(deliveries, 1);
  assert.equal(result.status, NOTIFICATION_STATUS.SENT);
  assert.equal(result.retryClaimedAt, null);
});

test("retry audit records actor, channel and final result without message content", async () => {
  const row = document();
  let audit;
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery({ email: "user@example.com" }) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async () => {},
    auditAdapter: async (payload) => { audit = payload; },
  });
  await service.retryNotification({ notificationId: row._id, requestedBy: "admin-1" });
  assert.equal(audit.req.user._id, "admin-1");
  assert.equal(audit.after.channel, NOTIFICATION_CHANNELS.EMAIL);
  assert.equal(audit.after.status, NOTIFICATION_STATUS.SENT);
  assert.equal(audit.metadata.result, NOTIFICATION_STATUS.SENT);
  assert.equal("messageAr" in audit.after, false);
});

test("failed retry audit records the outcome without notification or provider payloads", async () => {
  const row = document();
  let audit;
  const service = createNotificationServiceLayer({
    NotificationModel: createRetryStore(row),
    UserModel: { findById: () => readQuery(null) },
    BookingModel: { findById: () => readQuery(null) },
    emailAdapter: async () => { throw new Error("provider rejected delivery"); },
    auditAdapter: async (payload) => { audit = payload; },
  });

  const result = await service.retryNotification({
    notificationId: row._id,
    requestedBy: "admin-1",
  });

  assert.equal(result.status, NOTIFICATION_STATUS.FAILED);
  assert.equal(audit.metadata.result, NOTIFICATION_STATUS.FAILED);
  assert.deepEqual(Object.keys(audit.after).sort(), ["channel", "retryAttempts", "status"]);
  assert.equal(JSON.stringify(audit).includes("provider rejected delivery"), false);
  assert.equal(JSON.stringify(audit).includes("رسالة"), false);
});

test("retry projection uses the same lease policy without exposing claim internals", () => {
  const now = new Date("2026-10-01T10:00:00.000Z");
  assert.deepEqual(
    buildNotificationRetryPolicy({ status: NOTIFICATION_STATUS.FAILED, now }),
    { retryEligible: true, retryAvailableAt: null },
  );
  const fresh = buildNotificationRetryPolicy({
    status: NOTIFICATION_STATUS.PENDING,
    retryClaimedAt: new Date("2026-10-01T09:59:00.000Z"),
    now,
  });
  assert.equal(fresh.retryEligible, false);
  assert.equal(fresh.retryAvailableAt.toISOString(), "2026-10-01T10:04:00.000Z");
  assert.deepEqual(
    buildNotificationRetryPolicy({
      status: NOTIFICATION_STATUS.PENDING,
      retryClaimedAt: new Date("2026-10-01T09:50:00.000Z"),
      now,
    }),
    { retryEligible: true, retryAvailableAt: null },
  );
});

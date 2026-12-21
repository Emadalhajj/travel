import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Booking from "../../models/booking/booking-model.js";
import User from "../../models/user-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import reportRoute from "../../routes/reports/report-route.js";
import notificationRoute from "../../routes/notifications/notification-route.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Notification from "../../models/notification-model.js";
import { notifyPaymentMonitoringCases } from "../../services/notifications/payment-notification-service.js";
import { runPaymentRecoveryJob } from "../../jobs/payment-recovery-job.js";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";

test("reconciliation report requires admin and writes a scoped audit entry", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  const originalSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = "isolated-test-secret-for-reconciliation";
  let server;
  try {
    await mongoose.connect(repl.getUri(), { dbName: `fx_reconciliation_http_${Date.now()}_${process.pid}` });
    const admin = new mongoose.Types.ObjectId(); const customer = new mongoose.Types.ObjectId(); const bookingId = new mongoose.Types.ObjectId();
    await User.collection.insertMany([{ _id: admin, role: "admin", isActive: true }, { _id: customer, role: "user", isActive: true }]);
    await Booking.collection.insertOne({ _id: bookingId, user: customer, isDeleted: false, paymentStatus: "pending", pricing: { currency: "SAR", total: 100 }, componentPricingSnapshots: [] });
    const app = express(); app.use(reportRoute); app.use(notificationRoute); app.use(errorHandler);
    server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
    const url = `http://127.0.0.1:${server.address().port}/reports/payments?reconciliationBookingId=${bookingId}`;
    const request = (id) => fetch(url, { headers: { authorization: `Bearer ${jwt.sign({ userId: String(id) }, process.env.JWT_SECRET)}` } });
    assert.equal((await request(customer)).status, 403);
    const response = await request(admin); assert.equal(response.status, 200);
    assert.equal((await response.json()).data.bookingId, String(bookingId));
    const log = await AuditLog.findOne({ action: "financial_reconciliation_viewed", entityId: bookingId }).lean();
    assert.ok(log); assert.equal(String(log.user), String(admin));
    await Notification.syncIndexes();
    await PaymentCurrencySettings.create({ _id: "global", enabledCurrencies: ["SAR"], defaultCurrency: "SAR" });
    const txId = new mongoose.Types.ObjectId();
    await PaymentTransaction.collection.insertOne({ _id: txId, status: "pending", currency: "SAR", amount: 10, providerCode: "HYPERPAY", checkoutId: "test-only", providerVerification: { status: "UNKNOWN", checkedAt: new Date() }, createdAt: new Date(Date.now() - 600000), isDeleted: false });
    const draftId = new mongoose.Types.ObjectId(); const capturedId = new mongoose.Types.ObjectId();
    const capture = { type: "CAPTURE", amount: 10, currency: "SAR", operationKey: "capture", evidenceSource: "PROVIDER", providerReference: "test-only", occurredAt: new Date() };
    await PaymentTransaction.collection.insertMany([capturedId, new mongoose.Types.ObjectId()].map((_id) => ({ _id, draftBooking: draftId, status: "captured", currency: "SAR", amount: 10, providerCode: "HYPERPAY", financialEvents: [capture], financialOperation: { type: "REFUND", status: "UNKNOWN", amount: 1, currency: "SAR" }, createdAt: new Date(Date.now() - 600000), isDeleted: false })));
    const monitorUrl = `http://127.0.0.1:${server.address().port}/reports/payments?monitoring=true`;
    const monitorRequest = (id) => fetch(monitorUrl, { headers: { authorization: `Bearer ${jwt.sign({ userId: String(id) }, process.env.JWT_SECRET)}` } });
    assert.equal((await monitorRequest(customer)).status, 403);
    const monitoring = (await (await monitorRequest(admin)).json()).data;
    assert.ok(monitoring.cases.some((item) => item.transactionId === String(txId) && item.codes.includes("PAYMENT_OUTCOME_UNKNOWN")));
    assert.ok(monitoring.cases.some((item) => item.transactionId === String(capturedId) && ["CONFIRMED_CAPTURE_WITHOUT_BOOKING", "MULTIPLE_CONFIRMED_CAPTURES", "REFUND_OUTCOME_UNKNOWN"].every((code) => item.codes.includes(code))));
    const create = Notification.create; const previousMonitoringFlag = process.env.PAYMENT_MONITORING_ENABLED;
    try {
      process.env.PAYMENT_MONITORING_ENABLED = "true";
      Notification.create = async () => { throw new Error("simulated notification write failure"); };
      await assert.rejects(runPaymentRecoveryJob({ runRecovery: async () => ({}) }));
      Notification.create = create;
      const retried = await runPaymentRecoveryJob({ runRecovery: async () => ({}) });
      assert.ok(retried.paymentMonitoring.cases >= 3);
    } finally { Notification.create = create; if (previousMonitoringFlag === undefined) delete process.env.PAYMENT_MONITORING_ENABLED; else process.env.PAYMENT_MONITORING_ENABLED = previousMonitoringFlag; }
    await Promise.all([notifyPaymentMonitoringCases(monitoring.cases), notifyPaymentMonitoringCases(monitoring.cases)]);
    const delivered = await Notification.find({ user: admin, "metadata.paymentTransactionId": String(txId), "metadata.code": "PAYMENT_OUTCOME_UNKNOWN" }).lean();
    assert.equal(delivered.length, 1); assert.equal(delivered[0].status, "sent");
    const myNotifications = (id) => fetch(`http://127.0.0.1:${server.address().port}/notifications/my`, { headers: { authorization: `Bearer ${jwt.sign({ userId: String(id) }, process.env.JWT_SECRET)}` } });
    const adminInbox = (await (await myNotifications(admin)).json()).data;
    assert.ok(adminInbox.some((item) => String(item._id) === String(delivered[0]._id)));
    assert.equal((await (await myNotifications(customer)).json()).data.length, 0);
    assert.ok(await AuditLog.findOne({ action: "financial_reconciliation_viewed", "metadata.scope": "payment_monitoring" }));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret;
    await mongoose.disconnect(); await repl.stop();
  }
});

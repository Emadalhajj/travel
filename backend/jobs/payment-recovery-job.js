import { runPaymentRecoveryService } from "../services/payment/payment-recovery-service.js";
import { getPaymentMonitoringReportService } from "../services/reports/report-service.js";
import { notifyPaymentMonitoringCases } from "../services/notifications/payment-notification-service.js";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import PaymentCurrencySettings from "../models/payments/payment-currency-settings-model.js";

// The existing global payment-settings row is the shared lease record. Server
// time avoids depending on the clocks of different application instances.
const leaseAvailable = { $expr: { $lte: [{ $ifNull: ["$monitoringLease.expiresAt", new Date(0)] }, "$$NOW"] } };
const leaseCurrent = (owner) => ({ _id: "global", "monitoringLease.owner": owner,
  $expr: { $gt: ["$monitoringLease.expiresAt", "$$NOW"] } });
const expiryUpdate = (owner, leaseMs) => [{ $set: { "monitoringLease.owner": owner,
  "monitoringLease.expiresAt": { $dateAdd: { startDate: "$$NOW", unit: "millisecond", amount: leaseMs } } } }];

export const acquirePaymentMonitoringLease = async ({ leaseMs = 30000 } = {}) => {
  const collection = PaymentCurrencySettings.collection;
  const owner = randomUUID();
  const row = await collection.findOneAndUpdate({ _id: "global", ...leaseAvailable }, expiryUpdate(owner, leaseMs),
    { returnDocument: "after", writeConcern: { w: "majority" } });
  if (!(row?.value ?? row)?._id) {
    if (!await collection.findOne({ _id: "global" }, { projection: { _id: 1 } })) throw new Error("Payment currency settings required for monitoring lease");
    return null;
  }
  let lost = false; let renewing = null;
  const assertOwned = async () => {
    if (lost || !await collection.findOne(leaseCurrent(owner), { projection: { _id: 1 } })) {
      lost = true; throw new Error("Payment monitoring lease lost");
    }
  };
  const renew = async () => {
    try {
      const result = await collection.updateOne(leaseCurrent(owner), expiryUpdate(owner, leaseMs), { writeConcern: { w: "majority" } });
      if (!result.matchedCount) lost = true;
    } catch { lost = true; }
  };
  const interval = setInterval(() => { if (!renewing && !lost) renewing = renew().finally(() => { renewing = null; }); }, Math.max(100, Math.floor(leaseMs / 3)));
  interval.unref?.();
  const withFence = async (work) => {
    await assertOwned();
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const fence = await collection.updateOne(leaseCurrent(owner), { $inc: { "monitoringLease.fence": 1 } }, { session });
        if (!fence.matchedCount || lost) throw new Error("Payment monitoring lease lost");
        await work(session);
        const stillOwned = await collection.updateOne(leaseCurrent(owner), expiryUpdate(owner, leaseMs), { session });
        if (!stillOwned.matchedCount || lost) throw new Error("Payment monitoring lease lost");
      }, { writeConcern: { w: "majority" } });
    } finally { await session.endSession(); }
  };
  const release = async () => {
    clearInterval(interval);
    if (renewing) await renewing;
    await collection.updateOne({ _id: "global", "monitoringLease.owner": owner }, { $set: { "monitoringLease.owner": "", "monitoringLease.expiresAt": null } }, { writeConcern: { w: "majority" } });
  };
  return { owner, assertOwned, withFence, release };
};

// Entry point for an external cron/scheduler. Scheduling is intentionally not
// started here so importing the application never creates a parallel timer.
let monitoringCursor = null;
export const runPaymentRecoveryJob = async ({ now = new Date(), limit = 100,
  runRecovery = runPaymentRecoveryService, monitorPage = getPaymentMonitoringReportService,
  notifyMonitoring = notifyPaymentMonitoringCases, leaseMs = 30000 } = {}) => {
  const result = await runRecovery({ recoveryNow: now, limit });
  if (process.env.PAYMENT_MONITORING_ENABLED === "true") {
    const lease = await acquirePaymentMonitoringLease({ leaseMs });
    if (!lease) { result.paymentMonitoring = { skipped: true, reason: "lease_held" }; return result; }
    try {
      const page = await monitorPage({ cursor: monitoringCursor, limit, now, assertLease: lease.assertOwned });
      await lease.assertOwned();
      const delivery = await notifyMonitoring(page.cases, { withFence: lease.withFence });
      await lease.assertOwned();
      monitoringCursor = page.nextCursor;
      result.paymentMonitoring = { scanned: page.scanned, ...delivery };
    } finally { await lease.release(); }
  }
  return result;
};

export const createPaymentRecoveryJobRunner = ({
  runJob = runPaymentRecoveryJob,
  onSkipped = () => {},
} = {}) => {
  let activeRun = null;

  const run = (options) => {
    if (activeRun) {
      onSkipped();
      return Promise.resolve({ skipped: true, reason: "overlap" });
    }

    activeRun = Promise.resolve().then(() => runJob(options));
    return activeRun.finally(() => {
      activeRun = null;
    });
  };

  const waitForIdle = () => activeRun?.catch(() => undefined) || Promise.resolve();

  return { run, waitForIdle, isRunning: () => Boolean(activeRun) };
};

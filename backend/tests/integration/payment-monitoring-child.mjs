import mongoose from "mongoose";
import { acquirePaymentMonitoringLease } from "../../jobs/payment-recovery-job.js";

await mongoose.connect(process.env.MONITOR_TEST_URI, { dbName: process.env.MONITOR_TEST_DB, serverSelectionTimeoutMS: 1200 });
const lease = await acquirePaymentMonitoringLease({ leaseMs: 1500 });
process.send({ event: lease ? "acquired" : "busy" });
if (!lease) { await mongoose.disconnect(); process.exit(0); }
process.on("message", async (message) => {
  try {
    if (message === "fence") {
      await lease.withFence(async (session) => mongoose.connection.db.collection("test_monitor_marks").insertOne({ marker: "valid" }, { session }));
      process.send({ event: "fenced" });
    } else if (message === "expired-work") {
      await lease.withFence(async (session) => {
        await mongoose.connection.db.collection("test_monitor_marks").insertOne({ marker: "expired" }, { session });
        await new Promise((resolve) => setTimeout(resolve, 2200));
      });
      process.send({ event: "fenced" });
    } else if (message === "disconnect") {
      await mongoose.disconnect(); process.send({ event: "disconnected" });
    } else if (message === "reconnect") {
      await mongoose.connect(process.env.MONITOR_TEST_URI, { dbName: process.env.MONITOR_TEST_DB, serverSelectionTimeoutMS: 1200 });
      process.send({ event: "reconnected" });
    } else if (message === "release") {
      await lease.release(); await mongoose.disconnect(); process.send({ event: "released" }, () => process.exit(0));
    }
  } catch { process.send({ event: "lost" }); }
});

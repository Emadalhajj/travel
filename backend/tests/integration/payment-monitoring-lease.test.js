import assert from "node:assert/strict";
import test from "node:test";
import { fork } from "node:child_process";
import { once } from "node:events";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";

test("two processes, lease renewal, crash takeover and fencing after lost connection", { timeout: 90000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  const db = `monitor_lease_test_${Date.now()}_${process.pid}`; const uri = repl.getUri(); const children = [];
  const launch = async () => {
    const child = fork(new URL("./payment-monitoring-child.mjs", import.meta.url), [], { env: { ...process.env, MONITOR_TEST_URI: uri, MONITOR_TEST_DB: db }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
    children.push(child); const [message] = await once(child, "message"); return { child, event: message.event };
  };
  const send = async (child, value) => { const reply = once(child, "message"); child.send(value); return (await reply)[0].event; };
  try {
    await mongoose.connect(uri, { dbName: db });
    await PaymentCurrencySettings.create({ _id: "global", enabledCurrencies: ["SAR"], defaultCurrency: "SAR" });
    const first = await launch(); assert.equal(first.event, "acquired");
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const second = await launch(); assert.equal(second.event, "busy");
    first.child.kill("SIGKILL"); await once(first.child, "exit");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const third = await launch(); assert.equal(third.event, "acquired");
    assert.equal(await send(third.child, "disconnect"), "disconnected");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const fourth = await launch(); assert.equal(fourth.event, "acquired");
    assert.equal(await send(third.child, "reconnect"), "reconnected");
    assert.equal(await send(third.child, "fence"), "lost");
    assert.equal(await mongoose.connection.db.collection("test_monitor_marks").countDocuments(), 0);
    assert.equal(await send(fourth.child, "fence"), "fenced");
    assert.equal(await send(fourth.child, "expired-work"), "lost");
    assert.equal(await mongoose.connection.db.collection("test_monitor_marks").countDocuments({ marker: "expired" }), 0);
    assert.equal(await send(fourth.child, "release"), "released");
    const fifth = await launch(); assert.equal(fifth.event, "acquired");
    await repl.stop({ doCleanup: false });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await repl.start();
    const sixth = await launch(); assert.equal(sixth.event, "acquired");
    assert.equal(await send(fifth.child, "fence"), "lost");
    assert.equal(await send(sixth.child, "release"), "released");
  } finally {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
    await mongoose.disconnect(); await repl.stop();
  }
});

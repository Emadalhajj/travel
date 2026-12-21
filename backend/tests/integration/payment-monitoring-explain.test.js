import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";

test("monitoring scan explain on 20000 synthetic rows", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(repl.getUri(), { dbName: `test_monitor_explain_${Date.now()}_${process.pid}` });
    const old = new Date(Date.now() - 600000), recent = new Date();
    for (let batch = 0; batch < 20; batch++) {
      await PaymentTransaction.collection.insertMany(Array.from({ length: 1000 }, (_, i) => ({ isDeleted: i % 20 === 0, paymentGroupKey: i % 10 === 0 ? "test-group" : null, createdAt: i % 5 === 0 ? recent : old })));
    }
    const query = { isDeleted: { $ne: true }, createdAt: { $lte: new Date(Date.now() - 300000) }, $or: [{ paymentGroupKey: null }, { paymentGroupKey: "" }, { paymentGroupKey: { $exists: false } }] };
    const plan = await PaymentTransaction.find(query).sort({ _id: 1 }).limit(100).explain("executionStats");
    assert.equal(plan.executionStats.nReturned, 100);
    t.diagnostic(`syntheticRows=20000 returned=${plan.executionStats.nReturned} keys=${plan.executionStats.totalKeysExamined} docs=${plan.executionStats.totalDocsExamined} timeMs=${plan.executionStats.executionTimeMillis}`);
    assert.ok(plan.executionStats.totalDocsExamined < 20000);
  } finally { await mongoose.disconnect(); await repl.stop(); }
});

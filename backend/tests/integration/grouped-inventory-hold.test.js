import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { createInventoryHoldServiceLayer } from "../../services/booking/inventory-hold-service.js";

test("grouped inventory hold remains draft-scoped and expires without deleting captured evidence", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(replica.getUri(), { dbName: `tr_test_group_hold_${Date.now()}_${process.pid}` });
    await Promise.all([Inventory.init(), InventoryHold.init()]);
    const draft = new mongoose.Types.ObjectId();
    const item = new mongoose.Types.ObjectId();
    const date = new Date(2035, 0, 1);
    await Inventory.create({ inventoryType: "roomType", itemId: item, date, total: 2, reserved: 0, available: 2, isActive: true });
    let clock = new Date("2034-01-01T00:00:00Z");
    const service = createInventoryHoldServiceLayer({ now: () => clock });
    const params = { idempotencyKey: "group-hold-test", draftBooking: draft, paymentGroupKey: "group-1", expiresAt: new Date("2034-01-01T00:10:00Z"), inventoryReservations: [{ inventoryType: "roomType", reservationMode: "PERIOD", itemId: item, startDate: date, endDate: new Date(2035, 0, 2), quantity: 1 }] };
    const hold = await service.createInventoryHoldService(params);
    assert.equal(String((await service.createInventoryHoldService(params))._id), String(hold._id));
    assert.equal(String((await service.getInventoryHoldForCommitService({ holdId: hold._id, draftBooking: draft, paymentGroupKey: "group-1" }))._id), String(hold._id));
    await assert.rejects(() => service.getInventoryHoldForCommitService({ holdId: hold._id, draftBooking: draft, paymentGroupKey: "wrong" }), ({ code }) => code === "PAYMENT_HOLD_MISMATCH");
    const paid = await PaymentTransaction.create({ draftBooking: draft, paymentGroupKey: "group-1", methodCode: "CARD", amount: 100, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: 100, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    clock = new Date("2034-01-01T00:11:00Z");
    await assert.rejects(() => service.getInventoryHoldForCommitService({ holdId: hold._id, draftBooking: draft, paymentGroupKey: "group-1" }), ({ code }) => code === "PAYMENT_HOLD_MISMATCH");
    await service.expireInventoryHoldsService();
    assert.equal((await Inventory.findOne({ itemId: item })).reserved, 0);
    assert.equal((await PaymentTransaction.findById(paid._id).select("+financialEvents")).financialEvents.length, 1);
    await assert.rejects(() => service.createInventoryHoldService({ ...params, rejectExpiredReuse: true, expiresAt: new Date("2034-01-01T00:20:00Z") }), ({ code }) => code === "PAYMENT_HOLD_MISMATCH");
  } finally {
    await mongoose.disconnect();
    await replica.stop();
  }
});

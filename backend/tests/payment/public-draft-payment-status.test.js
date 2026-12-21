import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { getPublicDraftPaymentStatusService } from "../../services/payment/paymentTransaction-service.js";

test("draft payment status enforces ownership and selects the blocking or latest attempt", { timeout: 90000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY && !process.env.ATLAS_TEST_URI) return t.skip("Set TEST_MONGOD_BINARY or ATLAS_TEST_URI");
  const replica = process.env.ATLAS_TEST_URI ? null : await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  await mongoose.connect(process.env.ATLAS_TEST_URI || replica.getUri(), { dbName: `tr_test_public_status_${Date.now()}` });
  try {
    const user = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const draft = new mongoose.Types.ObjectId();
    await DraftBooking.collection.insertOne({ _id: draft, user, isDeleted: false });
    const first = new mongoose.Types.ObjectId();
    const second = new mongoose.Types.ObjectId();
    await PaymentTransaction.collection.insertMany([
      { _id: first, draftBooking: draft, user, status: "authorized", methodCode: "CARD", amount: 100, currency: "SAR", isDeleted: false, createdAt: new Date(1), updatedAt: new Date(1) },
      { _id: second, draftBooking: draft, user, status: "failed", methodCode: "CARD", amount: 100, currency: "SAR", isDeleted: false, createdAt: new Date(2), updatedAt: new Date(2) },
    ]);
    await assert.rejects(getPublicDraftPaymentStatusService({ draftId: draft, userId: other }), { code: "DRAFT_BOOKING_UNAVAILABLE" });
    for (const status of ["AUTHORIZED", "PAID_PENDING_BOOKING", "PENDING_PROOF", "PENDING_APPROVAL"]) {
      await PaymentTransaction.collection.updateOne({ _id: first }, { $set: { status: status.toLowerCase() } });
      const result = await getPublicDraftPaymentStatusService({ draftId: draft, userId: user });
      assert.equal(String(result.transactionId), String(first));
      assert.equal(result.status, status);
      assert.equal(result.amount, 100);
      assert.equal(result.metadata, undefined);
    }
    for (const status of ["failed", "cancelled"]) {
      await PaymentTransaction.collection.updateOne({ _id: first }, { $set: { status: "failed" } });
      await PaymentTransaction.collection.updateOne({ _id: second }, { $set: { status } });
      const result = await getPublicDraftPaymentStatusService({ draftId: draft, userId: user });
      assert.equal(String(result.transactionId), String(second));
      assert.equal(result.status, status.toUpperCase());
    }
    await PaymentTransaction.collection.updateOne({ _id: first }, { $set: { user: other, status: "authorized" } });
    await assert.rejects(getPublicDraftPaymentStatusService({ draftId: draft, userId: user }), { code: "PAYMENT_TRANSACTION_NOT_FOUND" });
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (replica) await replica.stop();
  }
});

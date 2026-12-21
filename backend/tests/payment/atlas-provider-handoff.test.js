import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import { createPaymentTransactionService, markProviderHandoffStartedService } from "../../services/payment/paymentTransaction-service.js";

test("Atlas concurrently claims provider handoff only once", async (t) => {
  const uri = process.env.ATLAS_TEST_URI;
  if (!uri) return t.skip("Set ATLAS_TEST_URI to the Atlas test connection");
  const dbName = process.env.ATLAS_TEST_DB || `tr_test_handoff_${Date.now()}`;
  assert.ok(dbName.startsWith("tr_test_"));
  await mongoose.connect(uri, { dbName });
  try {
    assert.equal(mongoose.connection.name, dbName);
    const id = new mongoose.Types.ObjectId();
    await PaymentTransaction.collection.insertOne({ _id: id, providerHandoffStartedAt: null });
    const results = await Promise.all([
      markProviderHandoffStartedService({ transactionId: id }),
      markProviderHandoffStartedService({ transactionId: id }),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await markProviderHandoffStartedService({ transactionId: id }), null);
  } finally {
    await mongoose.disconnect();
  }
});

test("Atlas rolls back draft price and payment transaction on failure before commit", async (t) => {
  const uri = process.env.ATLAS_TEST_URI;
  if (!uri) return t.skip("Set ATLAS_TEST_URI to the Atlas test connection");
  const dbName = process.env.ATLAS_TEST_DB || `tr_test_rollback_${Date.now()}`;
  assert.ok(dbName.startsWith("tr_test_"));
  await mongoose.connect(uri, { dbName });
  const session = await mongoose.startSession();
  try {
    assert.equal(mongoose.connection.name, dbName);
    const draftId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    await DraftBooking.collection.insertOne({ _id: draftId, user: userId, pricing: { total: 100, couponCandidate: { code: "FIRST" }, coupon: null }, __v: 0 });
    if (!await PaymentMethod.exists({ code: "MADA", isDeleted: false })) await PaymentMethod.collection.insertOne({ code: "MADA", nameAr: "اختبار", nameEn: "Test", isActive: true, isDeleted: false });
    await assert.rejects(session.withTransaction(async () => {
      await DraftBooking.collection.updateOne({ _id: draftId, __v: 0 }, { $set: { "pricing.total": 200, "pricing.couponCandidate.code": "SECOND" }, $inc: { __v: 1 } }, { session });
      await createPaymentTransactionService({ draftBooking: draftId, user: userId, paymentMethodCode: "MADA", amount: 200, currency: "SAR", paymentReference: "test-reference", session });
      throw new Error("intentional failure before commit");
    }), /intentional failure before commit/);
    const stored = await DraftBooking.collection.findOne({ _id: draftId });
    assert.equal(stored.pricing.total, 100);
    assert.equal(stored.pricing.couponCandidate.code, "FIRST");
    assert.equal(stored.pricing.coupon, null);
    assert.equal(await PaymentTransaction.countDocuments({ draftBooking: draftId }), 0);
  } finally {
    await session.endSession();
    await mongoose.disconnect();
  }
});

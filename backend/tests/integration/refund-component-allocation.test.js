import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { appendConfirmedFinancialEvent } from "../../services/payment/payment-financial-event-service.js";
import { createFinancialOperationClaim } from "../../services/payment/payment-transaction-admin-service.js";

test("component evidence persists once, rejects conflicting replay and cannot exceed capture", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY is required");
  const repl = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  try {
    await mongoose.connect(repl.getUri(), { dbName: `test_refund_alloc_${Date.now()}_${process.pid}` });
    const transaction = await PaymentTransaction.create({ draftBooking: new mongoose.Types.ObjectId(), methodCode: "CARD", amount: 10, currency: "SAR", status: "captured", financialEvents: [{ operationKey: "capture", type: "CAPTURE", amount: 10, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER" }] });
    const event = { transactionId: transaction._id, operationKey: "refund-1", type: "REFUND", amount: 4, currency: "SAR", occurredAt: new Date(), evidenceSource: "PROVIDER", providerReference: "provider-refund", componentAllocations: [{ sourceType: "HOTEL", sourceId: "hotel", amount: 1, currency: "SAR" }, { sourceType: "TRIP", sourceId: "trip", amount: 3, currency: "SAR" }] };
    const claim = await createFinancialOperationClaim()({ transaction, type: "REFUND", amount: event.amount, operationKey: event.operationKey, componentAllocations: event.componentAllocations });
    assert.equal(claim.transaction.financialOperation.componentAllocations[1].amount, 3);
    await assert.rejects(() => createFinancialOperationClaim()({ transaction, type: "REFUND", amount: event.amount, operationKey: event.operationKey, componentAllocations: [{ ...event.componentAllocations[0], amount: 2 }, { ...event.componentAllocations[1], amount: 2 }] }), ({ code }) => code === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT");
    await Promise.all([appendConfirmedFinancialEvent(event), appendConfirmedFinancialEvent(event)]);
    const saved = await PaymentTransaction.findById(transaction._id).select("+financialEvents");
    const refunds = saved.financialEvents.filter((item) => item.type === "REFUND");
    assert.equal(refunds.length, 1); assert.equal(refunds[0].componentAllocations[1].amount, 3);
    await assert.rejects(() => appendConfirmedFinancialEvent({ ...event, componentAllocations: [{ ...event.componentAllocations[0], amount: 2 }, { ...event.componentAllocations[1], amount: 2 }] }), ({ code }) => code === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT");
    await assert.rejects(() => appendConfirmedFinancialEvent({ ...event, operationKey: "refund-2", amount: 7, componentAllocations: [{ ...event.componentAllocations[0], amount: 7 }] }), ({ code }) => code === "PAYMENT_REFUND_EXCEEDS_CAPTURED");
  } finally { await mongoose.disconnect(); await repl.stop(); }
});

import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import mongoose from "mongoose";

import AuditLog from "../../models/audit/audit-log-model.js";
import Inventory from "../../models/inventory-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Coupon from "../../models/pricing/coupon-model.js";
import User from "../../models/user-model.js";
import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  normalizeInventoryDate,
  reserveSingleInventory,
} from "../../services/booking/inventory-service.js";
import {
  claimDraftCoupon,
} from "../../services/pricing/coupon-service.js";
import {
  createPaymentTransactionService,
} from "../../services/payment/paymentTransaction-service.js";
import {
  reserveCreditForTransactionService,
} from "../../services/payment/credit-account-service.js";
import {
  buildCreditRequest,
} from "../../services/payment/credit-request-policy.js";

const databaseUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
let available = Boolean(databaseUrl);
let unavailableReason = "CREDIT_SESSION_TEST_MONGO_URL is required for this real Replica Set test";

before(async () => {
  if (!available) return;
  try {
    await mongoose.connect(databaseUrl);
    await mongoose.connection.dropDatabase();
    await Promise.all([
      Inventory.init(),
      Coupon.init(),
      PaymentMethod.init(),
      PaymentTransaction.init(),
      AuditLog.init(),
      User.init(),
    ]);
  } catch (error) {
    available = false;
    unavailableReason = error?.message || "Replica Set connection failed";
    await mongoose.disconnect().catch(() => {});
  }
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
});

const dbTest = (name, run) => test(name, async (t) => {
  if (!available) return t.skip(unavailableReason);
  await run(t);
});

dbTest("external session rolls back inventory and prevents concurrent overselling", async () => {
  await Inventory.deleteMany({});
  const itemId = new mongoose.Types.ObjectId();
  const date = normalizeInventoryDate("2026-12-15");
  await Inventory.create({
    inventoryType: "tripDeparture",
    itemId,
    date,
    total: 1,
    reserved: 0,
    blocked: 0,
    available: 1,
  });

  const aborted = await mongoose.startSession();
  try {
    await assert.rejects(aborted.withTransaction(async () => {
      await reserveSingleInventory({
        Inventory,
        inventoryType: "tripDeparture",
        itemId,
        date,
        requested: 1,
        defaultTotal: 1,
        session: aborted,
      });
      throw new Error("intentional rollback");
    }));
  } finally {
    await aborted.endSession();
  }

  assert.equal((await Inventory.findOne({ itemId }).lean()).reserved, 0);

  const reserveOnce = async () => {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => reserveSingleInventory({
        Inventory,
        inventoryType: "tripDeparture",
        itemId,
        date,
        requested: 1,
        defaultTotal: 1,
        session,
      }));
    } finally {
      await session.endSession();
    }
  };

  const outcomes = await Promise.allSettled([reserveOnce(), reserveOnce()]);
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(({ status }) => status === "rejected").length, 1);
  const stored = await Inventory.findOne({ itemId }).lean();
  assert.equal(stored.reserved, 1);
  assert.equal(stored.available, 0);
});

dbTest("coupon claims and payment transaction audits share the caller transaction", async () => {
  await Promise.all([
    Coupon.deleteMany({}),
    PaymentMethod.deleteMany({}),
    PaymentTransaction.deleteMany({}),
    AuditLog.deleteMany({}),
  ]);
  const coupon = await Coupon.create({
    code: "CREDIT-SESSION",
    discountType: "PERCENTAGE",
    value: 10,
    usageLimit: 1,
    perCustomerLimit: 1,
  });
  const draft = {
    _id: new mongoose.Types.ObjectId(),
    pricing: {
      coupon: { couponId: coupon._id, code: coupon.code, discountType: "PERCENTAGE", value: 10 },
      currency: "SAR",
      couponDiscountAmount: 10,
      total: 90,
    },
  };
  const userId = new mongoose.Types.ObjectId();
  const paymentTransactionId = new mongoose.Types.ObjectId();

  const aborted = await mongoose.startSession();
  try {
    await assert.rejects(aborted.withTransaction(async () => {
      await claimDraftCoupon({
        draft,
        userId,
        paymentTransactionId,
        session: aborted,
      });
      throw new Error("intentional rollback");
    }));
  } finally {
    await aborted.endSession();
  }
  const afterCouponRollback = await Coupon.findById(coupon._id)
    .select("+usageRecords")
    .lean();
  assert.equal(afterCouponRollback.usageRecords.length, 0);

  await PaymentMethod.create({
    code: "CASH",
    nameAr: "نقدي",
    nameEn: "Cash",
    type: "cash",
  });
  const draftBookingId = new mongoose.Types.ObjectId();
  const paymentSession = await mongoose.startSession();
  try {
    await assert.rejects(paymentSession.withTransaction(async () => {
      await createPaymentTransactionService({
        draftBooking: draftBookingId,
        user: userId,
        paymentMethodCode: "CASH",
        amount: 90,
        currency: "SAR",
        idempotencyKey: "credit-session-payment-rollback",
        session: paymentSession,
      });
      throw new Error("intentional rollback");
    }));
  } finally {
    await paymentSession.endSession();
  }
  assert.equal(await PaymentTransaction.countDocuments(), 0);
  assert.equal(await AuditLog.countDocuments(), 0);
});

dbTest("credit reservation uses the caller transaction instead of nesting one", async () => {
  await Promise.all([User.deleteMany({}), PaymentTransaction.deleteMany({})]);
  const user = await User.create({
    email: "credit-session@example.test",
    username: "credit-session",
    password: "secret-password",
    role: "user",
    creditAccount: {
      enabled: true,
      creditLimit: 500,
      usedAmount: 0,
      currency: "SAR",
      defaultTermsDays: 30,
    },
  });
  const transaction = await PaymentTransaction.create({
    draftBooking: new mongoose.Types.ObjectId(),
    user: user._id,
    methodCode: "CREDIT",
    amount: 200,
    currency: "SAR",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    credit: buildCreditRequest({ termsDays: 30, now: new Date() }),
  });

  const session = await mongoose.startSession();
  try {
    await assert.rejects(session.withTransaction(async () => {
      const result = await reserveCreditForTransactionService({
        transactionId: transaction._id,
        session,
      });
      assert.equal(result.reserved, true);
      throw new Error("intentional rollback");
    }));
  } finally {
    await session.endSession();
  }

  const [storedUser, storedTransaction] = await Promise.all([
    User.findById(user._id).select("creditAccount").lean(),
    PaymentTransaction.findById(transaction._id).select("credit").lean(),
  ]);
  assert.equal(storedUser.creditAccount.usedAmount, 0);
  assert.equal(storedTransaction.credit.reservation.status, "NONE");
});

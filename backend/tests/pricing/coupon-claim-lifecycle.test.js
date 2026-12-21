import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import Coupon from "../../models/pricing/coupon-model.js";
import {
  claimDraftCoupon,
  commitCouponClaim,
  releaseDraftCouponClaim,
} from "../../services/pricing/coupon-service.js";

test("candidate without an applied coupon never creates a claim", async () => {
  const original = Coupon.findOne;
  let queries = 0;
  Coupon.findOne = () => { queries += 1; throw new Error("unexpected coupon lookup"); };
  try {
    const result = await claimDraftCoupon({ draft: { pricing: { coupon: null, couponCandidate: { couponId: new mongoose.Types.ObjectId() } } }, userId: new mongoose.Types.ObjectId(), paymentTransactionId: new mongoose.Types.ObjectId() });
    assert.equal(result, null);
    assert.equal(queries, 0);
  } finally { Coupon.findOne = original; }
});

const couponId = new mongoose.Types.ObjectId();
const draftId = new mongoose.Types.ObjectId();
const userId = new mongoose.Types.ObjectId();
const paymentId = new mongoose.Types.ObjectId();
const draft = {
  _id: draftId,
  pricing: {
    currency: "SAR",
    total: 90,
    couponDiscountAmount: 10,
    coupon: { couponId, code: "SAVE10", discountType: "PERCENTAGE", value: 10 },
  },
};

const preserveCouponMethods = () => {
  const methods = { findOne: Coupon.findOne, findOneAndUpdate: Coupon.findOneAndUpdate };
  return () => Object.assign(Coupon, methods);
};

test("claim uses one guarded atomic update for global and customer capacity", async () => {
  const restore = preserveCouponMethods();
  let captured;
  Coupon.findOne = () => ({ select: async () => null });
  Coupon.findOneAndUpdate = async (filter, update) => {
    captured = { filter, update };
    return { _id: couponId };
  };
  try {
    await claimDraftCoupon({ draft, userId, paymentTransactionId: paymentId });
    assert.equal(captured.filter.isActive, true);
    assert.equal(captured.filter.isDeleted, false);
    assert.ok(captured.filter.$expr.$and.length >= 2);
    assert.equal(captured.update.$push.usageRecords.state, "CLAIMED");
    assert.equal(String(captured.update.$push.usageRecords.paymentTransaction), String(paymentId));
    assert.equal(String(captured.update.$push.usageRecords.draftBooking), String(draftId));
  } finally { restore(); }
});

test("a failed atomic claim reports unavailable capacity", async () => {
  const restore = preserveCouponMethods();
  Coupon.findOne = () => ({ select: async () => null });
  Coupon.findOneAndUpdate = async () => null;
  try {
    await assert.rejects(
      claimDraftCoupon({ draft, userId, paymentTransactionId: paymentId }),
      (error) => error.code === "COUPON_CLAIM_UNAVAILABLE",
    );
  } finally { restore(); }
});

test("duplicate claim for the same payment is idempotent and ownership protected", async () => {
  const restore = preserveCouponMethods();
  let updates = 0;
  Coupon.findOneAndUpdate = async () => { updates += 1; };
  Coupon.findOne = () => ({ select: async () => ({
    _id: couponId,
    usageRecords: [{
      paymentTransaction: paymentId,
      user: userId,
      draftBooking: draftId,
      state: "CLAIMED",
    }],
  }) });
  try {
    const result = await claimDraftCoupon({ draft, userId, paymentTransactionId: paymentId });
    assert.equal(String(result._id), String(couponId));
    assert.equal(updates, 0);
    await assert.rejects(
      claimDraftCoupon({ draft, userId: new mongoose.Types.ObjectId(), paymentTransactionId: paymentId }),
      (error) => error.code === "COUPON_CLAIM_OWNERSHIP_MISMATCH",
    );
  } finally { restore(); }
});

test("commit changes a claim once without rechecking live coupon eligibility", async () => {
  const restore = preserveCouponMethods();
  let update;
  Coupon.findOne = () => ({ select: async () => ({
    _id: couponId,
    isActive: false,
    isDeleted: true,
    usageRecords: [{ paymentTransaction: paymentId, user: userId, state: "CLAIMED" }],
  }) });
  Coupon.findOneAndUpdate = async (_filter, mutation) => {
    update = mutation;
    return { _id: couponId };
  };
  try {
    await commitCouponClaim({ userId, paymentTransactionId: paymentId });
    assert.equal(update.$inc.usageCount, 1);
    assert.equal(update.$set["usageRecords.$[claim].state"], "COMMITTED");
  } finally { restore(); }
});

test("release is idempotent, works without live eligibility, and never decrements usage", async () => {
  const restore = preserveCouponMethods();
  let update;
  Coupon.findOneAndUpdate = async (_filter, mutation) => {
    update = mutation;
    return { _id: couponId, isActive: false, isDeleted: true };
  };
  Coupon.findOne = async () => ({ _id: couponId });
  try {
    await releaseDraftCouponClaim({ paymentTransactionId: paymentId });
    assert.equal(update.$set["usageRecords.$[claim].state"], "RELEASED");
    assert.equal(update.$inc, undefined);
    Coupon.findOneAndUpdate = async () => null;
    const repeated = await releaseDraftCouponClaim({ paymentTransactionId: paymentId });
    assert.equal(String(repeated._id), String(couponId));
  } finally { restore(); }
});

test("post-commit cancellation or refund cleanup cannot restore coupon usage", async () => {
  const restore = preserveCouponMethods();
  let mutationAttempts = 0;
  Coupon.findOneAndUpdate = async (filter) => {
    mutationAttempts += 1;
    assert.equal(filter.usageRecords.$elemMatch.state, "CLAIMED");
    return null;
  };
  Coupon.findOne = async () => ({
    _id: couponId,
    usageCount: 1,
    usageRecords: [{ paymentTransaction: paymentId, state: "COMMITTED" }],
  });
  try {
    const result = await releaseDraftCouponClaim({ paymentTransactionId: paymentId });
    assert.equal(result.usageCount, 1);
    assert.equal(result.usageRecords[0].state, "COMMITTED");
    assert.equal(mutationAttempts, 1);
  } finally { restore(); }
});

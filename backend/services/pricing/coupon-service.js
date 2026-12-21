import Coupon from "../../models/pricing/coupon-model.js";
import AppError from "../../utils/AppError.js";
import { buildAuthoritativeDraftQuote } from "./draft-pricing-service.js";

const normalizeCode = (value) => String(value || "").trim().toUpperCase();

const SOURCE_TYPES_BY_SERVICE_TYPE = Object.freeze({
  PROGRAM: ["UMRAH_PROGRAM"],
  ACCOMMODATION: ["ROOM_TYPE"],
  VISA: ["VISA"],
  FLIGHT: ["TRIP_DEPARTURE"],
  TRIP: ["TRIP_DEPARTURE"],
  VEHICLE_RENTAL: ["VEHICLE_RENTAL"],
  EXTRA_SERVICE: ["EXTRA_SERVICE"],
});

const validateCouponWindow = (coupon, now) => {
  if (!coupon || coupon.isDeleted || !coupon.isActive) {
    throw new AppError("COUPON_INVALID", 400, "couponCode");
  }
  if (coupon.startsAt && new Date(coupon.startsAt) > now) {
    throw new AppError("COUPON_NOT_STARTED", 400, "couponCode");
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt) <= now) {
    throw new AppError("COUPON_EXPIRED", 400, "couponCode");
  }
  if (coupon.usageLimit && coupon.usageCount >= coupon.usageLimit) {
    throw new AppError("COUPON_USAGE_LIMIT_REACHED", 400, "couponCode");
  }
};

const validateApplicability = ({ coupon, draft, baseQuote }) => {
  const amount = Number(baseQuote.taxableAmount || 0);
  if (amount < Number(coupon.minimumAmount || 0)) {
    throw new AppError("COUPON_MINIMUM_AMOUNT_NOT_MET", 400, "couponCode");
  }
  const applicable = coupon.applicableTo || {};
  const selectedSourceTypes = new Set((applicable.serviceTypes || [])
    .flatMap((value) => SOURCE_TYPES_BY_SERVICE_TYPE[String(value).toUpperCase()] || []));
  const selectedProductIds = new Set((applicable.productIds || []).map(String));
  const eligibleLines = baseQuote.lines.filter((line) =>
    line.couponEligible &&
    (applicable.scope !== "SELECTED" || !selectedSourceTypes.size || selectedSourceTypes.has(line.sourceType)) &&
    (!selectedProductIds.size || selectedProductIds.has(String(line.sourceId))),
  );
  if (!eligibleLines.length) {
    throw new AppError("COUPON_NOT_APPLICABLE", 400, "couponCode");
  }
  return eligibleLines.map((line) => ({
    sourceType: line.sourceType,
    sourceId: String(line.sourceId),
  }));
};

export const resolveCouponForDraft = async ({ code, draft, userId, now = new Date(), session = null }) => {
  const couponQuery = Coupon.findOne({ code: normalizeCode(code), isDeleted: false }).select("+usageRecords");
  if (session) couponQuery.session(session);
  const coupon = await couponQuery.lean();
  validateCouponWindow(coupon, now);
  const customerUses = (coupon.usageRecords || []).filter(
    (record) => String(record.user) === String(userId),
  ).length;
  if (customerUses >= Number(coupon.perCustomerLimit || 1)) {
    throw new AppError("COUPON_CUSTOMER_LIMIT_REACHED", 400, "couponCode");
  }
  const baseQuote = await buildAuthoritativeDraftQuote({ draft, now, session, ignoreDraftAdminDiscount: true });
  if (coupon.discountType === "FIXED") {
    if (!coupon.currency) {
      throw new AppError("COUPON_CURRENCY_REQUIRED", 409, "couponCode");
    }
    if (String(coupon.currency).toUpperCase() !== baseQuote.currency) {
      throw new AppError("COUPON_CURRENCY_MISMATCH", 400, "couponCode");
    }
  }
  const eligibleProductTargets = validateApplicability({ coupon, draft, baseQuote });
  return { ...coupon, eligibleProductTargets };
};

export const applyCouponToDraft = async ({ draft, code, userId, now = new Date() }) => {
  const coupon = await resolveCouponForDraft({ code, draft, userId, now });
  const quote = await buildAuthoritativeDraftQuote({ draft, coupon, now });
  draft.pricing = quote;
  await draft.save();
  return quote;
};

export const removeCouponFromDraft = async ({ draft }) => {
  const quote = await buildAuthoritativeDraftQuote({ draft, couponCandidate: null });
  draft.pricing = quote;
  await draft.save();
  return quote;
};

export const commitCouponClaim = async ({
  couponId = null,
  draftId = null,
  userId,
  paymentTransactionId,
  bookingId,
  session = null,
}) => {
  if (!paymentTransactionId) return null;
  const couponFilter = couponId ? { _id: couponId } : {};

  let existingQuery = Coupon.findOne({
    ...couponFilter,
    "usageRecords.paymentTransaction": paymentTransactionId,
  }).select("+usageRecords");
  if (session) existingQuery = existingQuery.session(session);
  const existing = await existingQuery;
  if (!existing) return null;
  const existingRecord = existing?.usageRecords?.find(
    (record) => String(record.paymentTransaction) === String(paymentTransactionId),
  );
  if (existingRecord?.state === "COMMITTED" || (!existingRecord?.state && existingRecord)) {
    return existing;
  }

  const coupon = await Coupon.findOneAndUpdate({
    ...couponFilter,
    usageRecords: {
      $elemMatch: {
        paymentTransaction: paymentTransactionId,
        state: "CLAIMED",
        user: userId,
        ...(draftId ? { draftBooking: draftId } : {}),
      },
    },
  }, {
    $inc: { usageCount: 1 },
    $set: {
      "usageRecords.$[claim].state": "COMMITTED",
      "usageRecords.$[claim].booking": bookingId || null,
      "usageRecords.$[claim].committedAt": new Date(),
      "usageRecords.$[claim].consumedAt": new Date(),
    },
  }, {
    new: true,
    arrayFilters: [{
      "claim.paymentTransaction": paymentTransactionId,
      "claim.state": "CLAIMED",
    }],
    ...(session ? { session } : {}),
  });

  if (!coupon) {
    // A concurrent callback may have consumed this exact transaction between
    // the preliminary lookup and the guarded update. Treat that as the same
    // idempotent success, while preserving a real limit failure.
    let concurrentQuery = Coupon.findOne({
      ...couponFilter,
      usageRecords: {
        $elemMatch: { paymentTransaction: paymentTransactionId, state: "COMMITTED" },
      },
    });
    if (session) concurrentQuery = concurrentQuery.session(session);
    const concurrentlyConsumed = await concurrentQuery;
    if (concurrentlyConsumed) return concurrentlyConsumed;
    throw new AppError("COUPON_CLAIM_INVALID", 409, "couponCode");
  }
  return coupon;
};

export const consumeDraftCoupon = ({
  draft,
  userId,
  paymentTransactionId,
  bookingId,
  session = null,
}) =>
  !draft.pricing?.coupon?.couponId || draft.pricing.coupon.applied === false || Number(draft.pricing.couponDiscountAmount ?? 1) <= 0 ? null : commitCouponClaim({
    couponId: draft.pricing?.coupon?.couponId,
    draftId: draft._id,
    userId,
    paymentTransactionId,
    bookingId,
    session,
  });

const activeClaimExpression = () => ({
  $size: {
    $filter: {
      input: { $ifNull: ["$usageRecords", []] },
      as: "record",
      cond: { $eq: ["$$record.state", "CLAIMED"] },
    },
  },
});

const customerActiveClaimExpression = (userId) => ({
  $size: {
    $filter: {
      input: { $ifNull: ["$usageRecords", []] },
      as: "record",
      cond: {
        $and: [
          { $eq: ["$$record.user", userId] },
          { $ne: [{ $ifNull: ["$$record.state", "COMMITTED"] }, "RELEASED"] },
        ],
      },
    },
  },
});

export const claimDraftCoupon = async ({
  draft,
  userId,
  paymentTransactionId,
  now = new Date(),
  session = null,
}) => {
  const couponId = draft.pricing?.coupon?.couponId;
  if (!couponId || draft.pricing.coupon.applied === false || Number(draft.pricing.couponDiscountAmount ?? 1) <= 0) return null;

  let existingQuery = Coupon.findOne({
    _id: couponId,
    "usageRecords.paymentTransaction": paymentTransactionId,
  }).select("+usageRecords");
  if (session) existingQuery = existingQuery.session(session);
  const existing = await existingQuery;
  const record = existing?.usageRecords?.find(
    (item) => String(item.paymentTransaction) === String(paymentTransactionId),
  );
  if (record) {
    if (String(record.user) !== String(userId) || String(record.draftBooking) !== String(draft._id)) {
      throw new AppError("COUPON_CLAIM_OWNERSHIP_MISMATCH", 409, "couponCode");
    }
    if (record.state !== "RELEASED") return existing;
    throw new AppError("COUPON_CLAIM_RELEASED", 409, "couponCode");
  }

  const claim = {
    user: userId,
    paymentTransaction: paymentTransactionId,
    draftBooking: draft._id,
    state: "CLAIMED",
    claimedAt: now,
    consumedAt: now,
    pricingSnapshot: {
      code: draft.pricing.coupon.code,
      discountType: draft.pricing.coupon.discountType,
      value: draft.pricing.coupon.value,
      currency: draft.pricing.currency,
      discountAmount: draft.pricing.couponDiscountAmount,
      payableTotal: draft.pricing.total,
    },
  };
  const coupon = await Coupon.findOneAndUpdate({
    _id: couponId,
    isActive: true,
    isDeleted: false,
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
    ],
    "usageRecords.paymentTransaction": { $ne: paymentTransactionId },
    $expr: {
      $and: [
        {
          $or: [
            { $eq: ["$usageLimit", null] },
            {
              $lt: [
                { $add: [{ $ifNull: ["$usageCount", 0] }, activeClaimExpression()] },
                "$usageLimit",
              ],
            },
          ],
        },
        { $lt: [customerActiveClaimExpression(userId), "$perCustomerLimit"] },
      ],
    },
  }, {
    $push: { usageRecords: claim },
  }, {
    new: true,
    ...(session ? { session } : {}),
  });
  if (!coupon) throw new AppError("COUPON_CLAIM_UNAVAILABLE", 409, "couponCode");
  return coupon;
};

export const releaseDraftCouponClaim = async ({
  couponId,
  paymentTransactionId,
  now = new Date(),
  session = null,
}) => {
  if (!paymentTransactionId) return null;
  const couponFilter = couponId ? { _id: couponId } : {};
  const released = await Coupon.findOneAndUpdate({
    ...couponFilter,
    usageRecords: { $elemMatch: { paymentTransaction: paymentTransactionId, state: "CLAIMED" } },
  }, {
    $set: {
      "usageRecords.$[claim].state": "RELEASED",
      "usageRecords.$[claim].releasedAt": now,
    },
  }, {
    new: true,
    arrayFilters: [{ "claim.paymentTransaction": paymentTransactionId, "claim.state": "CLAIMED" }],
    ...(session ? { session } : {}),
  });
  if (released) return released;
  const query = Coupon.findOne({
    ...couponFilter,
    "usageRecords.paymentTransaction": paymentTransactionId,
  });
  if (session) query.session(session);
  return query;
};

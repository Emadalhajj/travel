import Coupon from "../../models/pricing/coupon-model.js";
import Booking from "../../models/booking/booking-model.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import AppError from "../../utils/AppError.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import RoomType from "../../models/hotels/roomType-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Visa from "../../models/visa-model.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const TARGET_MODELS = Object.freeze({
  PROGRAM: { model: UmrahProgram, filter: { status: "active" } },
  ACCOMMODATION: { model: RoomType },
  VISA: { model: Visa },
  FLIGHT: { model: TripDeparture, filter: { status: "SCHEDULED" } },
  TRIP: { model: TripDeparture, filter: { status: "SCHEDULED" } },
  VEHICLE_RENTAL: { model: VehicleRental },
  EXTRA_SERVICE: { model: ExtraService },
});

const normalizedCouponData = (data = {}) => {
  const applicableTo = data.applicableTo?.scope === "SELECTED"
    ? data.applicableTo
    : { scope: "ALL", serviceTypes: [], productIds: [] };
  return {
    ...data,
    currency: data.discountType === "FIXED" ? data.currency : null,
    applicableTo,
  };
};

const toPlainCoupon = (coupon) => (
  typeof coupon?.toObject === "function"
    ? coupon.toObject({ virtuals: false, getters: false })
    : coupon || {}
);

const confirmedCouponBookingsFilter = (ids) => ({
  "pricing.couponDiscountAmount": { $gt: 0 },
  "pricing.coupon.applied": { $ne: false },
  "pricing.coupon.couponId": { $in: ids },
  $or: [
    { bookingStatus: { $in: [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED] } },
    { bookingStatus: BOOKING_STATUS.CANCELLED, confirmedAt: { $type: "date" } },
  ],
});

const withBookingUsageCounts = async (coupons) => {
  if (!coupons.length) return coupons;
  const ids = coupons.map(({ _id }) => String(_id));
  const counts = await Booking.aggregate([
    { $match: confirmedCouponBookingsFilter([...ids, ...coupons.map(({ _id }) => _id)]) },
    { $project: { couponId: { $convert: { input: "$pricing.coupon.couponId", to: "string", onError: null, onNull: null } } } },
    { $match: { couponId: { $in: ids } } },
    { $group: { _id: "$couponId", count: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map(({ _id, count }) => [_id, count]));
  return coupons.map((coupon) => ({ ...coupon, usageCount: byId.get(String(coupon._id)) || 0 }));
};

export const buildCouponAuditSnapshot = (coupon) => {
  const source = toPlainCoupon(coupon);
  const applicableTo = source.applicableTo || {};

  return {
    code: source.code,
    discountType: source.discountType,
    value: source.value,
    currency: source.currency ?? null,
    minimumAmount: source.minimumAmount,
    usageLimit: source.usageLimit ?? null,
    perCustomerLimit: source.perCustomerLimit,
    startsAt: source.startsAt ?? null,
    expiresAt: source.expiresAt ?? null,
    isActive: source.isActive === true,
    isDeleted: source.isDeleted === true,
    applicableTo: {
      scope: applicableTo.scope,
      serviceTypes: [...(applicableTo.serviceTypes || [])],
      productIds: (applicableTo.productIds || []).map(String),
    },
  };
};

const auditCoupon = ({ req, action, coupon, before = null, createAudit }) =>
  createAudit({
    req,
    action,
    entity: AUDIT_ENTITIES.COUPON,
    entityId: coupon._id,
    before: before ? buildCouponAuditSnapshot(before) : null,
    after: buildCouponAuditSnapshot(coupon),
    metadata: { module: "coupons", softDelete: Boolean(coupon.isDeleted) },
  });

export const validateCouponTargets = async (data, targetModels = TARGET_MODELS) => {
  const applicable = data.applicableTo || {};
  if (applicable.scope !== "SELECTED" || !applicable.productIds?.length) return;

  const configurations = [...new Set(applicable.serviceTypes || [])]
    .map((type) => targetModels[type])
    .filter(Boolean);
  const unresolved = new Set(applicable.productIds.map(String));

  await Promise.all(configurations.map(async ({ model, filter = {} }) => {
    const matches = await model.find({
      _id: { $in: [...unresolved] },
      isActive: true,
      isDeleted: { $ne: true },
      "pricingPolicy.couponEligible": true,
      ...filter,
    }).select("_id").lean();
    matches.forEach(({ _id }) => unresolved.delete(String(_id)));
  }));

  if (unresolved.size) {
    throw new AppError("COUPON_TARGET_INVALID", 400, "applicableTo.productIds", {
      productIds: [...unresolved],
    });
  }
};

export const listCoupons = async ({ query = {} }) => {
  const { page, limit, skip } = buildPagination(query);
  const filter = { isDeleted: false };
  if (query.search) filter.code = { $regex: String(query.search).trim(), $options: "i" };
  const [items, total] = await Promise.all([
    Coupon.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Coupon.countDocuments(filter),
  ]);
  return { items: await withBookingUsageCounts(items), total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getCoupon = async (id) => {
  const coupon = await Coupon.findOne({ _id: id, isDeleted: false }).lean();
  if (!coupon) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  return (await withBookingUsageCounts([coupon]))[0];
};

export const getCouponBookings = async (id, query = {}) => {
  const coupon = await Coupon.findOne({ _id: id, isDeleted: false }).select("code").lean();
  if (!coupon) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  const filter = confirmedCouponBookingsFilter([coupon._id, String(coupon._id)]);
  if (query.status && [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED, BOOKING_STATUS.CANCELLED].includes(query.status)) filter.bookingStatus = query.status;
  if (query.search && String(query.search).trim()) {
    const pattern = new RegExp(String(query.search).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$and = [{ $or: [{ bookingNumber: pattern }, { "customer.name": pattern }, { "customer.email": pattern }] }];
  }
  const { page, limit, skip } = buildPagination(query);
  const [items, totals, statuses] = await Promise.all([
    Booking.find(filter).select("bookingNumber customer.name customer.email bookingStatus confirmedAt createdAt pricing.total pricing.currency pricing.couponDiscountAmount salesAttribution").sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    Booking.aggregate([{ $match: filter }, { $group: { _id: "$pricing.currency", count: { $sum: 1 }, total: { $sum: "$pricing.total" }, discount: { $sum: "$pricing.couponDiscountAmount" } } }]),
    Booking.aggregate([{ $match: filter }, { $group: { _id: "$bookingStatus", count: { $sum: 1 } } }]),
  ]);
  return { coupon, items, totals, statuses, page, limit, total: totals.reduce((sum, row) => sum + row.count, 0) };
};

export const createCoupon = async ({ data, userId, req = null, dependencies = {} }) => {
  const validateTargets = dependencies.validateTargets || validateCouponTargets;
  const persistCoupon = dependencies.createCoupon || ((payload) => Coupon.create(payload));
  const createAudit = dependencies.createAudit || createAuditLog;
  const normalized = normalizedCouponData(data);
  await validateTargets(normalized);
  const coupon = await persistCoupon({ ...normalized, createdBy: userId });
  await auditCoupon({ req, action: AUDIT_ACTIONS.CREATE, coupon, createAudit });
  return coupon;
};

export const updateCoupon = async ({ id, data, userId, req = null, dependencies = {} }) => {
  const validateTargets = dependencies.validateTargets || validateCouponTargets;
  const findCoupon = dependencies.findCoupon || ((filter) => Coupon.findOne(filter).lean());
  const persistUpdate = dependencies.updateCoupon || ((filter, update, options) => (
    Coupon.findOneAndUpdate(filter, update, options)
  ));
  const createAudit = dependencies.createAudit || createAuditLog;
  const normalized = normalizedCouponData(data);
  await validateTargets(normalized);
  const before = await findCoupon({ _id: id, isDeleted: false });
  if (!before) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  const coupon = await persistUpdate(
    { _id: id, isDeleted: false },
    { $set: { ...normalized, updatedBy: userId } },
    { new: true, runValidators: true },
  );
  if (!coupon) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  await auditCoupon({ req, action: AUDIT_ACTIONS.UPDATE, coupon, before, createAudit });
  return coupon;
};

export const deleteCoupon = async ({ id, userId, req = null, dependencies = {} }) => {
  const findCoupon = dependencies.findCoupon || ((filter) => Coupon.findOne(filter).lean());
  const persistDelete = dependencies.deleteCoupon || ((filter, update, options) => (
    Coupon.findOneAndUpdate(filter, update, options)
  ));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findCoupon({ _id: id, isDeleted: false });
  if (!before) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  const coupon = await persistDelete(
    { _id: id, isDeleted: false },
    { $set: { isDeleted: true, isActive: false, deletedAt: new Date(), deletedBy: userId } },
    { new: true },
  );
  if (!coupon) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  await auditCoupon({ req, action: AUDIT_ACTIONS.DELETE, coupon, before, createAudit });
  return coupon;
};

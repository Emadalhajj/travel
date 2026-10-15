import Coupon from "../../models/pricing/coupon-model.js";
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
  return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getCoupon = async (id) => {
  const coupon = await Coupon.findOne({ _id: id, isDeleted: false }).lean();
  if (!coupon) throw new AppError("COUPON_NOT_FOUND", 404, "couponId");
  return coupon;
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

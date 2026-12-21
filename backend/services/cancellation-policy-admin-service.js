import mongoose from "mongoose";
import crypto from "node:crypto";
import CancellationPolicy from "../models/cancellation-policy-model.js";
import AppError from "../utils/AppError.js";
import { createAuditLog } from "./audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../constants/audit/audit-entities.js";
import {
  CANCELLATION_POLICY_SECTION_SERVICES,
  CANCELLATION_POLICY_SERVICE_ANCHORS,
} from "../constants/cancellation/cancellation-policy-constants.js";

const plain = (value) => (value?.toObject ? value.toObject() : value);
const id = (value) => String(value?._id || value || "");
const same = (left, right) => id(left) === id(right);
const cleanCountry = (value) =>
  String(value || "")
    .trim()
    .toUpperCase();

export const assertCancellationPolicyCalculation = (data) => {
  const supportedServices =
    CANCELLATION_POLICY_SECTION_SERVICES[data.sectionCode] || [];
  if (!supportedServices.includes(data.serviceType)) {
    throw new AppError(
      "CANCELLATION_POLICY_SECTION_SERVICE_INVALID",
      400,
      "serviceType",
    );
  }
  if (CANCELLATION_POLICY_SERVICE_ANCHORS[data.serviceType] !== data.anchor) {
    throw new AppError("CANCELLATION_POLICY_ANCHOR_INVALID", 400, "anchor");
  }
  const from = new Date(data.effectiveFrom);
  const to = data.effectiveTo ? new Date(data.effectiveTo) : null;
  if (
    Number.isNaN(from.getTime()) ||
    (to && (Number.isNaN(to.getTime()) || to <= from))
  ) {
    throw new AppError(
      "CANCELLATION_POLICY_DATE_RANGE_INVALID",
      400,
      "effectiveTo",
    );
  }
  const windows = data.windows || [];
  for (let index = 0; index < windows.length; index += 1) {
    const rule = windows[index];
    if (
      index &&
      Number(windows[index - 1].minimumHoursBefore) <=
        Number(rule.minimumHoursBefore)
    ) {
      throw new AppError("CANCELLATION_POLICY_WINDOWS_INVALID", 400, "windows");
    }
    if (
      rule.refundType === "PERCENTAGE" &&
      (rule.refundValue === undefined ||
        rule.refundValue < 0 ||
        rule.refundValue > 100)
    ) {
      throw new AppError("CANCELLATION_POLICY_WINDOWS_INVALID", 400, "windows");
    }
    const allowedWindowTypes =
      data.serviceType === "ACCOMMODATION"
        ? ["PERCENTAGE", "ONE_NIGHT_PENALTY"]
        : ["PERCENTAGE"];
    if (!allowedWindowTypes.includes(rule.refundType)) {
      throw new AppError(
        "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
        400,
        "windows",
      );
    }
  }
  if (data.serviceType !== "VISA" && !windows.length) {
    throw new AppError("CANCELLATION_POLICY_WINDOWS_INVALID", 400, "windows");
  }
  if (
    data.serviceType === "VISA" &&
    (!data.beforeFulfillmentStep || !data.atOrAfterFulfillmentStep)
  ) {
    throw new AppError(
      "CANCELLATION_POLICY_WINDOWS_INVALID",
      400,
      "fulfillmentStep",
    );
  }
  if (
    data.serviceType === "VISA" &&
    (data.beforeFulfillmentStep.step !== "VISA_ISSUED" ||
      data.atOrAfterFulfillmentStep.step !== "VISA_ISSUED")
  ) {
    throw new AppError(
      "CANCELLATION_POLICY_WINDOWS_INVALID",
      400,
      "fulfillmentStep",
    );
  }
  if (data.noShow && data.noShow.refundType !== "PERCENTAGE") {
    throw new AppError(
      "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
      400,
      "noShow",
    );
  }
  if (
    data.fulfillmentStarted &&
    data.fulfillmentStarted.refundType !== "PERCENTAGE"
  ) {
    throw new AppError(
      "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
      400,
      "fulfillmentStarted",
    );
  }
  if (
    data.serviceType === "VISA" &&
    (data.beforeFulfillmentStep.refundType !== "PERCENTAGE" ||
      data.atOrAfterFulfillmentStep.refundType !== "PERCENTAGE" ||
      !Number.isFinite(Number(data.beforeFulfillmentStep.refundValue)) ||
      !Number.isFinite(Number(data.atOrAfterFulfillmentStep.refundValue)) ||
      Number(data.beforeFulfillmentStep.refundValue) < 0 || Number(data.beforeFulfillmentStep.refundValue) > 100 ||
      Number(data.atOrAfterFulfillmentStep.refundValue) < 0 || Number(data.atOrAfterFulfillmentStep.refundValue) > 100)
  ) {
    throw new AppError(
      "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
      400,
      "fulfillmentStep",
    );
  }
};

const scopeFilter = (data) => ({
  sectionCode: data.sectionCode,
  serviceType: data.serviceType,
  countryCode: cleanCountry(data.countryCode),
  supplierId: data.supplierId || null,
  productId: data.productId || null,
});

const assertNoOverlap = async ({
  data,
  excludeId = null,
  model = CancellationPolicy,
}) => {
  if (data.isActive === false) return;
  const from = new Date(data.effectiveFrom);
  const to = data.effectiveTo
    ? new Date(data.effectiveTo)
    : new Date("9999-12-31T23:59:59.999Z");
  const overlap = await model.exists({
    ...scopeFilter(data),
    isActive: true,
    isDeleted: { $ne: true },
    effectiveFrom: { $lt: to },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gt: from } }],
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  });
  if (overlap)
    throw new AppError(
      "CANCELLATION_POLICY_EFFECTIVE_OVERLAP",
      409,
      "effectiveFrom",
    );
};

const matchesScope = (policy, context) =>
  (!policy.productId || same(policy.productId, context.productId)) &&
  (!policy.supplierId || same(policy.supplierId, context.supplierId)) &&
  (!cleanCountry(policy.countryCode) ||
    cleanCountry(policy.countryCode) === cleanCountry(context.countryCode));

const specificity = (policy) =>
  (policy.productId ? 8 : 0) +
  (policy.supplierId ? 4 : 0) +
  (cleanCountry(policy.countryCode) ? 2 : 0);

export const selectMostSpecificCancellationPolicy = ({
  policies = [],
  context = {},
}) => {
  const matches = policies.filter((policy) => matchesScope(policy, context));
  if (!matches.length) return null;
  const highest = Math.max(...matches.map(specificity));
  const winners = matches.filter((policy) => specificity(policy) === highest);
  if (winners.length !== 1) {
    throw new AppError(
      "CANCELLATION_POLICY_CONFLICT",
      409,
      "cancellationPolicy",
    );
  }
  return winners[0];
};

export const resolveEffectiveCancellationPolicy = async ({
  sectionCode,
  serviceType,
  countryCode = "",
  supplierId = null,
  productId = null,
  at = new Date(),
  model = CancellationPolicy,
  session = null,
}) => {
  // Unit/service consumers may deliberately run without a database connection;
  // the caller owns the explicit legacy fallback decision in that case.
  if (model.db?.readyState === 0) return null;
  const query = model.find({
      sectionCode,
      serviceType,
      isActive: true,
      isDeleted: { $ne: true },
      effectiveFrom: { $lte: at },
      $or: [{ effectiveTo: null }, { effectiveTo: { $gt: at } }],
    });
  if (session) query.session(session);
  const policies = await query.lean();
  return selectMostSpecificCancellationPolicy({
    policies,
    context: { countryCode, supplierId, productId },
  });
};

export const listCancellationPolicies = async ({
  sectionCode,
  serviceType,
  isActive,
  page = 1,
  limit = 20,
} = {}) => {
  const bounded = Math.min(100, Math.max(1, Number(limit) || 20));
  const current = Math.max(1, Number(page) || 1);
  const filter = { isDeleted: { $ne: true } };
  if (sectionCode) filter.sectionCode = sectionCode;
  if (serviceType) filter.serviceType = serviceType;
  if (isActive !== undefined && isActive !== "")
    filter.isActive = String(isActive) === "true";
  const [items, total] = await Promise.all([
    CancellationPolicy.find(filter)
      .sort({ sectionCode: 1, serviceType: 1, effectiveFrom: -1 })
      .skip((current - 1) * bounded)
      .limit(bounded)
      .lean(),
    CancellationPolicy.countDocuments(filter),
  ]);
  return {
    items,
    pagination: {
      page: current,
      limit: bounded,
      total,
      pages: Math.ceil(total / bounded),
    },
  };
};

export const getCancellationPolicy = async (
  policyId,
  model = CancellationPolicy,
) => {
  if (!mongoose.Types.ObjectId.isValid(policyId))
    throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const policy = await model
    .findOne({ _id: policyId, isDeleted: { $ne: true } })
    .lean();
  if (!policy) throw new AppError("CANCELLATION_POLICY_NOT_FOUND", 404, "id");
  return policy;
};

const defaultPolicyCode = (data) =>
  `CP_${String(data.serviceType || "POLICY").slice(0, 24)}_${crypto.randomBytes(6).toString("hex")}`.toUpperCase();

export const createCancellationPolicy = async ({
  data,
  userId,
  req,
  model = CancellationPolicy,
  audit = createAuditLog,
  preserveCode = false,
  codeGenerator = defaultPolicyCode,
}) => {
  // Empty-string scope ids from forms cannot be cast to ObjectId.
  const base = {
    ...data,
    countryCode: cleanCountry(data.countryCode),
    supplierId: data.supplierId || null,
    productId: data.productId || null,
  };
  assertCancellationPolicyCalculation(base);
  await assertNoOverlap({ data: base, model });
  let policy;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = preserveCode ? base.code : codeGenerator(base, attempt);
    try {
      policy = await model.create({
        ...base,
        code,
        createdBy: userId,
        updatedBy: userId,
      });
      break;
    } catch (error) {
      if (preserveCode || error?.code !== 11000 || attempt === 2) throw error;
    }
  }
  await audit({
    req,
    action: AUDIT_ACTIONS.CREATE,
    entity: AUDIT_ENTITIES.CANCELLATION_POLICY,
    entityId: policy._id,
    after: {
      code: policy.code,
      version: policy.version,
      sectionCode: policy.sectionCode,
      serviceType: policy.serviceType,
      isActive: policy.isActive,
    },
  });
  return policy;
};

export const buildCancellationPolicyVersionData = (source, data) => {
  const overridable = [
    "nameAr",
    "nameEn",
    "anchor",
    "timezone",
    "windows",
    "noShow",
    "fulfillmentStarted",
    "beforeFulfillmentStep",
    "atOrAfterFulfillmentStep",
    "deductions",
    "supplierCancellation",
  ];
  const ruleOverrides = Object.fromEntries(
    overridable
      .filter((field) => Object.prototype.hasOwnProperty.call(data, field))
      .map((field) => [field, data[field] ?? undefined]),
  );
  return {
    code: source.code,
    nameAr: source.nameAr,
    nameEn: source.nameEn,
    sectionCode: source.sectionCode,
    serviceType: source.serviceType,
    countryCode: source.countryCode,
    supplierId: source.supplierId,
    productId: source.productId,
    anchor: source.anchor,
    timezone: source.timezone,
    windows: source.windows,
    noShow: source.noShow,
    fulfillmentStarted: source.fulfillmentStarted,
    beforeFulfillmentStep: source.beforeFulfillmentStep,
    atOrAfterFulfillmentStep: source.atOrAfterFulfillmentStep,
    deductions: source.deductions,
    supplierCancellation: source.supplierCancellation,
    version: data.version,
    effectiveFrom: data.effectiveFrom,
    effectiveTo: data.effectiveTo || null,
    isActive: data.isActive !== false,
    ...ruleOverrides,
  };
};

export const cloneCancellationPolicyVersion = async ({
  id: policyId,
  data,
  userId,
  req,
  model = CancellationPolicy,
  audit = createAuditLog,
}) => {
  const source = await getCancellationPolicy(policyId, model);
  const copied = buildCancellationPolicyVersionData(source, data);
  return createCancellationPolicy({
    data: copied,
    userId,
    req,
    model,
    audit,
    preserveCode: true,
  });
};

export const setCancellationPolicyActive = async ({
  id: policyId,
  isActive,
  userId,
  req,
}) => {
  if (!mongoose.Types.ObjectId.isValid(policyId))
    throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const policy = await CancellationPolicy.findOne({
    _id: policyId,
    isDeleted: { $ne: true },
  });
  if (!policy) throw new AppError("CANCELLATION_POLICY_NOT_FOUND", 404, "id");
  if (isActive)
    await assertNoOverlap({
      data: { ...plain(policy), isActive: true },
      excludeId: policyId,
    });
  const before = { isActive: policy.isActive };
  policy.isActive = Boolean(isActive);
  policy.updatedBy = userId;
  await policy.save();
  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.STATUS_CHANGE,
    entity: AUDIT_ENTITIES.CANCELLATION_POLICY,
    entityId: policy._id,
    before,
    after: { isActive: policy.isActive },
  });
  return policy;
};

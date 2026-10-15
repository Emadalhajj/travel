import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import AppError from "../../utils/AppError.js";
import {
  FULFILLMENT_STATUS,
  getFulfillmentSteps,
  isFulfillmentServiceTypeSupported,
} from "../../constants/booking/booking-fulfillment.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { validateFulfillmentTransition } from "../operations/booking-fulfillment-service.js";

const identity = (value = {}) =>
  `${String(value.sourceType || "").toUpperCase()}:${String(value.sourceId || "")}`;
const plain = (value) => value?.toObject ? value.toObject() : value || {};

export const buildInitialComponentFulfillmentStates = ({
  bookingContext,
  componentPricingSnapshots = [],
  componentCancellationPolicies = [],
  now = new Date(),
}) => {
  if (String(bookingContext || "").toUpperCase() === "SERVICE") return [];
  const policies = new Map(componentCancellationPolicies.map((item) => [identity(item), plain(item)]));
  const unique = new Map();
  for (const snapshotValue of componentPricingSnapshots) {
    const snapshot = plain(snapshotValue);
    const policy = policies.get(identity(snapshot));
    const serviceType = String(snapshot.serviceType || policy?.serviceType || "").toUpperCase();
    const steps = getFulfillmentSteps(serviceType);
    const sourceType = String(snapshot.sourceType || "").toUpperCase();
    const sourceId = String(snapshot.sourceId || "");
    if (!sourceType || !sourceId || !serviceType ||
      !isFulfillmentServiceTypeSupported(serviceType) || !steps.length) continue;
    unique.set(`${sourceType}:${sourceId}`, {
      sourceType,
      sourceId,
      serviceType,
      currentStep: steps[0],
      status: FULFILLMENT_STATUS.PENDING,
      startedAt: null,
      updatedAt: now,
    });
  }
  return [...unique.values()];
};

const dependenciesOf = (dependencies = {}) => ({
  findBooking: dependencies.findBooking || ((filter) => Booking.findOne(filter)),
  compareAndSet: dependencies.compareAndSet || ((filter, update) =>
    Booking.findOneAndUpdate(filter, update, { new: true, runValidators: true })),
  createAudit: dependencies.createAudit || createAuditLog,
  now: dependencies.now || (() => new Date()),
});

const assertBookingId = (bookingId) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) {
    throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  }
};

const findComponentIndex = (booking, sourceType, sourceId) =>
  (booking.componentFulfillmentStates || []).findIndex((item) =>
    String(item.sourceType).toUpperCase() === sourceType && String(item.sourceId) === sourceId);

export const updateComponentFulfillmentService = async ({
  bookingId,
  sourceType,
  sourceId,
  nextStep,
  status = FULFILLMENT_STATUS.IN_PROGRESS,
  userId,
  req,
  dependencies = {},
}) => {
  assertBookingId(bookingId);
  const deps = dependenciesOf(dependencies);
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  const normalizedType = String(sourceType || "").trim().toUpperCase();
  const normalizedId = String(sourceId || "").trim();
  const index = findComponentIndex(booking, normalizedType, normalizedId);
  if (index < 0) throw new AppError("BOOKING_COMPONENT_NOT_FOUND", 404, "sourceId");
  const before = plain(booking.componentFulfillmentStates[index]);
  const normalizedStep = String(nextStep || "").trim().toUpperCase();
  const normalizedStatus = String(status || "").trim().toLowerCase();
  const pseudoBooking = {
    bookingStatus: booking.bookingStatus,
    paymentStatus: booking.paymentStatus,
    serviceType: before.serviceType,
    fulfillment: before,
  };
  const { steps, nextIndex } = validateFulfillmentTransition({
    booking: pseudoBooking,
    nextStep: normalizedStep,
    status: normalizedStatus,
  });
  const isLast = nextIndex === steps.length - 1;
  const finalStatus = isLast && normalizedStatus === FULFILLMENT_STATUS.IN_PROGRESS
    ? FULFILLMENT_STATUS.COMPLETED
    : normalizedStatus;
  const now = deps.now();
  const after = {
    ...before,
    currentStep: normalizedStep,
    status: finalStatus,
    startedAt: before.startedAt || now,
    updatedAt: now,
  };
  if (before.currentStep === after.currentStep && before.status === after.status) return before;
  const updated = await deps.compareAndSet(
    { _id: booking._id, isDeleted: false, __v: booking.__v },
    {
      $set: { [`componentFulfillmentStates.${index}`]: after, updatedBy: userId || null },
      $inc: { __v: 1 },
    },
  );
  if (!updated) throw new AppError("FULFILLMENT_CONCURRENT_CHANGE", 409, "componentFulfillmentStates");
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.COMPONENT_FULFILLMENT_UPDATED,
    entity: AUDIT_ENTITIES.BOOKING,
    entityId: booking._id,
    before: { componentFulfillment: before },
    after: { componentFulfillment: after },
    metadata: { sourceType: normalizedType, sourceId: normalizedId },
  });
  return after;
};

const ALLOWED_COST_SERVICES = new Set(["VISA", "EXTRA_SERVICE"]);

export const recordCancellationCostEvidenceService = async ({
  bookingId,
  sourceType,
  sourceId,
  assessmentStatus,
  externalFees,
  supplierCosts,
  currency,
  evidenceReference = "",
  operationKey,
  userId,
  req,
  dependencies = {},
}) => {
  assertBookingId(bookingId);
  const deps = dependenciesOf(dependencies);
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  const normalizedType = String(sourceType || "").trim().toUpperCase();
  const normalizedId = String(sourceId || "").trim();
  const pricing = (booking.componentPricingSnapshots || []).find((item) =>
    String(item.sourceType).toUpperCase() === normalizedType && String(item.sourceId) === normalizedId);
  if (!pricing || !ALLOWED_COST_SERVICES.has(String(pricing.serviceType).toUpperCase())) {
    throw new AppError("CANCELLATION_COST_COMPONENT_INVALID", 409, "sourceId");
  }
  const status = String(assessmentStatus || "").trim().toUpperCase();
  if (!["PENDING", "CONFIRMED"].includes(status)) {
    throw new AppError("CANCELLATION_COST_STATUS_INVALID", 400, "assessmentStatus");
  }
  const fees = Number(externalFees);
  const costs = Number(supplierCosts);
  if (![fees, costs].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new AppError("CANCELLATION_COST_AMOUNT_INVALID", 400, "externalFees");
  }
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  if (normalizedCurrency !== String(pricing.currency || "").toUpperCase()) {
    throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
  }
  const key = String(operationKey || "").trim();
  if (!key) throw new AppError("CANCELLATION_COST_OPERATION_KEY_REQUIRED", 400, "operationKey");
  const existingByKey = (booking.cancellationCostEvidence || []).find((item) => item.operationKey === key);
  const serviceType = String(pricing.serviceType || "").toUpperCase();
  const expected = { sourceType: normalizedType, sourceId: normalizedId, serviceType,
    assessmentStatus: status,
    externalFees: fees, supplierCosts: costs, currency: normalizedCurrency };
  if (existingByKey) {
    if (existingByKey.assessmentStatus === "PENDING" && status === "CONFIRMED") {
      // Same operation key is the trusted assessment lifecycle identity.
      // Continue below and replace the pending assessment atomically.
    } else {
    const same = Object.entries(expected).every(([field, value]) => String(existingByKey[field]) === String(value));
    if (!same) throw new AppError("CANCELLATION_COST_IDEMPOTENCY_CONFLICT", 409, "operationKey");
    return plain(existingByKey);
    }
  }
  const componentIndex = (booking.cancellationCostEvidence || []).findIndex((item) =>
    String(item.sourceType).toUpperCase() === normalizedType && String(item.sourceId) === normalizedId);
  const current = componentIndex >= 0 ? plain(booking.cancellationCostEvidence[componentIndex]) : null;
  if (current?.assessmentStatus === "CONFIRMED") {
    throw new AppError("CANCELLATION_COST_ALREADY_CONFIRMED", 409, "assessmentStatus");
  }
  if (current && current.operationKey !== key) {
    throw new AppError("CANCELLATION_COST_OPERATION_KEY_MISMATCH", 409, "operationKey");
  }
  const now = deps.now();
  const evidence = {
    ...expected,
    evidenceReference: String(evidenceReference || "").trim().slice(0, 512),
    operationKey: key,
    recordedBy: userId,
    recordedAt: now,
  };
  const update = componentIndex >= 0
    ? { $set: { [`cancellationCostEvidence.${componentIndex}`]: evidence }, $inc: { __v: 1 } }
    : { $push: { cancellationCostEvidence: evidence }, $inc: { __v: 1 } };
  const updated = await deps.compareAndSet(
    { _id: booking._id, isDeleted: false, __v: booking.__v },
    update,
  );
  if (!updated) throw new AppError("FULFILLMENT_CONCURRENT_CHANGE", 409, "cancellationCostEvidence");
  await deps.createAudit({
    req,
    action: status === "CONFIRMED"
      ? AUDIT_ACTIONS.CANCELLATION_COST_EVIDENCE_CONFIRMED
      : AUDIT_ACTIONS.CANCELLATION_COST_EVIDENCE_RECORDED,
    entity: AUDIT_ENTITIES.BOOKING,
    entityId: booking._id,
    before: current ? { assessmentStatus: current.assessmentStatus } : null,
    after: { ...expected, operationKey: key, recordedAt: now },
    metadata: { module: "cancellation_cost_evidence" },
  });
  return evidence;
};

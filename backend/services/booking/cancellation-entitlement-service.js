import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import { FINANCIAL_EVENT_TYPES } from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { CREDIT_APPROVAL_STATUSES } from "../../constants/payments/credit-constants.js";
import { getFulfillmentSteps } from "../../constants/booking/booking-fulfillment.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { createAuditLog } from "../audit/audit-log-service.js";

const ORIGINS = new Set(["CUSTOMER", "COMPANY", "SUPPLIER"]);
const RESOLUTIONS = new Set(["", "FULL_REFUND", "FREE_RESCHEDULE", "FREE_REPLACEMENT"]);
const round = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const identity = (value = {}) =>
  `${String(value.sourceType || "").toUpperCase()}:${String(value.sourceId || "")}`;
const plain = (value) => value?.toObject ? value.toObject() : value || {};

const confirmedEvidence = (booking, component) =>
  (booking.cancellationCostEvidence || []).find((item) =>
    identity(item) === identity(component) && item.assessmentStatus === "CONFIRMED");

const fulfillmentFor = (booking, component, packageBooking) => packageBooking
  ? (booking.componentFulfillmentStates || []).find((item) => identity(item) === identity(component))
  : booking.fulfillment;

const ruleForHours = (windows = [], hoursBefore) => {
  const sorted = [...windows].sort((a, b) => b.minimumHoursBefore - a.minimumHoursBefore);
  return sorted.find((rule, index) => index === 0
    ? hoursBefore > Number(rule.minimumHoursBefore)
    : hoursBefore >= Number(rule.minimumHoursBefore)) || sorted.at(-1);
};

const firstNightAmount = (pricing) => round(
  pricing.breakdown?.nightlyAllocation?.[0]?.allocatedAmount || 0,
);

const percentageAmount = (amount, percentage) => round(amount * Number(percentage || 0) / 100);
const refundAfterVerifiedExternalFees = (amount, rule, evidence) => {
  const before = rule?.refundType === "LESS_EXTERNAL_FEES" ? amount : percentageAmount(amount, rule?.refundValue);
  const deductExternalFees = rule?.refundType === "LESS_EXTERNAL_FEES" || Boolean(rule?.deductVerifiedExternalFees);
  if (deductExternalFees && !evidence) return { before, externalFees: 0, refundable: 0, requiresEvidence: true };
  const externalFees = deductExternalFees ? round(evidence.externalFees) : 0;
  return { before, externalFees, refundable: round(Math.max(0, before - externalFees)), requiresEvidence: false };
};

const componentResult = ({ booking, pricing, componentPolicy, requestedAt, origin,
  noShow, approvedResolution, packageBooking }) => {
  const policy = plain(componentPolicy.policy || componentPolicy);
  const serviceType = String(componentPolicy.serviceType || pricing.serviceType || policy.serviceType || "")
    .toUpperCase().replace("ACCOMMODATION", "HOTEL");
  const gross = round(pricing.finalAllocated);
  const currency = String(pricing.currency || "").toUpperCase();
  const version = `${policy.policyCode}@${policy.version}`;
  const base = {
    sourceType: String(pricing.sourceType || componentPolicy.sourceType || "").toUpperCase(),
    sourceId: String(pricing.sourceId || componentPolicy.sourceId || ""),
    serviceType,
    policyVersion: version,
    eligible: true,
    blockedReason: "",
    grossPaid: gross,
    refundableBeforeDeductions: 0,
    penalties: 0,
    externalFees: 0,
    supplierCosts: 0,
    refundableAmount: 0,
    retainedAmount: gross,
    currency,
  };

  if (["COMPANY", "SUPPLIER"].includes(origin)) {
    if (approvedResolution && approvedResolution !== "FULL_REFUND") return { ...base, eligible: false,
      blockedReason: "ALTERNATIVE_RESOLUTION_APPLIED" };
    return { ...base, refundableBeforeDeductions: gross, refundableAmount: gross, retainedAmount: 0 };
  }

  if (serviceType === "VISA") {
    const fulfillment = fulfillmentFor(booking, componentPolicy, packageBooking);
    if (!fulfillment) return { ...base, eligible: false, blockedReason: "FULFILLMENT_STATE_MISSING" };
    const steps = getFulfillmentSteps("VISA");
    if (steps.indexOf(fulfillment.currentStep) >= steps.indexOf("VISA_ISSUED")) {
      const rule = policy.atOrAfterFulfillmentStep || {};
      const evidence = rule.deductVerifiedExternalFees ? confirmedEvidence(booking, componentPolicy) : null;
      const refund = refundAfterVerifiedExternalFees(gross, rule, evidence);
      if (refund.requiresEvidence) return { ...base, eligible: false, blockedReason: "COST_ASSESSMENT_REQUIRED" };
      return {
        ...base,
        eligible: refund.refundable > 0,
        blockedReason: refund.refundable > 0 ? "" : "VISA_ALREADY_ISSUED",
        refundableBeforeDeductions: refund.before,
        penalties: round(gross - refund.before),
        externalFees: refund.externalFees,
        refundableAmount: refund.refundable,
        retainedAmount: round(gross - refund.refundable),
      };
    }
    const rule = policy.beforeFulfillmentStep || {};
    const evidence = (rule.refundType === "LESS_EXTERNAL_FEES" || rule.deductVerifiedExternalFees)
      ? confirmedEvidence(booking, componentPolicy) : null;
    const refund = refundAfterVerifiedExternalFees(gross, rule, evidence);
    if (refund.requiresEvidence) return { ...base, eligible: false, blockedReason: "COST_ASSESSMENT_REQUIRED" };
    return { ...base,
      eligible: refund.refundable > 0,
      blockedReason: refund.refundable > 0 ? "" : "VISA_REFUND_NOT_ALLOWED",
      refundableBeforeDeductions: refund.before,
      penalties: round(gross - refund.before), externalFees: refund.externalFees,
      refundableAmount: refund.refundable, retainedAmount: round(gross - refund.refundable) };
  }

  if (serviceType === "EXTRA_SERVICE") {
    const fulfillment = fulfillmentFor(booking, componentPolicy, packageBooking);
    if (!fulfillment) return { ...base, eligible: false, blockedReason: "FULFILLMENT_STATE_MISSING" };
    const deductSupplierCosts = Boolean(policy.deductions?.irreversibleSupplierCostsAllowed);
    const evidence = deductSupplierCosts ? confirmedEvidence(booking, componentPolicy) : null;
    if (deductSupplierCosts && !evidence) {
      return { ...base, eligible: false, blockedReason: "COST_ASSESSMENT_REQUIRED" };
    }
    const supplierCosts = deductSupplierCosts ? round(evidence.supplierCosts) : 0;
    const percentageRule = fulfillment.startedAt
      ? policy.fulfillmentStarted
      : noShow
        ? policy.noShow
        : null;
    if (percentageRule) {
      const before = percentageAmount(gross, percentageRule.refundValue);
      const refundable = round(Math.max(0, before - supplierCosts));
      return {
        ...base,
        eligible: noShow || refundable > 0,
        blockedReason: noShow ? "NO_SHOW" : refundable > 0 ? "" : "FULFILLMENT_ALREADY_STARTED",
        refundableBeforeDeductions: before,
        penalties: round(gross - before),
        supplierCosts,
        refundableAmount: refundable,
        retainedAmount: round(gross - refundable),
      };
    }
    const anchor = new Date(policy.anchorAt);
    if (Number.isNaN(anchor.getTime())) return { ...base, eligible: false, blockedReason: "POLICY_ANCHOR_MISSING" };
    const hours = (anchor.getTime() - requestedAt.getTime()) / 3600000;
    const rule = ruleForHours(policy.windows, hours);
    const before = percentageAmount(gross, rule?.refundValue);
    const refundable = round(Math.max(0, before - supplierCosts));
    return { ...base, refundableBeforeDeductions: before,
      penalties: round(gross - before), supplierCosts, refundableAmount: refundable,
      retainedAmount: round(gross - refundable) };
  }

  if (noShow) {
    const before = percentageAmount(gross, policy.noShow?.refundValue);
    return {
      ...base,
      blockedReason: "NO_SHOW",
      refundableBeforeDeductions: before,
      penalties: round(gross - before),
      refundableAmount: before,
      retainedAmount: round(gross - before),
    };
  }
  const anchor = new Date(policy.anchorAt);
  if (Number.isNaN(anchor.getTime())) return { ...base, eligible: false, blockedReason: "POLICY_ANCHOR_MISSING" };
  const hours = (anchor.getTime() - requestedAt.getTime()) / 3600000;
  const rule = ruleForHours(policy.windows, hours);
  let before = 0;
  let penalties = gross;
  if (rule?.refundType === "ONE_NIGHT_PENALTY") {
    penalties = Math.min(gross, firstNightAmount(pricing));
    before = round(gross - penalties);
  } else {
    before = percentageAmount(gross, rule?.refundValue);
    penalties = round(gross - before);
  }
  return { ...base, refundableBeforeDeductions: before, penalties,
    refundableAmount: before, retainedAmount: penalties };
};

const financialTotals = (transactions = [], currency) => {
  let captured = 0;
  let refunded = 0;
  for (const transaction of transactions) {
    const transactionCurrency = String(transaction.currency || "").toUpperCase();
    for (const event of transaction.financialEvents || []) {
      const eventCurrency = String(event.currency || transactionCurrency).toUpperCase();
      if (eventCurrency !== currency) throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "currency");
      if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) captured += Number(event.amount || 0);
      if (event.type === FINANCIAL_EVENT_TYPES.REFUND) refunded += Number(event.amount || 0);
    }
  }
  return { grossPaid: round(captured), alreadyRefunded: round(refunded) };
};

const approvedCreditTransaction = (transactions = []) => transactions.find((transaction) =>
  String(transaction?.methodCode || "").toUpperCase() === PAYMENT_METHOD_CODES.CREDIT &&
  String(transaction?.status || "") === PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION &&
  String(transaction?.credit?.approvalStatus || "") === CREDIT_APPROVAL_STATUSES.APPROVED,
);

export const calculateCancellationEntitlement = ({ booking, paymentTransactions = [],
  requestedAt = new Date(), origin = "CUSTOMER", reason = "", noShow = false,
  approvedResolution = "", calculatedAt = new Date() }) => {
  const normalizedOrigin = String(origin || "").toUpperCase();
  const resolution = String(approvedResolution || "").toUpperCase();
  if (!ORIGINS.has(normalizedOrigin)) throw new AppError("CANCELLATION_ORIGIN_INVALID", 400, "origin");
  if (!RESOLUTIONS.has(resolution)) throw new AppError("CANCELLATION_ORIGIN_INVALID", 400, "approvedResolution");
  if (resolution && !["COMPANY", "SUPPLIER"].includes(normalizedOrigin)) {
    throw new AppError("CANCELLATION_ORIGIN_INVALID", 400, "approvedResolution");
  }
  const at = new Date(requestedAt);
  if (Number.isNaN(at.getTime())) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "requestedAt");
  const pricing = (booking.componentPricingSnapshots || []).map(plain);
  const policies = (booking.componentCancellationPolicies || []).map(plain);
  if (!pricing.length || !policies.length) {
    throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "componentPricingSnapshots");
  }
  const policyMap = new Map(policies.map((item) => [identity(item), item]));
  const currencies = new Set(pricing.map((item) => String(item.currency || "").toUpperCase()));
  if (currencies.size !== 1 || ![...currencies][0]) {
    throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "currency");
  }
  const currency = [...currencies][0];
  const packageBooking = String(booking.bookingContext || "").toUpperCase() !== "SERVICE";
  const breakdown = pricing.map((item) => {
    const componentPolicy = policyMap.get(identity(item));
    if (!componentPolicy) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "componentCancellationPolicies");
    return componentResult({ booking, pricing: item, componentPolicy, requestedAt: at,
      origin: normalizedOrigin, noShow: Boolean(noShow), approvedResolution: resolution,
      packageBooking });
  });
  const componentBlocking = breakdown.find((item) => ["COST_ASSESSMENT_REQUIRED", "FULFILLMENT_STATE_MISSING",
    "POLICY_ANCHOR_MISSING"].includes(item.blockedReason));
  const { grossPaid, alreadyRefunded } = financialTotals(paymentTransactions, currency);
  const creditTransaction = approvedCreditTransaction(paymentTransactions);
  const isCreditSettlement = Boolean(creditTransaction);
  const creditTotalAmount = round(breakdown.reduce((sum, item) => sum + item.grossPaid, 0));
  const ineligible = breakdown.find((item) => !item.eligible);
  const blockedReason = componentBlocking?.blockedReason || ineligible?.blockedReason ||
    (!isCreditSettlement && grossPaid <= 0 ? "CONFIRMED_CAPTURE_EVIDENCE_REQUIRED" : "");
  const refundableBeforeDeductions = round(breakdown.reduce((sum, item) => sum + item.refundableBeforeDeductions, 0));
  const penalties = round(breakdown.reduce((sum, item) => sum + item.penalties, 0));
  const externalFees = round(breakdown.reduce((sum, item) => sum + item.externalFees, 0));
  const supplierCosts = round(breakdown.reduce((sum, item) => sum + item.supplierCosts, 0));
  const totalEntitlement = round(breakdown.reduce((sum, item) => sum + item.refundableAmount, 0));
  const policyRetainedAmount = round(breakdown.reduce((sum, item) => sum + item.retainedAmount, 0));
  const remainingPaid = round(Math.max(0, grossPaid - alreadyRefunded));
  const refundNow = blockedReason ? 0 : round(Math.max(0,
    Math.min(remainingPaid, totalEntitlement - alreadyRefunded)));
  const retainedAmount = isCreditSettlement
    ? policyRetainedAmount
    : round(Math.max(0, grossPaid - alreadyRefunded - refundNow));
  const creditRemainingDebt = isCreditSettlement
    ? round(Math.max(0, retainedAmount - remainingPaid))
    : 0;
  return {
    requestedAt: at,
    origin: normalizedOrigin,
    reason: String(reason || "").trim().slice(0, 1000),
    noShow: Boolean(noShow),
    approvedResolution: resolution,
    eligible: !blockedReason,
    blockedReason,
    grossPaid,
    refundableBeforeDeductions,
    penalties,
    externalFees,
    supplierCosts,
    alreadyRefunded,
    refundableAmount: refundNow,
    refundNow,
    retainedAmount,
    isCreditSettlement,
    creditTotalAmount: isCreditSettlement ? creditTotalAmount : 0,
    creditRemainingDebt,
    creditRefundDue: isCreditSettlement ? refundNow : 0,
    creditRefundConfirmed: alreadyRefunded,
    currency,
    breakdown,
    policyVersions: [...new Set(breakdown.map((item) => item.policyVersion))].sort(),
    calculatedAt: new Date(calculatedAt),
  };
};

export const calculateAndPersistCancellationDecisionService = async ({ bookingId, origin,
  reason = "", noShow = false, approvedResolution = "", requestedAt, req,
  dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  const deps = {
    findBooking: (filter) => Booking.findOne(filter),
    findPayments: (filter) => PaymentTransaction.find(filter).select("currency +financialEvents"),
    saveDecision: (filter, decision) => Booking.findOneAndUpdate(filter,
      { $set: { cancellationDecision: decision }, $inc: { __v: 1 } },
      { new: true, runValidators: true }),
    createAudit: createAuditLog,
    now: () => new Date(),
    ...dependencies,
  };
  const booking = await deps.findBooking({ _id: bookingId, isDeleted: false });
  if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
  if (["PENDING_REVIEW", "APPROVED"].includes(booking.cancellationDecision?.reviewStatus)) {
    throw new AppError("CANCELLATION_REQUEST_ACTIVE", 409, "cancellationDecision.reviewStatus");
  }
  const payments = await deps.findPayments({ booking: booking._id, isDeleted: false });
  const now = deps.now();
  const decision = calculateCancellationEntitlement({ booking, paymentTransactions: payments,
    requestedAt: requestedAt || now, origin, reason, noShow, approvedResolution,
    calculatedAt: now });
  const updated = await deps.saveDecision({ _id: booking._id, isDeleted: false, __v: booking.__v }, decision);
  if (!updated) throw new AppError("FULFILLMENT_CONCURRENT_CHANGE", 409, "cancellationDecision");
  const audits = [
    deps.createAudit({ req, action: AUDIT_ACTIONS.CANCELLATION_REQUESTED,
      entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id,
      metadata: { origin: decision.origin, noShow: decision.noShow } }),
    deps.createAudit({ req, action: AUDIT_ACTIONS.CANCELLATION_POLICY_CALCULATED,
      entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id,
      before: booking.cancellationDecision ? { cancellationDecision: booking.cancellationDecision } : null,
      after: { cancellationDecision: decision },
      metadata: { policyVersions: decision.policyVersions } }),
  ];
  if (decision.noShow) audits.push(deps.createAudit({ req, action: AUDIT_ACTIONS.NO_SHOW_RECORDED,
    entity: AUDIT_ENTITIES.BOOKING, entityId: booking._id }));
  await Promise.all(audits);
  return decision;
};

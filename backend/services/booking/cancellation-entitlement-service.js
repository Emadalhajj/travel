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

const confirmedEvidence = (booking, component) => {
  const evidence = (booking.cancellationCostEvidence || []).find((item) =>
    identity(item) === identity(component) && item.assessmentStatus === "CONFIRMED");
  if (evidence && booking.paymentCurrencyQuote?.paymentCurrency) {
    const pricing = (booking.componentPricingSnapshots || []).find((item) => identity(item) === identity(component));
    if (!pricing || String(evidence.currency || "").toUpperCase() !== String(pricing.currency || "").toUpperCase()) {
      throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "cancellationCostEvidence.currency");
    }
  }
  return evidence;
};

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

// Allocate the exact, already-charged currency totals, never a live FX rate.
// Largest remainder makes the component allocations add up to the frozen quote.
const allocateMinor = (total, weights) => {
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum === 0n) {
    if (total !== 0n) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentCurrencyQuote");
    return weights.map(() => 0n);
  }
  const rows = weights.map((weight, index) => ({ index, value: total * weight / sum, remainder: total * weight % sum }));
  let remaining = total - rows.reduce((value, row) => value + row.value, 0n);
  const order = [...rows].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const row of order) { if (remaining <= 0n) break; row.value += 1n; remaining -= 1n; }
  return rows.map((row) => row.value);
};

// Allocate only from the approved decision's remaining policy entitlements.
// Ties are stable in snapshot order and no rounding unit can exceed its cap.
export const allocateApprovedFxRefund = ({ breakdown, amount, currency }) => {
  const total = minor(amount);
  const caps = breakdown.map((item) => minor(item.remainingRefundableAmount));
  if (total <= 0n || total > caps.reduce((a, b) => a + b, 0n)) {
    throw new AppError("CANCELLATION_OVERRIDE_INVALID", 409, "approvedRefundAmount");
  }
  return allocateMinor(total, caps).map((value, index) => value ? {
    sourceType: breakdown[index].sourceType, sourceId: breakdown[index].sourceId,
    amount: Number(value) / 100, currency,
  } : null).filter(Boolean);
};
const minor = (amount) => {
  const value = Number(amount);
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(cents) || Math.abs(value - cents / 100) > 1e-8) {
    throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentCurrencyQuote");
  }
  return BigInt(cents);
};
const allocateFrozenQuote = (breakdown, quote) => {
  const currency = String(quote.paymentCurrency || "").toUpperCase();
  const conversions = Array.isArray(quote.conversions) ? quote.conversions : [];
  if (!currency || !conversions.length || new Set(conversions.map((row) => row.fromCurrency)).size !== conversions.length ||
      new Set(breakdown.map(identity)).size !== breakdown.length) {
    throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentCurrencyQuote");
  }
  let total = 0n;
  const allocated = new Array(breakdown.length);
  for (const conversion of conversions) {
    const entries = breakdown.map((item, index) => ({ item, index })).filter(({ item }) => item.currency === conversion.fromCurrency);
    if (!entries.length || conversion.toCurrency !== currency || !/^\d+$/.test(String(conversion.convertedMinorUnits))) {
      throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentCurrencyQuote");
    }
    const sourceAmounts = entries.map(({ item }) => minor(item.grossPaid));
    if (sourceAmounts.reduce((a, b) => a + b, 0n) !== minor(conversion.sourceTotal)) {
      throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "componentPricingSnapshots");
    }
    const converted = BigInt(conversion.convertedMinorUnits);
    total += converted;
    const shares = allocateMinor(converted, sourceAmounts);
    entries.forEach(({ item, index }, i) => {
      const refund = minor(item.refundableAmount);
      let penalty = minor(item.penalties);
      const external = minor(item.externalFees);
      const supplier = minor(item.supplierCosts);
      if (!item.eligible && refund + penalty + external + supplier < sourceAmounts[i]) {
        penalty += sourceAmounts[i] - refund - penalty - external - supplier;
      }
      if (refund + penalty + external + supplier !== sourceAmounts[i]) {
        throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "componentPricingSnapshots");
      }
      const [paidRefund, paidPenalty, paidExternal, paidSupplier] = allocateMinor(shares[i], [refund, penalty, external, supplier]);
      const money = (value) => Number(value) / 100;
      allocated[index] = { ...item, originalCurrency: item.currency, originalGrossPaid: item.grossPaid,
        originalRefundableAmount: item.refundableAmount, currency, grossPaid: money(shares[i]),
        refundableAmount: money(paidRefund), penalties: money(paidPenalty), externalFees: money(paidExternal),
        supplierCosts: money(paidSupplier), refundableBeforeDeductions: money(paidRefund + paidExternal + paidSupplier),
        retainedAmount: money(paidPenalty + paidExternal + paidSupplier) };
    });
  }
  if (allocated.filter(Boolean).length !== breakdown.length || !/^\d+$/.test(String(quote.totalMinorUnits)) || total !== BigInt(quote.totalMinorUnits) || total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentCurrencyQuote");
  }
  return allocated;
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
  const fxQuote = booking.paymentCurrencyQuote?.paymentCurrency ? plain(booking.paymentCurrencyQuote) : null;
  if ((!fxQuote && currencies.size !== 1) || ![...currencies][0]) {
    throw new AppError("CANCELLATION_CURRENCY_INCONSISTENT", 409, "currency");
  }
  const currency = fxQuote ? String(fxQuote.paymentCurrency).toUpperCase() : [...currencies][0];
  const packageBooking = String(booking.bookingContext || "").toUpperCase() !== "SERVICE";
  let breakdown = pricing.map((item) => {
    const componentPolicy = policyMap.get(identity(item));
    if (!componentPolicy) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "componentCancellationPolicies");
    return componentResult({ booking, pricing: item, componentPolicy, requestedAt: at,
      origin: normalizedOrigin, noShow: Boolean(noShow), approvedResolution: resolution,
      packageBooking });
  });
  if (fxQuote) breakdown = allocateFrozenQuote(breakdown, fxQuote);
  const componentBlocking = breakdown.find((item) => ["COST_ASSESSMENT_REQUIRED", "FULFILLMENT_STATE_MISSING",
    "POLICY_ANCHOR_MISSING"].includes(item.blockedReason));
  const { grossPaid, alreadyRefunded } = financialTotals(paymentTransactions, currency);
  if (fxQuote) {
    const remainingByComponent = new Map(breakdown.map((item) => [identity(item), 0n]));
    for (const transaction of paymentTransactions) {
      if (transaction.financialOperation?.type === "REFUND" &&
          ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(transaction.financialOperation.status)) {
        throw new AppError("PAYMENT_OPERATION_IN_PROGRESS", 409, "financialOperation");
      }
      for (const event of transaction.financialEvents || []) {
        if (event.type !== FINANCIAL_EVENT_TYPES.REFUND) continue;
        const allocations = event.componentAllocations;
        if (!Array.isArray(allocations) || !allocations.length) {
          throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
        }
        const seen = new Set(); let sum = 0n;
        for (const allocation of allocations) {
          const key = identity(allocation); const value = minor(allocation.amount);
          if (!remainingByComponent.has(key) || seen.has(key) || value <= 0n || String(allocation.currency || "").toUpperCase() !== currency) {
            throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
          }
          seen.add(key); sum += value;
          remainingByComponent.set(key, remainingByComponent.get(key) + value);
        }
        if (sum !== minor(event.amount)) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
      }
    }
    breakdown = breakdown.map((item) => {
      const refunded = remainingByComponent.get(identity(item));
      const entitlement = minor(item.refundableAmount);
      if (refunded > entitlement) throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
      return { ...item, alreadyRefundedAmount: Number(refunded) / 100,
        remainingRefundableAmount: Number(entitlement - refunded) / 100 };
    });
  }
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
  const availableEntitlement = fxQuote
    ? round(breakdown.reduce((sum, item) => sum + item.remainingRefundableAmount, 0))
    : totalEntitlement - alreadyRefunded;
  const refundNow = blockedReason ? 0 : round(Math.max(0,
    Math.min(remainingPaid, availableEntitlement)));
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
    findPayments: (filter) => PaymentTransaction.find(filter).select("currency +financialEvents +financialOperation"),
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

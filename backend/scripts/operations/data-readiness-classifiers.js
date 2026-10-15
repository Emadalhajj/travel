import { INVENTORY_HOLD_STATUSES, TERMINAL_INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";

const asId = (value) => String(value?._id || value || "").trim();
const presentArray = (value) => Array.isArray(value) && value.length > 0;
const finite = (value) => Number.isFinite(Number(value));
const unique = (values) => new Set(values).size === values.length;
const result = (classification, reasonCodes = [], safePatch = null) => ({
  classification,
  reasonCodes: [...new Set(reasonCodes)].sort(),
  ...(safePatch ? { safePatch } : {}),
});

export const DATA_CLASSIFICATIONS = Object.freeze({
  UMRAH: Object.freeze({ SAFE: "SAFE", ADMIN_REVIEW: "ADMIN_REVIEW", INVALID: "INVALID" }),
  BOOKING: Object.freeze({
    SAFE_TO_BACKFILL: "SAFE_TO_BACKFILL",
    ADMIN_REVIEW: "ADMIN_REVIEW",
    HISTORICAL_READ_ONLY: "HISTORICAL_READ_ONLY",
    CANNOT_MIGRATE: "CANNOT_MIGRATE",
  }),
  RECORD: Object.freeze({ SAFE: "SAFE", ADMIN_REVIEW: "ADMIN_REVIEW", INVALID: "INVALID" }),
});

export const classifyUmrahProgram = (program = {}) => {
  const items = Array.isArray(program.items) ? program.items : [];
  const reasons = [];
  if (!items.length) return result("INVALID", ["NO_PACKAGE_COMPONENTS"]);
  const identities = items.map((item) => `${String(item.category || "").toUpperCase()}:${asId(item.productId)}`);
  if (identities.some((identity) => identity.endsWith(":"))) reasons.push("MISSING_COMPONENT_IDENTITY");
  if (!unique(identities)) reasons.push("DUPLICATE_COMPONENT_IDENTITY");
  const weights = items.map((item) => item.refundAllocationWeight == null || item.refundAllocationWeight === ""
    ? null : Number(item.refundAllocationWeight));
  if (items.some((item) => item.refundAllocationWeight == null || item.refundAllocationWeight === "")) {
    reasons.push("MISSING_REFUND_ALLOCATION_WEIGHT");
  }
  if (weights.some((weight) => weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 100))) {
    reasons.push("INVALID_REFUND_ALLOCATION_WEIGHT");
  }
  const total = Math.round(weights.reduce((sum, weight) => sum + (Number.isFinite(weight) ? weight : 0), 0) * 1e6) / 1e6;
  if (total !== 100) reasons.push("REFUND_ALLOCATION_TOTAL_NOT_100");
  if (reasons.some((code) => ["NO_PACKAGE_COMPONENTS", "MISSING_COMPONENT_IDENTITY", "DUPLICATE_COMPONENT_IDENTITY", "INVALID_REFUND_ALLOCATION_WEIGHT"].includes(code))) {
    return result("INVALID", reasons);
  }
  return reasons.length ? result("ADMIN_REVIEW", reasons) : result("SAFE");
};

const policyNeedsCostEvidence = (policyEntry = {}) => {
  const policy = policyEntry.policy || policyEntry;
  const serviceType = String(policyEntry.serviceType || policy.serviceType || "").toUpperCase();
  return serviceType === "VISA" ||
    (serviceType === "EXTRA_SERVICE" && policy.deductions?.irreversibleSupplierCostsAllowed === true);
};

const hasCostAssessment = (booking, policyEntry) => {
  const sourceType = String(policyEntry.sourceType || "").toUpperCase();
  const sourceId = String(policyEntry.sourceId || "");
  return (booking.cancellationCostEvidence || []).some((entry) =>
    String(entry.sourceType || "").toUpperCase() === sourceType &&
    String(entry.sourceId || "") === sourceId &&
    ["PENDING", "CONFIRMED"].includes(String(entry.assessmentStatus || "").toUpperCase()));
};

export const classifyBookingReadiness = ({ booking = {}, sourceDraft = null } = {}) => {
  const missing = [];
  if (!booking.cancellationPolicySnapshot) missing.push("cancellationPolicySnapshot");
  if (!presentArray(booking.componentPricingSnapshots)) missing.push("componentPricingSnapshots");
  if (String(booking.bookingContext || "").toUpperCase() !== "SERVICE" && !presentArray(booking.componentFulfillmentStates)) {
    missing.push("componentFulfillmentStates");
  }
  if (!booking.termsAcceptance?.accepted || !booking.termsAcceptance?.acceptedAt || !booking.termsAcceptance?.evidenceHash) {
    missing.push("termsAcceptance");
  }
  const policyEntries = presentArray(booking.componentCancellationPolicies)
    ? booking.componentCancellationPolicies
    : booking.cancellationPolicySnapshot ? [booking.cancellationPolicySnapshot] : [];
  const costMissing = policyEntries.filter(policyNeedsCostEvidence)
    .filter((entry) => !hasCostAssessment(booking, entry));
  if (costMissing.length) missing.push("requiredCostEvidence");
  if (!missing.length) return result("SAFE_TO_BACKFILL", ["BASELINES_COMPLETE"], {});

  if (["completed", "cancelled"].includes(String(booking.bookingStatus || "").toLowerCase())) {
    return result("HISTORICAL_READ_ONLY", missing.map((field) => `MISSING_${field.toUpperCase()}`));
  }
  if (missing.includes("requiredCostEvidence")) {
    return result("ADMIN_REVIEW", ["REQUIRED_COST_EVIDENCE_MISSING", ...missing
      .filter((field) => field !== "requiredCostEvidence")
      .map((field) => `MISSING_${field.toUpperCase()}`)]);
  }
  if (!sourceDraft || (booking.sourceDraft && asId(booking.sourceDraft) !== asId(sourceDraft))) {
    return result("CANNOT_MIGRATE", ["TRUSTED_SOURCE_DRAFT_UNAVAILABLE", ...missing.map((field) => `MISSING_${field.toUpperCase()}`)]);
  }

  const safePatch = {};
  const unresolved = [];
  if (missing.includes("cancellationPolicySnapshot")) {
    if (sourceDraft.cancellationPolicySnapshot) {
      safePatch.cancellationPolicySnapshot = sourceDraft.cancellationPolicySnapshot;
      safePatch.componentCancellationPolicies = sourceDraft.componentCancellationPolicies || [];
    } else unresolved.push("POLICY_SNAPSHOT_NOT_PROVEN");
  }
  if (missing.includes("componentPricingSnapshots")) {
    if (presentArray(sourceDraft.componentPricingSnapshots)) safePatch.componentPricingSnapshots = sourceDraft.componentPricingSnapshots;
    else unresolved.push("COMPONENT_PRICING_NOT_PROVEN");
  }
  if (missing.includes("termsAcceptance")) {
    if (sourceDraft.termsAcceptance?.accepted && sourceDraft.termsAcceptance?.acceptedAt && sourceDraft.termsAcceptance?.evidenceHash) {
      safePatch.termsAcceptance = sourceDraft.termsAcceptance;
    } else unresolved.push("TERMS_ACCEPTANCE_NOT_PROVEN");
  }
  if (missing.includes("componentFulfillmentStates")) {
    const untouched = !booking.fulfillment?.startedAt &&
      ["pending", ""].includes(String(booking.fulfillment?.status || "").toLowerCase());
    if (untouched && presentArray(sourceDraft.componentPricingSnapshots)) {
      safePatch.__buildInitialComponentFulfillmentStates = true;
    } else unresolved.push("COMPONENT_FULFILLMENT_HISTORY_AMBIGUOUS");
  }
  return unresolved.length
    ? result("ADMIN_REVIEW", unresolved)
    : result("SAFE_TO_BACKFILL", ["TRUSTED_SOURCE_DRAFT_PROVEN"], safePatch);
};

export const classifyCouponReadiness = ({ coupon = {}, terminalPaymentIds = [] } = {}) => {
  const records = Array.isArray(coupon.usageRecords) ? coupon.usageRecords : [];
  const reasons = [];
  const references = records.map((entry) => asId(entry.paymentTransaction)).filter(Boolean);
  if (!unique(references)) reasons.push("DUPLICATE_PAYMENT_TRANSACTION_REFERENCE");
  const committed = records.filter(({ state }) => state === "COMMITTED");
  if (!finite(coupon.usageCount) || Number(coupon.usageCount) !== committed.length) reasons.push("USAGE_COUNT_MISMATCH");
  const terminal = new Set(terminalPaymentIds.map(asId));
  records.forEach((entry) => {
    if (!entry.paymentTransaction) reasons.push("MISSING_PAYMENT_TRANSACTION_REFERENCE");
    if (entry.state === "CLAIMED" && terminal.has(asId(entry.paymentTransaction))) reasons.push("CLAIMED_FOR_TERMINAL_PAYMENT");
    if (entry.state === "COMMITTED" && (!entry.committedAt || entry.releasedAt || !entry.booking)) reasons.push("INVALID_COMMITTED_RECORD");
    if (entry.state === "RELEASED" && (!entry.releasedAt || entry.committedAt)) reasons.push("INVALID_RELEASED_RECORD");
    if (!['CLAIMED', 'COMMITTED', 'RELEASED'].includes(entry.state)) reasons.push("UNKNOWN_USAGE_STATE");
  });
  const invalid = reasons.some((code) => ["DUPLICATE_PAYMENT_TRANSACTION_REFERENCE", "MISSING_PAYMENT_TRANSACTION_REFERENCE", "UNKNOWN_USAGE_STATE"].includes(code));
  return result(invalid ? "INVALID" : reasons.length ? "ADMIN_REVIEW" : "SAFE", reasons);
};

export const classifyInventoryReadiness = ({ inventory = {}, expectedReserved = null } = {}) => {
  const reasons = [];
  const total = Number(inventory.total);
  const reserved = Number(inventory.reserved);
  const blocked = Number(inventory.blocked);
  const available = Number(inventory.available);
  if (![total, reserved, blocked, available].every(Number.isFinite)) reasons.push("NON_NUMERIC_COUNTER");
  if ([total, reserved, blocked, available].some((value) => value < 0)) reasons.push("NEGATIVE_COUNTER");
  if (reserved + blocked > total) reasons.push("RESERVED_AND_BLOCKED_EXCEED_TOTAL");
  if (available !== total - reserved - blocked) reasons.push("AVAILABLE_COUNTER_MISMATCH");
  if (expectedReserved != null && Number(expectedReserved) !== reserved) reasons.push("RESERVED_SOURCE_MISMATCH");
  return result(reasons.length ? "INVALID" : "SAFE", reasons);
};

export const classifyInventoryHoldReadiness = ({ hold = {}, ownerExists = true } = {}) => {
  const reasons = [];
  const status = String(hold.status || "");
  const terminal = TERMINAL_INVENTORY_HOLD_STATUSES.includes(status);
  if (hold.isActive && !ownerExists) reasons.push("ORPHAN_ACTIVE_HOLD");
  if (terminal && hold.isActive) reasons.push("TERMINAL_HOLD_STILL_ACTIVE");
  if (!terminal && !hold.isActive && status !== INVENTORY_HOLD_STATUSES.RELEASE_FAILED) reasons.push("NONTERMINAL_HOLD_INACTIVE");
  if (status === INVENTORY_HOLD_STATUSES.COMMITTED && !hold.committedAt) reasons.push("COMMITTED_AT_MISSING");
  if ([INVENTORY_HOLD_STATUSES.RELEASED, INVENTORY_HOLD_STATUSES.EXPIRED].includes(status) && !hold.releasedAt) reasons.push("RELEASED_AT_MISSING");
  const reservations = Array.isArray(hold.inventoryReservations) ? hold.inventoryReservations : [];
  const identities = reservations.map((entry) => `${entry.inventoryType}:${asId(entry.itemId)}:${entry.date || `${entry.startDate}:${entry.endDate}`}`);
  if (!unique(identities)) reasons.push("DUPLICATE_RESERVATION_IDENTITY");
  if (reservations.some((entry) => entry.releasedAt) && reservations.some((entry) => !entry.releasedAt)) reasons.push("PARTIAL_RELEASE_INCONSISTENCY");
  const invalid = reasons.some((code) => ["ORPHAN_ACTIVE_HOLD", "TERMINAL_HOLD_STILL_ACTIVE", "DUPLICATE_RESERVATION_IDENTITY"].includes(code));
  return result(invalid ? "INVALID" : reasons.length ? "ADMIN_REVIEW" : "SAFE", reasons);
};

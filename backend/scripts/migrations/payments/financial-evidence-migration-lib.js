import { AUDIT_ACTIONS } from "../../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../../constants/audit/audit-entities.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../../constants/payments/payment-financial-events.js";
import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
} from "../../../constants/payments/payment-transaction-statuses.js";
import { PAYMENT_TRANSACTION_EVENT_CODES } from "../../../constants/payments/payment-transaction-events.js";

export const FINANCIAL_EVIDENCE_CLASSIFICATIONS = Object.freeze({
  ALREADY_COMPLETE: "ALREADY_COMPLETE",
  PROVABLE: "PROVABLE",
  MANUAL_REVIEW: "MANUAL_REVIEW",
  INVALID: "INVALID",
});

const CAPTURED_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
  PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
  PAYMENT_TRANSACTION_STATUSES.REFUNDED,
  PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
  LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
]);

const asString = (value) => String(value ?? "").trim();
const asUpper = (value) => asString(value).toUpperCase();
const asAmount = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};
const asDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date : null;
};
const sameId = (left, right) => asString(left) === asString(right);

const sumByType = (events, type) => events
  .filter((event) => event.type === type)
  .reduce((sum, event) => sum + Number(event.amount || 0), 0);

const buildCandidate = ({
  transaction,
  sourceKind,
  sourceId,
  type,
  amount,
  currency,
  occurredAt,
  providerReference,
}) => ({
  operationKey: `migration:payment:${asString(transaction._id)}:${type.toLowerCase()}:${sourceKind}:${sourceId}`,
  type,
  amount,
  currency,
  occurredAt,
  evidenceSource: FINANCIAL_EVIDENCE_SOURCES.MIGRATION,
  providerReference: asString(providerReference),
  source: { kind: sourceKind, id: asString(sourceId) },
});

const auditType = (action) => {
  if ([AUDIT_ACTIONS.CAPTURE, AUDIT_ACTIONS.BANK_TRANSFER_APPROVE].includes(action)) {
    return FINANCIAL_EVENT_TYPES.CAPTURE;
  }
  if (action === AUDIT_ACTIONS.REFUND) return FINANCIAL_EVENT_TYPES.REFUND;
  return null;
};

const timelineType = (eventCode) => {
  if ([
    PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CAPTURED,
    PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_APPROVED,
  ].includes(eventCode)) return FINANCIAL_EVENT_TYPES.CAPTURE;
  if (eventCode === PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_REFUNDED) {
    return FINANCIAL_EVENT_TYPES.REFUND;
  }
  return null;
};

const inspectAudit = ({ transaction, audit, index }) => {
  const type = auditType(audit?.action);
  if (!type) return { ignored: true };
  if (audit?.entity && audit.entity !== AUDIT_ENTITIES.PAYMENT_TRANSACTION) {
    return { invalid: "AUDIT_ENTITY_MISMATCH" };
  }
  if (
    audit?.entity === AUDIT_ENTITIES.PAYMENT_TRANSACTION &&
    audit?.entityId &&
    !sameId(audit.entityId, transaction._id)
  ) {
    return { invalid: "AUDIT_TRANSACTION_MISMATCH" };
  }

  const providerResult = audit?.metadata?.providerResult || {};
  const currency = asUpper(providerResult.currency || audit?.after?.currency || transaction.currency);
  const amount = type === FINANCIAL_EVENT_TYPES.REFUND
    ? asAmount(providerResult.amount)
    : asAmount(providerResult.amount || audit?.after?.amount || transaction.amount);
  const occurredAt = asDate(
    providerResult.timestamp || audit?.after?.verifiedAt || audit?.createdAt,
  );

  if (!amount) return { ambiguous: `${type}_AMOUNT_NOT_PROVEN` };
  if (!occurredAt) return { ambiguous: `${type}_OCCURRED_AT_NOT_PROVEN` };
  if (!currency) return { invalid: `${type}_CURRENCY_MISSING` };

  return {
    candidate: buildCandidate({
      transaction,
      sourceKind: "audit",
      sourceId: audit?._id || index,
      type,
      amount,
      currency,
      occurredAt,
      providerReference: type === FINANCIAL_EVENT_TYPES.REFUND
        ? providerResult.providerReference || providerResult.operationReference
        : providerResult.providerReference ||
          providerResult.referencedPaymentId ||
          audit?.after?.providerReference ||
          audit?.after?.transferReference ||
          transaction.providerReference ||
          transaction.transferReference,
    }),
  };
};

const inspectTimeline = ({ transaction, event, index, hasAuditType }) => {
  const type = timelineType(event?.eventCode);
  if (!type || hasAuditType(type)) return { ignored: true };
  if (type === FINANCIAL_EVENT_TYPES.REFUND) {
    return {
      ambiguous: asDate(event?.createdAt)
        ? "REFUND_TIMELINE_HAS_NO_AMOUNT"
        : "REFUND_AMOUNT_AND_OCCURRED_AT_NOT_PROVEN",
    };
  }
  const amount = asAmount(transaction.amount);
  const currency = asUpper(transaction.currency);
  const occurredAt = asDate(event?.createdAt);
  if (!amount || !currency || !occurredAt) {
    return { ambiguous: "CAPTURE_TIMELINE_INCOMPLETE" };
  }
  return {
    candidate: buildCandidate({
      transaction,
      sourceKind: "timeline",
      sourceId: event?._id || index,
      type,
      amount,
      currency,
      occurredAt,
      providerReference: event?.providerReference || transaction.providerReference,
    }),
  };
};

const validateEvidence = ({ transaction, events }) => {
  const reasons = [];
  const currency = asUpper(transaction.currency);
  const transactionAmount = asAmount(transaction.amount);

  events.forEach((event) => {
    if (!asAmount(event.amount)) reasons.push("INVALID_EVENT_AMOUNT");
    if (!asDate(event.occurredAt)) reasons.push("INVALID_EVENT_OCCURRED_AT");
    if (!currency || asUpper(event.currency) !== currency) reasons.push("EVENT_CURRENCY_MISMATCH");
  });

  const captured = sumByType(events, FINANCIAL_EVENT_TYPES.CAPTURE);
  const refunded = sumByType(events, FINANCIAL_EVENT_TYPES.REFUND);
  if (transactionAmount && captured > transactionAmount) reasons.push("CAPTURE_EXCEEDS_TRANSACTION");
  if (refunded > captured) reasons.push("REFUND_EXCEEDS_CAPTURED");

  return { reasons: [...new Set(reasons)], captured, refunded };
};

const consolidateCorrelatedCandidates = (candidates) => {
  const consolidated = [];
  const byProviderOperation = new Map();
  const invalid = [];
  const ambiguous = [];

  candidates.forEach((candidate) => {
    if (!candidate.providerReference) {
      consolidated.push(candidate);
      return;
    }
    const key = `${candidate.type}\u0000${candidate.providerReference}`;
    const previous = byProviderOperation.get(key);
    if (!previous) {
      byProviderOperation.set(key, candidate);
      consolidated.push(candidate);
      return;
    }
    if (
      previous.amount !== candidate.amount ||
      previous.currency !== candidate.currency
    ) {
      invalid.push("PROVIDER_REFERENCE_EVIDENCE_CONFLICT");
      return;
    }
    if (previous.occurredAt.getTime() !== candidate.occurredAt.getTime()) {
      ambiguous.push("PROVIDER_REFERENCE_TIME_CONFLICT");
    }
  });

  return { candidates: consolidated, invalid, ambiguous };
};

const coverageReasons = ({ transaction, captured, refunded }) => {
  const reasons = [];
  if (CAPTURED_STATUSES.has(transaction.status) && captured <= 0) {
    reasons.push("CONFIRMED_CAPTURE_NOT_PROVEN");
  }
  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REFUNDED && refunded !== captured) {
    reasons.push("FULL_REFUND_NOT_PROVEN");
  }
  if (
    transaction.status === PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED &&
    (refunded <= 0 || refunded >= captured)
  ) {
    reasons.push("PARTIAL_REFUND_NOT_PROVEN");
  }
  return reasons;
};

export const classifyLegacyFinancialEvidence = ({
  transaction = {},
  auditLogs = [],
} = {}) => {
  const existing = Array.isArray(transaction.financialEvents)
    ? transaction.financialEvents
    : [];
  const auditInspections = auditLogs.map((audit, index) =>
    inspectAudit({ transaction, audit, index }));
  const invalidReasons = auditInspections.flatMap(({ invalid }) => invalid ? [invalid] : []);
  const ambiguousReasons = auditInspections.flatMap(({ ambiguous }) => ambiguous ? [ambiguous] : []);
  const auditCandidates = auditInspections.flatMap(({ candidate }) => candidate ? [candidate] : []);
  const auditTypes = new Set(auditCandidates.map(({ type }) => type));
  const timelineInspections = (transaction.events || []).map((event, index) =>
    inspectTimeline({
      transaction,
      event,
      index,
      hasAuditType: (type) => auditTypes.has(type),
    }));
  invalidReasons.push(...timelineInspections.flatMap(({ invalid }) => invalid ? [invalid] : []));
  ambiguousReasons.push(...timelineInspections.flatMap(({ ambiguous }) => ambiguous ? [ambiguous] : []));
  const discoveredCandidates = [
    ...auditCandidates,
    ...timelineInspections.flatMap(({ candidate }) => candidate ? [candidate] : []),
  ];
  const consolidated = consolidateCorrelatedCandidates(discoveredCandidates);
  const candidates = consolidated.candidates;
  invalidReasons.push(...consolidated.invalid);
  ambiguousReasons.push(...consolidated.ambiguous);

  const existingValidation = validateEvidence({ transaction, events: existing });
  const candidateValidation = validateEvidence({ transaction, events: candidates });
  invalidReasons.push(...existingValidation.reasons, ...candidateValidation.reasons);

  if (invalidReasons.length) {
    return {
      classification: FINANCIAL_EVIDENCE_CLASSIFICATIONS.INVALID,
      reasons: [...new Set(invalidReasons)],
      candidates: [],
      provenEvidence: candidates,
    };
  }

  if (existing.length) {
    const missing = coverageReasons({
      transaction,
      captured: existingValidation.captured,
      refunded: existingValidation.refunded,
    });
    return {
      classification: missing.length
        ? FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW
        : FINANCIAL_EVIDENCE_CLASSIFICATIONS.ALREADY_COMPLETE,
      reasons: [...new Set([...ambiguousReasons, ...missing])],
      candidates: [],
      provenEvidence: candidates,
    };
  }

  const missing = coverageReasons({
    transaction,
    captured: candidateValidation.captured,
    refunded: candidateValidation.refunded,
  });
  if (ambiguousReasons.length || missing.length) {
    return {
      classification: FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW,
      reasons: [...new Set([...ambiguousReasons, ...missing])],
      candidates,
      provenEvidence: candidates,
    };
  }

  return {
    classification: candidates.length
      ? FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE
      : FINANCIAL_EVIDENCE_CLASSIFICATIONS.ALREADY_COMPLETE,
    reasons: [],
    candidates,
    provenEvidence: candidates,
  };
};

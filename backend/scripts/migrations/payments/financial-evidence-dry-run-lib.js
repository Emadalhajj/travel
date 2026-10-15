import {
  classifyLegacyFinancialEvidence,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
} from "./financial-evidence-migration-lib.js";
import { FINANCIAL_EVENT_TYPES } from "../../../constants/payments/payment-financial-events.js";

const CLASSIFICATIONS = Object.freeze(
  Object.values(FINANCIAL_EVIDENCE_CLASSIFICATIONS),
);

const emptyCounts = () => Object.fromEntries(
  CLASSIFICATIONS.map((classification) => [classification, 0]),
);

const asString = (value) => String(value ?? "").trim();

export const assertFinancialEvidenceDryRunMode = (args = []) => {
  if (args.includes("--execute")) {
    throw new Error("Phase 2C.2 is read-only; --execute is not supported");
  }
  return "dry-run";
};

export const getFinancialEvidenceRelevantTypes = (transaction, result) => {
  const types = new Set([
    ...(transaction.financialEvents || []).map(({ type }) => type),
    ...(result.candidates || []).map(({ type }) => type),
  ]);
  for (const reason of result.reasons || []) {
    if (reason.includes("CAPTURE")) types.add(FINANCIAL_EVENT_TYPES.CAPTURE);
    if (reason.includes("REFUND")) types.add(FINANCIAL_EVENT_TYPES.REFUND);
  }
  return [...types].filter((type) => Object.values(FINANCIAL_EVENT_TYPES).includes(type));
};

export const getFinancialEvidenceAffectedPeriod = (transaction, result) => {
  if ((result.reasons || []).some((reason) => reason.includes("OCCURRED_AT"))) {
    return "UNKNOWN";
  }
  const dates = [
    ...(transaction.financialEvents || []),
    ...(result.candidates || []),
  ]
    .map(({ occurredAt }) => new Date(occurredAt))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((left, right) => left - right);
  if (!dates.length) return "UNKNOWN";
  const month = (date) => date.toISOString().slice(0, 7);
  const from = month(dates[0]);
  const to = month(dates.at(-1));
  return from === to ? from : `${from}..${to}`;
};

const sortRecord = (record) => Object.fromEntries(
  Object.entries(record).sort(([left], [right]) => left.localeCompare(right)),
);

export const createFinancialEvidenceDryRunReport = () => ({
  mode: "dry-run",
  summary: {
    transactionsScanned: 0,
    historicalEventsDetected: 0,
    classifications: emptyCounts(),
    wouldAppend: 0,
    wouldUpdateTransactions: 0,
    databaseWrites: 0,
  },
  byType: {
    [FINANCIAL_EVENT_TYPES.CAPTURE]: emptyCounts(),
    [FINANCIAL_EVENT_TYPES.REFUND]: emptyCounts(),
  },
  byCurrency: {},
  reasonBreakdown: {},
  unresolvedHistoricalEvidence: {
    manualReview: 0,
    invalid: 0,
    affectedPeriods: {},
  },
  reviewDetails: [],
});

const addResultToReport = ({ report, transaction, result }) => {
  const classification = result.classification;
  if (!CLASSIFICATIONS.includes(classification)) {
    throw new Error(`Unknown financial evidence classification: ${classification}`);
  }

  report.summary.transactionsScanned += 1;
  report.summary.historicalEventsDetected +=
    (transaction.financialEvents || []).length + (result.candidates || []).length;
  report.summary.classifications[classification] += 1;
  if (classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE) {
    report.summary.wouldAppend += result.candidates.length;
  }

  const types = getFinancialEvidenceRelevantTypes(transaction, result);
  types.forEach((type) => {
    report.byType[type][classification] += 1;
  });

  const currency = asString(transaction.currency).toUpperCase() || "UNKNOWN";
  report.byCurrency[currency] ||= emptyCounts();
  report.byCurrency[currency][classification] += 1;

  for (const reason of result.reasons || []) {
    report.reasonBreakdown[reason] = (report.reasonBreakdown[reason] || 0) + 1;
  }

  const unresolved = [
    FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW,
    FINANCIAL_EVIDENCE_CLASSIFICATIONS.INVALID,
  ].includes(classification);
  if (!unresolved) return;

  const affectedPeriod = getFinancialEvidenceAffectedPeriod(transaction, result);
  if (classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW) {
    report.unresolvedHistoricalEvidence.manualReview += 1;
  } else {
    report.unresolvedHistoricalEvidence.invalid += 1;
  }
  report.unresolvedHistoricalEvidence.affectedPeriods[affectedPeriod] =
    (report.unresolvedHistoricalEvidence.affectedPeriods[affectedPeriod] || 0) + 1;
  report.reviewDetails.push({
    transactionId: asString(transaction._id),
    bookingId: asString(transaction.booking) || null,
    classification,
    reasonCodes: [...new Set(result.reasons || [])].sort(),
    currency,
    types: types.sort(),
    affectedPeriod,
  });
};

const finalizeReport = (report) => {
  report.byCurrency = sortRecord(report.byCurrency);
  report.reasonBreakdown = sortRecord(report.reasonBreakdown);
  report.unresolvedHistoricalEvidence.affectedPeriods = sortRecord(
    report.unresolvedHistoricalEvidence.affectedPeriods,
  );
  report.reviewDetails.sort((left, right) =>
    left.transactionId.localeCompare(right.transactionId));
  return report;
};

export const runFinancialEvidenceDryRun = async ({
  readTransactionBatch,
  readAuditLogsForTransactionIds,
  batchSize = 200,
  scope = {},
  classify = classifyLegacyFinancialEvidence,
} = {}) => {
  if (typeof readTransactionBatch !== "function") {
    throw new TypeError("readTransactionBatch is required");
  }
  if (typeof readAuditLogsForTransactionIds !== "function") {
    throw new TypeError("readAuditLogsForTransactionIds is required");
  }
  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 1000) {
    throw new RangeError("batchSize must be an integer between 1 and 1000");
  }

  const report = createFinancialEvidenceDryRunReport();
  let afterId = null;
  while (true) {
    const transactions = await readTransactionBatch({ afterId, limit: batchSize, scope });
    if (!Array.isArray(transactions)) throw new TypeError("Transaction batch must be an array");
    if (transactions.length > batchSize) throw new RangeError("Transaction batch exceeds batchSize");
    if (!transactions.length) break;

    const transactionIds = transactions.map(({ _id }) => _id);
    const auditLogs = await readAuditLogsForTransactionIds(transactionIds);
    if (!Array.isArray(auditLogs)) throw new TypeError("Audit log batch must be an array");
    const auditByTransaction = new Map();
    for (const auditLog of auditLogs) {
      const key = asString(auditLog.entityId);
      const current = auditByTransaction.get(key) || [];
      current.push(auditLog);
      auditByTransaction.set(key, current);
    }

    for (const transaction of transactions) {
      const result = classify({
        transaction,
        auditLogs: auditByTransaction.get(asString(transaction._id)) || [],
      });
      addResultToReport({ report, transaction, result });
    }

    const nextAfterId = asString(transactions.at(-1)?._id);
    if (!nextAfterId || nextAfterId === asString(afterId)) {
      throw new Error("Dry-run batch cursor did not advance");
    }
    afterId = nextAfterId;
    if (transactions.length < batchSize) break;
  }

  return finalizeReport(report);
};

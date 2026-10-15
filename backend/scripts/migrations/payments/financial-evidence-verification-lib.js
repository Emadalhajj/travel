import { SUPPORTED_CURRENCIES } from "../../../constants/currencies.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVENT_TYPE_VALUES,
  FINANCIAL_EVIDENCE_SOURCE_VALUES,
} from "../../../constants/payments/payment-financial-events.js";
import {
  classifyLegacyFinancialEvidence,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
} from "./financial-evidence-migration-lib.js";
import {
  getFinancialEvidenceAffectedPeriod,
  getFinancialEvidenceRelevantTypes,
} from "./financial-evidence-dry-run-lib.js";

const classifications = Object.values(FINANCIAL_EVIDENCE_CLASSIFICATIONS);
const emptyCounts = () => Object.fromEntries(classifications.map((value) => [value, 0]));
const asString = (value) => String(value ?? "").trim();
const asUpper = (value) => asString(value).toUpperCase();
const validDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date : null;
};

export const verifyFinancialLedger = (transaction = {}) => {
  const events = Array.isArray(transaction.financialEvents) ? transaction.financialEvents : [];
  const failures = [];
  const keys = new Set();
  const transactionCurrency = asUpper(transaction.currency);
  let grossCaptured = 0;
  let confirmedRefunded = 0;

  events.forEach((event, index) => {
    const identity = asString(event?._id || event?.operationKey || index);
    const operationKey = asString(event?.operationKey);
    const type = asUpper(event?.type);
    const amount = Number(event?.amount);
    const currency = asUpper(event?.currency);
    const occurredAt = validDate(event?.occurredAt);
    const evidenceSource = asUpper(event?.evidenceSource);
    const add = (reasonCode) => failures.push({ financialEventId: identity, reasonCode, type, currency });

    if (!operationKey) add("MISSING_OPERATION_KEY");
    else if (keys.has(operationKey)) add("DUPLICATE_OPERATION_KEY");
    else keys.add(operationKey);
    if (!FINANCIAL_EVENT_TYPE_VALUES.includes(type)) add("UNKNOWN_FINANCIAL_EVENT_TYPE");
    if (!Number.isFinite(amount) || amount <= 0) add("INVALID_FINANCIAL_EVENT_AMOUNT");
    if (!SUPPORTED_CURRENCIES.includes(currency)) add("INVALID_FINANCIAL_EVENT_CURRENCY");
    if (currency !== transactionCurrency) add("FINANCIAL_EVENT_CURRENCY_MISMATCH");
    if (!occurredAt) add("MISSING_FINANCIAL_EVENT_OCCURRED_AT");
    if (!FINANCIAL_EVIDENCE_SOURCE_VALUES.includes(evidenceSource)) add("INVALID_EVIDENCE_SOURCE");
    if (event?.providerReference != null && typeof event.providerReference !== "string") {
      add("INVALID_PROVIDER_REFERENCE");
    }
    if (type === FINANCIAL_EVENT_TYPES.CAPTURE && Number.isFinite(amount) && amount > 0) {
      grossCaptured += amount;
    }
    if (type === FINANCIAL_EVENT_TYPES.REFUND && Number.isFinite(amount) && amount > 0) {
      confirmedRefunded += amount;
    }
  });

  const transactionAmount = Number(transaction.amount);
  if (!Number.isFinite(transactionAmount) || transactionAmount < 0) {
    failures.push({ financialEventId: null, reasonCode: "INVALID_TRANSACTION_AMOUNT", type: null, currency: transactionCurrency });
  } else if (grossCaptured > transactionAmount) {
    failures.push({ financialEventId: null, reasonCode: "CAPTURE_EXCEEDS_TRANSACTION_AMOUNT", type: FINANCIAL_EVENT_TYPES.CAPTURE, currency: transactionCurrency });
  }
  if (confirmedRefunded > grossCaptured) {
    failures.push({ financialEventId: null, reasonCode: "REFUND_EXCEEDS_CAPTURED_AMOUNT", type: FINANCIAL_EVENT_TYPES.REFUND, currency: transactionCurrency });
  }
  const netCollected = grossCaptured - confirmedRefunded;
  if (netCollected < 0) {
    failures.push({ financialEventId: null, reasonCode: "NEGATIVE_NET_COLLECTED", type: null, currency: transactionCurrency });
  }

  return { grossCaptured, confirmedRefunded, netCollected, failures };
};

const sameMoment = (left, right) => {
  const leftDate = validDate(left);
  const rightDate = validDate(right);
  return Boolean(leftDate && rightDate && leftDate.getTime() === rightDate.getTime());
};

export const verifyHistoricalEvidenceCorrelation = ({ transaction, provenEvidence = [] }) => {
  const events = transaction.financialEvents || [];
  const failures = [];
  const matchedKeys = new Set();

  for (const evidence of provenEvidence) {
    const exact = events.find(({ operationKey }) => operationKey === evidence.operationKey);
    const equivalent = exact || events.find((event) =>
      event.type === evidence.type &&
      Number(event.amount) === Number(evidence.amount) &&
      asUpper(event.currency) === asUpper(evidence.currency) &&
      sameMoment(event.occurredAt, evidence.occurredAt) &&
      (!evidence.providerReference || event.providerReference === evidence.providerReference));
    if (!equivalent) {
      failures.push({
        financialEventId: evidence.operationKey,
        reasonCode: "PROVEN_EVIDENCE_NOT_PERSISTED",
        type: evidence.type,
        currency: evidence.currency,
      });
      continue;
    }
    matchedKeys.add(equivalent.operationKey);
    const mismatch =
      equivalent.type !== evidence.type ||
      Number(equivalent.amount) !== Number(evidence.amount) ||
      asUpper(equivalent.currency) !== asUpper(evidence.currency) ||
      !sameMoment(equivalent.occurredAt, evidence.occurredAt) ||
      (evidence.providerReference && equivalent.providerReference !== evidence.providerReference);
    if (mismatch) {
      failures.push({
        financialEventId: asString(equivalent._id || equivalent.operationKey),
        reasonCode: "HISTORICAL_EVIDENCE_MISMATCH",
        type: evidence.type,
        currency: evidence.currency,
      });
    }
  }

  events
    .filter(({ operationKey }) => asString(operationKey).startsWith("migration:payment:"))
    .filter(({ operationKey }) => !matchedKeys.has(operationKey))
    .forEach((event) => failures.push({
      financialEventId: asString(event._id || event.operationKey),
      reasonCode: "MIGRATED_EVENT_SOURCE_NOT_PROVEN",
      type: event.type,
      currency: event.currency,
    }));
  return failures;
};

const createReport = () => ({
  mode: "verify",
  summary: {
    transactionsScanned: 0,
    classifications: emptyCounts(),
    pendingProvableTransactions: 0,
    pendingProvableEvents: 0,
    databaseWrites: 0,
  },
  integrity: { status: "PASS", failureCount: 0, failures: [] },
  dataQuality: {
    status: "COMPLETE",
    manualReview: 0,
    invalidLegacyEvidence: 0,
    reasonBreakdown: {},
    byType: {},
    byCurrency: {},
    affectedPeriods: {},
  },
  financialTotalsByCurrency: {},
  reviewDetails: [],
});

const increment = (record, key) => { record[key] = (record[key] || 0) + 1; };

export const runFinancialEvidenceVerification = async ({
  readTransactionBatch,
  readAuditLogsForTransactionIds,
  batchSize = 200,
  scope = {},
  classify = classifyLegacyFinancialEvidence,
} = {}) => {
  if (typeof readTransactionBatch !== "function") throw new TypeError("readTransactionBatch is required");
  if (typeof readAuditLogsForTransactionIds !== "function") throw new TypeError("readAuditLogsForTransactionIds is required");
  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 1000) {
    throw new RangeError("batchSize must be an integer between 1 and 1000");
  }
  const report = createReport();
  let afterId = null;

  while (true) {
    const transactions = await readTransactionBatch({ afterId, limit: batchSize, scope });
    if (!Array.isArray(transactions)) throw new TypeError("Transaction batch must be an array");
    if (transactions.length > batchSize) throw new RangeError("Transaction batch exceeds batchSize");
    if (!transactions.length) break;
    const ids = transactions.map(({ _id }) => _id);
    const auditLogs = await readAuditLogsForTransactionIds(ids);
    if (!Array.isArray(auditLogs)) throw new TypeError("Audit log batch must be an array");
    const auditByTransaction = new Map();
    auditLogs.forEach((audit) => {
      const key = asString(audit.entityId);
      const current = auditByTransaction.get(key) || [];
      current.push(audit);
      auditByTransaction.set(key, current);
    });

    for (const transaction of transactions) {
      const result = classify({
        transaction,
        auditLogs: auditByTransaction.get(asString(transaction._id)) || [],
      });
      if (!classifications.includes(result.classification)) {
        throw new Error(`Unknown financial evidence classification: ${result.classification}`);
      }
      report.summary.transactionsScanned += 1;
      report.summary.classifications[result.classification] += 1;
      if (result.classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE) {
        report.summary.pendingProvableTransactions += 1;
        report.summary.pendingProvableEvents += (result.candidates || []).length;
      }

      const ledger = verifyFinancialLedger(transaction);
      const correlationFailures =
        result.classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.ALREADY_COMPLETE
          ? verifyHistoricalEvidenceCorrelation({
              transaction,
              provenEvidence: result.provenEvidence || [],
            })
          : [];
      const integrityFailures = [...ledger.failures, ...correlationFailures];
      integrityFailures.forEach((failure) => report.integrity.failures.push({
        transactionId: asString(transaction._id),
        ...failure,
      }));

      if (!integrityFailures.length) {
        const currency = asUpper(transaction.currency) || "UNKNOWN";
        report.financialTotalsByCurrency[currency] ||= {
          grossCaptured: 0,
          confirmedRefunded: 0,
          netCollected: 0,
        };
        report.financialTotalsByCurrency[currency].grossCaptured += ledger.grossCaptured;
        report.financialTotalsByCurrency[currency].confirmedRefunded += ledger.confirmedRefunded;
        report.financialTotalsByCurrency[currency].netCollected += ledger.netCollected;
      }

      if ([
        FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW,
        FINANCIAL_EVIDENCE_CLASSIFICATIONS.INVALID,
      ].includes(result.classification)) {
        report.dataQuality.status = "INCOMPLETE";
        if (result.classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW) {
          report.dataQuality.manualReview += 1;
        } else {
          report.dataQuality.invalidLegacyEvidence += 1;
        }
        const types = getFinancialEvidenceRelevantTypes(transaction, result);
        const currency = asUpper(transaction.currency) || "UNKNOWN";
        const affectedPeriod = getFinancialEvidenceAffectedPeriod(transaction, result);
        types.forEach((type) => increment(report.dataQuality.byType, type));
        increment(report.dataQuality.byCurrency, currency);
        increment(report.dataQuality.affectedPeriods, affectedPeriod);
        (result.reasons || []).forEach((reason) => increment(report.dataQuality.reasonBreakdown, reason));
        report.reviewDetails.push({
          transactionId: asString(transaction._id),
          classification: result.classification,
          reasonCodes: [...new Set(result.reasons || [])].sort(),
          types: types.sort(),
          currency,
          affectedPeriod,
        });
      }
    }

    const nextAfterId = asString(transactions.at(-1)?._id);
    if (!nextAfterId || nextAfterId === asString(afterId)) {
      throw new Error("Verification batch cursor did not advance");
    }
    afterId = nextAfterId;
    if (transactions.length < batchSize) break;
  }

  if (report.summary.pendingProvableEvents > 0) {
    report.integrity.failures.push({
      transactionId: null,
      financialEventId: null,
      reasonCode: "PENDING_PROVABLE_EVIDENCE",
      type: null,
      currency: null,
    });
  }
  report.integrity.failureCount = report.integrity.failures.length;
  report.integrity.status = report.integrity.failureCount ? "FAIL" : "PASS";
  report.integrity.failures.sort((left, right) =>
    `${left.transactionId}:${left.reasonCode}`.localeCompare(`${right.transactionId}:${right.reasonCode}`));
  report.reviewDetails.sort((left, right) => left.transactionId.localeCompare(right.transactionId));
  return report;
};

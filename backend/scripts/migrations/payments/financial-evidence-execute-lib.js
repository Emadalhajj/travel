import {
  classifyLegacyFinancialEvidence,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
} from "./financial-evidence-migration-lib.js";

export const FINANCIAL_EVIDENCE_MIGRATION_ID = "financial-evidence-v1";

const classifications = Object.values(FINANCIAL_EVIDENCE_CLASSIFICATIONS);
const emptyClassificationCounts = () => Object.fromEntries(
  classifications.map((classification) => [classification, 0]),
);
const asString = (value) => String(value ?? "").trim();

const safeTrace = ({ transactionId, event, result, error = null }) => ({
  migrationIdentifier: FINANCIAL_EVIDENCE_MIGRATION_ID,
  transactionId: asString(transactionId),
  financialEventIdentity: event.operationKey,
  type: event.type,
  amount: event.amount,
  currency: event.currency,
  occurredAt: event.occurredAt,
  evidenceSource: event.evidenceSource,
  result,
  errorCode: error ? asString(error.code || error.name || "APPEND_FAILED") : "",
});

const recordTraceBestEffort = async ({ report, recordMigrationAudit, trace }) => {
  if (typeof recordMigrationAudit !== "function") return;
  try {
    await recordMigrationAudit(trace);
    report.audit.succeeded += 1;
  } catch (error) {
    report.audit.failed += 1;
    report.audit.failures.push({
      transactionId: trace.transactionId,
      financialEventIdentity: trace.financialEventIdentity,
      errorCode: asString(error.code || error.name || "AUDIT_FAILED"),
    });
  }
};

const createReport = () => ({
  mode: "execute",
  migrationIdentifier: FINANCIAL_EVIDENCE_MIGRATION_ID,
  summary: {
    scanned: 0,
    classifications: emptyClassificationCounts(),
    appendAttempted: 0,
    appended: 0,
    idempotentExisting: 0,
    appendFailed: 0,
    databaseWrites: 0,
  },
  audit: { succeeded: 0, failed: 0, failures: [] },
  reviewDetails: [],
  executionFailures: [],
});

export const runFinancialEvidenceExecute = async ({
  readTransactionBatch,
  readCurrentEvidence,
  appendFinancialEvent,
  recordMigrationAudit,
  batchSize = 200,
  scope = {},
  classify = classifyLegacyFinancialEvidence,
  onProgress = null,
} = {}) => {
  if (typeof readTransactionBatch !== "function") throw new TypeError("readTransactionBatch is required");
  if (typeof readCurrentEvidence !== "function") throw new TypeError("readCurrentEvidence is required");
  if (typeof appendFinancialEvent !== "function") throw new TypeError("appendFinancialEvent is required");
  if (!Number.isInteger(batchSize) || batchSize <= 0 || batchSize > 1000) {
    throw new RangeError("batchSize must be an integer between 1 and 1000");
  }

  const report = createReport();
  let afterId = null;
  while (true) {
    const rows = await readTransactionBatch({ afterId, limit: batchSize, scope });
    if (!Array.isArray(rows)) throw new TypeError("Transaction batch must be an array");
    if (rows.length > batchSize) throw new RangeError("Transaction batch exceeds batchSize");
    if (!rows.length) break;

    for (const row of rows) {
      const transactionId = row?._id;
      const current = await readCurrentEvidence(transactionId);
      if (!current?.transaction) {
        throw new Error(`Payment transaction disappeared during execute: ${asString(transactionId)}`);
      }
      const result = classify(current);
      if (!classifications.includes(result.classification)) {
        throw new Error(`Unknown financial evidence classification: ${result.classification}`);
      }
      report.summary.scanned += 1;
      report.summary.classifications[result.classification] += 1;

      if (result.classification !== FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE) {
        if ([
          FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW,
          FINANCIAL_EVIDENCE_CLASSIFICATIONS.INVALID,
        ].includes(result.classification)) {
          report.reviewDetails.push({
            transactionId: asString(transactionId),
            classification: result.classification,
            reasonCodes: [...new Set(result.reasons || [])].sort(),
          });
        }
        continue;
      }

      for (const event of result.candidates || []) {
        report.summary.appendAttempted += 1;
        let appendResult;
        try {
          appendResult = await appendFinancialEvent({ transactionId, ...event });
          if (!appendResult || typeof appendResult.appended !== "boolean") {
            throw new TypeError("Append service must return an appended boolean");
          }
          if (appendResult.appended) {
            report.summary.appended += 1;
            report.summary.databaseWrites += 1;
          } else {
            report.summary.idempotentExisting += 1;
          }
        } catch (error) {
          report.summary.appendFailed += 1;
          const trace = safeTrace({ transactionId, event, result: "FAILED", error });
          report.executionFailures.push({
            transactionId: trace.transactionId,
            financialEventIdentity: trace.financialEventIdentity,
            errorCode: trace.errorCode,
          });
          await recordTraceBestEffort({ report, recordMigrationAudit, trace });
          continue;
        }

        await recordTraceBestEffort({
          report,
          recordMigrationAudit,
          trace: safeTrace({
            transactionId,
            event,
            result: appendResult.appended ? "APPENDED" : "IDEMPOTENT_EXISTING",
          }),
        });
        if (typeof onProgress === "function") {
          await onProgress({ transactionId, event, appendResult, report });
        }
      }
    }

    const nextAfterId = asString(rows.at(-1)?._id);
    if (!nextAfterId || nextAfterId === asString(afterId)) {
      throw new Error("Execute batch cursor did not advance");
    }
    afterId = nextAfterId;
    if (rows.length < batchSize) break;
  }

  report.reviewDetails.sort((left, right) => left.transactionId.localeCompare(right.transactionId));
  report.executionFailures.sort((left, right) =>
    left.transactionId.localeCompare(right.transactionId));
  report.audit.failures.sort((left, right) => left.transactionId.localeCompare(right.transactionId));
  return report;
};

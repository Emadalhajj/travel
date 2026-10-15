import { assertExecuteApproved } from "../operations/database-safety.js";

const safeId = (value) => String(value?._id || value || "").trim();
const hasExplicitScope = (scope = {}) =>
  (Array.isArray(scope.ids) && scope.ids.length > 0) || Boolean(scope.dateFrom || scope.dateTo);

export const runSafeClassifiedMigration = async ({
  operation,
  execute = false,
  scope,
  readBatch,
  readOne,
  classify,
  buildPatch = ({ classification }) => classification.safePatch || {},
  applyUpdate,
  verifyAfter = async () => true,
  safeClassifications = ["SAFE_TO_BACKFILL", "SAFE"],
  batchSize = 100,
  maxReportedIds = 1000,
  env = process.env,
  assertApproval = assertExecuteApproved,
} = {}) => {
  if (!operation || !hasExplicitScope(scope)) throw new Error("An explicit ids/date scope is required");
  if (![readBatch, readOne, classify, applyUpdate].every((value) => typeof value === "function")) {
    throw new TypeError("Migration adapters are incomplete");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new RangeError("batchSize must be between 1 and 500");
  if (execute) assertApproval({ execute: true, env, operation });
  const report = { mode: execute ? "execute" : "dry-run", operation, scanned: 0, eligible: 0, changed: 0, alreadyComplete: 0, rejected: 0, databaseWrites: 0, records: [], omitted: 0 };
  const recordResult = (value) => {
    if (report.records.length < maxReportedIds) report.records.push(value);
    else report.omitted += 1;
  };
  let afterId = null;
  while (true) {
    const batch = await readBatch({ afterId, limit: batchSize, scope });
    if (!Array.isArray(batch) || batch.length > batchSize) throw new RangeError("Invalid migration batch");
    if (!batch.length) break;
    for (const item of batch) {
      const before = item?.record || item;
      const classification = classify(item?.record ? item : { record: before });
      const id = safeId(before);
      report.scanned += 1;
      if (!safeClassifications.includes(classification.classification)) {
        report.rejected += 1;
        recordResult({ id, classification: classification.classification, result: "REJECTED", reasonCodes: classification.reasonCodes || [] });
        continue;
      }
      const patch = await buildPatch({ record: before, classification, context: item?.context || {} });
      if (!patch || Object.keys(patch).length === 0) {
        report.alreadyComplete += 1;
        recordResult({ id, classification: classification.classification, result: "ALREADY_COMPLETE", reasonCodes: classification.reasonCodes || [] });
        continue;
      }
      report.eligible += 1;
      if (!execute) {
        recordResult({ id, classification: classification.classification, result: "WOULD_UPDATE", fields: Object.keys(patch).sort() });
        continue;
      }
      const updateResult = await applyUpdate({ id, patch, before, scope });
      report.databaseWrites += Number(updateResult?.modifiedCount || 0);
      const after = await readOne({ id });
      if (!after || !(await verifyAfter({ before, after, patch, classification }))) {
        throw new Error(`Post-migration verification failed for ${id}`);
      }
      if (Number(updateResult?.modifiedCount || 0) > 0) report.changed += 1;
      else report.alreadyComplete += 1;
      recordResult({ id, classification: classification.classification, result: Number(updateResult?.modifiedCount || 0) > 0 ? "UPDATED" : "ALREADY_COMPLETE", fields: Object.keys(patch).sort() });
    }
    const next = safeId(batch.at(-1)?.record || batch.at(-1));
    if (!next || next === afterId) throw new Error("Migration cursor did not advance");
    afterId = next;
    if (batch.length < batchSize) break;
  }
  return report;
};

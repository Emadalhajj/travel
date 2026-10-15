import assert from "node:assert/strict";
import test from "node:test";

import { runUnifiedDataPreflight } from "../../scripts/operations/unified-data-preflight-lib.js";
import { runSafeClassifiedMigration } from "../../scripts/migrations/safe-classified-migration-runner.js";

const rows = Array.from({ length: 5 }, (_, index) => ({ _id: String(index + 1), value: index }));
const reader = async ({ afterId, limit }) => rows.filter(({ _id }) => !afterId || Number(_id) > Number(afterId)).slice(0, limit);

test("unified preflight batches reads and emits bounded safe JSON only", async () => {
  const report = await runUnifiedDataPreflight({ batchSize: 2, maxReportedIds: 3, sources: [{
    name: "sample",
    readBatch: reader,
    classify: ({ record }) => ({ classification: record.value % 2 ? "ADMIN_REVIEW" : "SAFE", reasonCodes: ["CODE"], secret: "never-output" }),
  }] });
  assert.equal(report.databaseWrites, 0);
  assert.equal(report.summary.sample.scanned, 5);
  assert.equal(report.summary.sample.omitted, 2);
  assert.equal(JSON.stringify(report).includes("never-output"), false);
  assert.deepEqual(Object.keys(report.records.sample[0]).sort(), ["classification", "id", "reasonCodes"]);
});

test("safe migration dry-run writes nothing and rejects unsafe classifications", async () => {
  let writes = 0;
  const report = await runSafeClassifiedMigration({
    operation: "test", scope: { ids: ["1", "2"] }, readBatch: async ({ afterId }) => afterId ? [] : rows.slice(0, 2),
    readOne: async () => ({}), classify: ({ record }) => record._id === "1"
      ? { classification: "SAFE", safePatch: { migrated: true } }
      : { classification: "ADMIN_REVIEW", safePatch: { migrated: true } },
    applyUpdate: async () => { writes += 1; return { modifiedCount: 1 }; },
  });
  assert.equal(report.mode, "dry-run");
  assert.equal(report.databaseWrites, 0);
  assert.equal(report.rejected, 1);
  assert.equal(writes, 0);
});

test("execute is approval-gated, verified and idempotent", async () => {
  let migrated = false;
  let approvals = 0;
  const execute = () => runSafeClassifiedMigration({
    operation: "test", execute: true, scope: { ids: ["1"] },
    readBatch: async ({ afterId }) => afterId ? [] : [{ _id: "1", migrated }],
    readOne: async () => ({ _id: "1", migrated }),
    classify: ({ record }) => ({ classification: "SAFE", safePatch: record.migrated ? {} : { migrated: true } }),
    applyUpdate: async () => { if (migrated) return { modifiedCount: 0 }; migrated = true; return { modifiedCount: 1 }; },
    verifyAfter: async ({ after }) => after.migrated === true,
    assertApproval: () => { approvals += 1; },
  });
  const first = await execute();
  const second = await execute();
  assert.equal(first.changed, 1);
  assert.equal(second.changed, 0);
  assert.equal(second.alreadyComplete, 1);
  assert.equal(approvals, 2);
});

test("migration requires explicit scope and never executes an unsafe row", async () => {
  await assert.rejects(() => runSafeClassifiedMigration({ operation: "test", scope: {}, readBatch: reader, readOne: async () => ({}), classify: () => ({ classification: "SAFE" }), applyUpdate: async () => ({}) }), /explicit ids\/date scope/);
});

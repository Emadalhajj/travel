import test from "node:test";
import assert from "node:assert/strict";
import CancellationPolicy from "../../models/cancellation-policy-model.js";
import { buildExpectedIndexManifest } from "../../scripts/operations/index-manifest-lib.js";
import { assertCancellationPolicyIndexGate } from "../../scripts/operations/apply-staging-cancellation-policy-indexes.js";
import { assertDynamicPolicyDraftGate } from "../../scripts/operations/verify-staging-dynamic-cancellation-policy.js";

const env = { NODE_ENV: "production", APP_ENV: "staging", DB_ENVIRONMENT_ID: "staging", DB_URL: "mongodb://staging.invalid", DB_NAME: "travel_staging", STAGING_DB_NAME: "travel_staging", PRODUCTION_DB_NAMES: "umrahDB", DATA_OPERATION_MODE: "execute", DATA_OPERATION_CONFIRM: "travel_staging" };

test("CancellationPolicy indexes come from the canonical schema manifest", () => {
  const entries = buildExpectedIndexManifest([CancellationPolicy]);
  assert.equal(entries.length, 3);
  assert.deepEqual(new Set(entries.map(({ options }) => options.name)), new Set([
    "cancellation_policy_code_version_unique", "cancellation_policy_effective_lookup", "cancellation_policy_scope_lookup",
  ]));
  assert.equal(entries.find(({ options }) => options.name === "cancellation_policy_code_version_unique").options.unique, true);
});

test("staging index execution gate is fail-closed", () => {
  assert.equal(assertCancellationPolicyIndexGate({ env, args: ["--execute-indexes"] }).dbName, "travel_staging");
  assert.throws(() => assertCancellationPolicyIndexGate({ env: { ...env, DATA_OPERATION_CONFIRM: "" }, args: ["--execute-indexes"] }), /DATA_OPERATION_CONFIRM/);
  assert.throws(() => assertCancellationPolicyIndexGate({ env, args: ["--execute"] }), /execute-indexes/);
  assert.throws(() => assertCancellationPolicyIndexGate({ env: { ...env, DB_NAME: "umrahDB", STAGING_DB_NAME: "umrahDB" }, args: ["--execute-indexes"] }), /prohibited/);
});

test("fresh dynamic-policy Draft gate is independently confirmed and staging-only", () => {
  assert.equal(assertDynamicPolicyDraftGate({ env, args: ["--execute-draft"] }).dbName, "travel_staging");
  assert.throws(() => assertDynamicPolicyDraftGate({ env, args: ["--execute"] }), /execute-draft/);
  assert.throws(() => assertDynamicPolicyDraftGate({ env: { ...env, DATA_OPERATION_CONFIRM: "" }, args: ["--execute-draft"] }), /DATA_OPERATION_CONFIRM/);
});

import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import { getDatabaseConfig } from "./database-safety.js";
import { assertNoActiveLivePaymentProviders, assertStagingIdentity } from "./dmr-staging-safety-gate.js";
import { assertWriterScopedToStaging } from "./repair-fresh-staging-availability.js";
import { loadAllModels } from "./load-models.js";
import { buildExpectedIndexManifest, compareIndexManifest } from "./index-manifest-lib.js";

const text = (env, key) => String(env[key] || "").trim();
export const assertCancellationPolicyIndexGate = ({ env = process.env, args = process.argv.slice(2) } = {}) => {
  const identity = assertStagingIdentity({ env });
  if (identity.dbName !== "travel_staging") throw new Error("CancellationPolicy index integration targets travel_staging only");
  if (text(env, "DATA_OPERATION_MODE") !== "execute") throw new Error("DATA_OPERATION_MODE must equal execute");
  if (text(env, "DATA_OPERATION_CONFIRM") !== identity.dbName) throw new Error("DATA_OPERATION_CONFIRM must exactly match DB_NAME");
  if (args.length !== 1 || args[0] !== "--execute-indexes") throw new Error("Only --execute-indexes is accepted");
  return identity;
};

const actualIndexes = async (models) => {
  const result = {};
  for (const model of models) {
    try { result[model.collection.name] = await model.collection.indexes(); }
    catch (error) {
      if (error?.codeName === "NamespaceNotFound") result[model.collection.name] = [];
      else throw error;
    }
  }
  return result;
};

export const runCancellationPolicyIndexIntegration = async ({
  env = process.env, args = process.argv.slice(2), mongooseInstance = mongoose,
} = {}) => {
  const identity = assertCancellationPolicyIndexGate({ env, args });
  await loadAllModels();
  const models = mongooseInstance.modelNames().map((name) => mongooseInstance.model(name));
  const manifest = buildExpectedIndexManifest(models);
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  try {
    const db = mongooseInstance.connection.db;
    await assertWriterScopedToStaging(db, dbName);
    await assertNoActiveLivePaymentProviders(db);
    const before = compareIndexManifest({ expected: manifest, actualByCollection: await actualIndexes(models) });
    const collection = mongooseInstance.model("CancellationPolicy").collection.name;
    if (before.conflicting.length || before.unexpected.length || before.missing.some((item) => item.collection !== collection)) {
      throw new Error("Canonical index drift exists outside the approved CancellationPolicy scope");
    }
    if (before.missing.length) await mongooseInstance.model("CancellationPolicy").createIndexes();
    const after = compareIndexManifest({ expected: manifest, actualByCollection: await actualIndexes(models) });
    if (!after.ok) throw new Error("Canonical index verification failed after CancellationPolicy integration");
    return { database: identity.dbName, before: { expected: before.expected, matched: before.matched, missing: before.missing.length }, after: { expected: after.expected, matched: after.matched, missing: 0, conflicting: 0, unexpected: 0 } };
  } finally { await mongooseInstance.disconnect(); }
};

const direct = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (direct) runCancellationPolicyIndexIntegration().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => { console.error(JSON.stringify({ status: "REFUSED", reason: error.message })); process.exitCode = 1; });

import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import User from "../models/user-model.js";
import { getDatabaseConfig } from "../scripts/operations/database-safety.js";
import { assertNoActiveLivePaymentProviders, assertStagingIdentity } from "../scripts/operations/dmr-staging-safety-gate.js";
import { assertWriterScopedToStaging } from "../scripts/operations/repair-fresh-staging-availability.js";
import { seedFreshStagingLegalAndPayment } from "./fresh-staging-seeder.js";

const text = (env, key) => String(env[key] || "").trim();
export const assertFreshStagingSeedGate = ({ env = process.env, args = process.argv.slice(2) } = {}) => {
  const identity = assertStagingIdentity({ env });
  if (identity.dbName !== "travel_staging") throw new Error("Fresh staging seed targets travel_staging only");
  if (text(env, "DATA_OPERATION_MODE") !== "execute") throw new Error("DATA_OPERATION_MODE must equal execute");
  if (text(env, "DATA_OPERATION_CONFIRM") !== identity.dbName) throw new Error("DATA_OPERATION_CONFIRM must exactly match DB_NAME");
  if (args.length !== 1 || args[0] !== "--execute") throw new Error("Fresh staging seed requires only --execute");
  return identity;
};

export const runFreshStagingSeeder = async ({ env = process.env, args = process.argv.slice(2), mongooseInstance = mongoose } = {}) => {
  const identity = assertFreshStagingSeedGate({ env, args });
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  try {
    const db = mongooseInstance.connection.db;
    await assertWriterScopedToStaging(db, dbName);
    await assertNoActiveLivePaymentProviders(db);
    const actor = await User.findOne({ role: { $in: ["admin", "superAdmin"] }, isActive: true }).select("_id").lean();
    return { database: identity.dbName, ...(await seedFreshStagingLegalAndPayment({ execute: true, env, userId: actor?._id || null })) };
  } finally { await mongooseInstance.disconnect(); }
};

const direct = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (direct) runFreshStagingSeeder().then((summary) => console.log(JSON.stringify(summary, null, 2))).catch((error) => { console.error(JSON.stringify({ status: "REFUSED", reason: error.message })); process.exitCode = 1; });


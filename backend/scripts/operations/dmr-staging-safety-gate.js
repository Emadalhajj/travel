import mongoose from "mongoose";

import { getDatabaseConfig } from "./database-safety.js";

const REQUIRED_EXACT = Object.freeze({
  NODE_ENV: "production",
  APP_ENV: "staging",
  DB_ENVIRONMENT_ID: "staging",
  DATA_OPERATION_MODE: "read-only",
});

const MUTATION_FLAG = /^(?:--)?(?:execute|write|apply|force|migrate|create[-_]?index|drop[-_]?index|sync[-_]?indexes?|repair|delete|update|insert|upsert)(?:=|$)/i;
const MUTATION_ENV = /(?:EXECUTE|WRITE|MIGRAT|CREATE_INDEX|DROP_INDEX|SYNC_INDEX|MUTATION)/i;
const ENABLED = /^(?:1|true|yes|on|enabled)$/i;
const FORBIDDEN_MONGO_ACTIONS = new Set([
  "insert", "update", "remove", "createCollection", "dropCollection",
  "createIndex", "dropIndex", "convertToCapped", "collMod", "compact",
  "renameCollectionSameDB", "renameCollection", "bypassDocumentValidation",
  "enableSharding", "moveChunk", "splitChunk", "splitVector",
  "dropDatabase", "reIndex", "createUser", "dropUser", "createRole",
  "dropRole", "grantRole", "revokeRole", "grantPrivilege", "revokePrivilege",
  "setAuthenticationRestriction", "setFeatureCompatibilityVersion",
]);

const value = (env, key) => String(env[key] ?? "").trim();

const assertDatabaseIdentifier = (identifier, label) => {
  if (!identifier || Buffer.byteLength(identifier, "utf8") > 63 || /[\s/\\.$"\0]/.test(identifier)) {
    throw new Error(`${label} is missing or malformed`);
  }
};

export const parseProductionDatabaseDenylist = (raw) => {
  const input = String(raw ?? "");
  if (!input.trim()) throw new Error("PRODUCTION_DB_NAMES must be a non-empty denylist");
  const entries = input.split(",").map((item) => item.trim());
  if (entries.some((item) => !item)) throw new Error("PRODUCTION_DB_NAMES is malformed");
  entries.forEach((item) => assertDatabaseIdentifier(item, "PRODUCTION_DB_NAMES entry"));
  const normalized = entries.map((item) => item.toLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    throw new Error("PRODUCTION_DB_NAMES contains ambiguous duplicate entries");
  }
  return entries;
};

export const assertStagingIdentity = ({ env = process.env } = {}) => {
  for (const [key, expected] of Object.entries({
    NODE_ENV: "production",
    APP_ENV: "staging",
    DB_ENVIRONMENT_ID: "staging",
  })) {
    if (value(env, key) !== expected) throw new Error(`${key} must equal ${expected}`);
  }

  const { dbName } = getDatabaseConfig(env);
  const stagingDbName = value(env, "STAGING_DB_NAME");
  assertDatabaseIdentifier(dbName, "DB_NAME");
  assertDatabaseIdentifier(stagingDbName, "STAGING_DB_NAME");
  if (dbName !== stagingDbName) throw new Error("DB_NAME must exactly match STAGING_DB_NAME");

  const productionNames = parseProductionDatabaseDenylist(env.PRODUCTION_DB_NAMES);
  if (productionNames.some((name) => name.toLowerCase() === dbName.toLowerCase())) {
    throw new Error("DB_NAME is prohibited by PRODUCTION_DB_NAMES");
  }
  return Object.freeze({ dbName, environment: "staging" });
};

export const assertDmrStagingLocalGate = ({
  env = process.env,
  args = process.argv.slice(2),
} = {}) => {
  for (const [key, expected] of Object.entries(REQUIRED_EXACT)) {
    if (value(env, key) !== expected) throw new Error(`${key} must equal ${expected}`);
  }
  const { dbName } = assertStagingIdentity({ env });
  if (value(env, "DATA_OPERATION_CONFIRM")) {
    throw new Error("DATA_OPERATION_CONFIRM must be empty in read-only mode");
  }

  const conflictingArg = args.map(String).find((arg) => MUTATION_FLAG.test(arg.trim()));
  if (conflictingArg) throw new Error(`Conflicting mutation flag is forbidden: ${conflictingArg}`);
  const conflictingEnv = Object.entries(env).find(([key, raw]) =>
    MUTATION_ENV.test(key) && key !== "DATA_OPERATION_MODE" && ENABLED.test(String(raw).trim()),
  );
  if (conflictingEnv) throw new Error(`Conflicting mutation environment flag is enabled: ${conflictingEnv[0]}`);

  return Object.freeze({ dbName, mode: "read-only", environment: "staging" });
};

const collectGrantedActions = (metadata = {}) => {
  const privileges = metadata?.authInfo?.authenticatedUserPrivileges;
  if (!Array.isArray(privileges)) throw new Error("MongoDB read-only privileges could not be proven");
  return new Set(privileges.flatMap(({ actions }) => Array.isArray(actions) ? actions : []));
};

export const assertReadOnlyMongoPrivileges = async (db) => {
  if (!db || typeof db.command !== "function") throw new Error("MongoDB connection metadata is unavailable");
  let metadata;
  try {
    metadata = await db.command({ connectionStatus: 1, showPrivileges: true });
  } catch {
    throw new Error("MongoDB read-only privileges could not be proven");
  }
  const authenticatedUsers = metadata?.authInfo?.authenticatedUsers;
  if (!Array.isArray(authenticatedUsers) || authenticatedUsers.length === 0) {
    throw new Error("MongoDB authenticated read-only identity could not be proven");
  }
  const actions = collectGrantedActions(metadata);
  if (actions.size === 0) throw new Error("MongoDB read privileges could not be proven");
  const forbidden = [...actions].filter((action) => FORBIDDEN_MONGO_ACTIONS.has(action));
  if (forbidden.length) throw new Error("MongoDB credentials include forbidden write or index privileges");
  return Object.freeze({ authenticatedUsers: authenticatedUsers.length });
};

export const assertNoActiveLivePaymentProviders = async (db) => {
  const activeLive = await db.collection("paymentproviders").countDocuments({
    environment: "LIVE",
    isActive: true,
    isDeleted: { $ne: true },
  }, { limit: 1 });
  if (activeLive > 0) throw new Error("Active LIVE payment providers are forbidden in Staging");
  return Object.freeze({ activeLiveProviders: 0 });
};

export const connectDmrStagingReadOnly = async ({
  env = process.env,
  args = process.argv.slice(2),
  mongooseInstance = mongoose,
  verifyPermissions = assertReadOnlyMongoPrivileges,
  verifyPaymentProviders = assertNoActiveLivePaymentProviders,
} = {}) => {
  const identity = assertDmrStagingLocalGate({ env, args });
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, {
    dbName,
    autoIndex: false,
    autoCreate: false,
  });
  try {
    const db = mongooseInstance.connection?.db;
    await verifyPermissions(db);
    await verifyPaymentProviders(db);
    return Object.freeze({ ...identity, db });
  } catch (error) {
    await mongooseInstance.disconnect();
    throw error;
  }
};

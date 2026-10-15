import test from "node:test";
import assert from "node:assert/strict";

import {
  assertDmrStagingLocalGate,
  assertNoActiveLivePaymentProviders,
  assertReadOnlyMongoPrivileges,
  connectDmrStagingReadOnly,
} from "../../scripts/operations/dmr-staging-safety-gate.js";

const validEnv = (overrides = {}) => ({
  NODE_ENV: "production",
  APP_ENV: "staging",
  DB_ENVIRONMENT_ID: "staging",
  DB_URL: "mongodb://example.invalid",
  DB_NAME: "travel_stg_01",
  STAGING_DB_NAME: "travel_stg_01",
  PRODUCTION_DB_NAMES: "travel_prod,travel_prod_archive",
  DATA_OPERATION_MODE: "read-only",
  DATA_OPERATION_CONFIRM: "",
  ...overrides,
});

test("local gate rejects non-production NODE_ENV and non-staging APP_ENV", () => {
  assert.throws(() => assertDmrStagingLocalGate({ env: validEnv({ NODE_ENV: "staging" }), args: [] }), /NODE_ENV/);
  assert.throws(() => assertDmrStagingLocalGate({ env: validEnv({ APP_ENV: "production" }), args: [] }), /APP_ENV/);
});

test("local gate rejects wrong staging identity and a production denylist match", () => {
  assert.throws(() => assertDmrStagingLocalGate({
    env: validEnv({ STAGING_DB_NAME: "other_staging" }), args: [],
  }), /exactly match/);
  assert.throws(() => assertDmrStagingLocalGate({
    env: validEnv({ PRODUCTION_DB_NAMES: "travel_stg_01,travel_prod" }), args: [],
  }), /prohibited/);
});

test("local gate rejects empty or malformed production denylist", () => {
  assert.throws(() => assertDmrStagingLocalGate({ env: validEnv({ PRODUCTION_DB_NAMES: "" }), args: [] }), /non-empty/);
  assert.throws(() => assertDmrStagingLocalGate({ env: validEnv({ PRODUCTION_DB_NAMES: "prod,,archive" }), args: [] }), /malformed/);
  assert.throws(() => assertDmrStagingLocalGate({ env: validEnv({ PRODUCTION_DB_NAMES: "prod,PROD" }), args: [] }), /ambiguous/);
});

test("local gate rejects confirmation and every mutation/index flag", () => {
  assert.throws(() => assertDmrStagingLocalGate({
    env: validEnv({ DATA_OPERATION_CONFIRM: "travel_stg_01" }), args: [],
  }), /must be empty/);
  for (const flag of ["--execute", "--write", "--create-index", "--dropIndex", "--sync-indexes", "--apply"]) {
    assert.throws(() => assertDmrStagingLocalGate({ env: validEnv(), args: [flag] }), /mutation flag/);
  }
  assert.throws(() => assertDmrStagingLocalGate({
    env: validEnv({ MIGRATION_EXECUTE_ENABLED: "true" }), args: [],
  }), /mutation environment/);
});

test("correct explicit staging read-only identity passes without hostname inference", () => {
  assert.deepEqual(assertDmrStagingLocalGate({ env: validEnv(), args: ["--dry-run"] }), {
    dbName: "travel_stg_01",
    mode: "read-only",
    environment: "staging",
  });
});

test("read-only Mongo metadata must be available and contain no mutation privileges", async () => {
  const readDb = { command: async () => ({ authInfo: {
    authenticatedUsers: [{ user: "reader", db: "admin" }],
    authenticatedUserPrivileges: [{ resource: { db: "travel_stg_01", collection: "" }, actions: ["find", "listIndexes"] }],
  } }) };
  assert.deepEqual(await assertReadOnlyMongoPrivileges(readDb), { authenticatedUsers: 1 });
  await assert.rejects(() => assertReadOnlyMongoPrivileges({ command: async () => ({ authInfo: {} }) }), /could not be proven/);
  await assert.rejects(() => assertReadOnlyMongoPrivileges({ command: async () => ({ authInfo: {
    authenticatedUsers: [], authenticatedUserPrivileges: [],
  } }) }), /authenticated read-only identity/);
  await assert.rejects(() => assertReadOnlyMongoPrivileges({ command: async () => ({ authInfo: {
    authenticatedUsers: [{ user: "writer", db: "admin" }],
    authenticatedUserPrivileges: [{ actions: ["find", "insert", "createIndex"] }],
  } }) }), /forbidden write or index/);
});

test("active LIVE provider blocks while TEST-only or no active LIVE provider passes", async () => {
  const providerDb = (count) => ({ collection: () => ({ countDocuments: async () => count }) });
  await assert.rejects(() => assertNoActiveLivePaymentProviders(providerDb(1)), /LIVE payment providers/);
  assert.deepEqual(await assertNoActiveLivePaymentProviders(providerDb(0)), { activeLiveProviders: 0 });
});

test("local gate failure attempts zero database connections", async () => {
  let connections = 0;
  const fakeMongoose = {
    connect: async () => { connections += 1; },
    disconnect: async () => {},
    connection: { db: {} },
  };
  await assert.rejects(() => connectDmrStagingReadOnly({
    env: validEnv({ APP_ENV: "production" }),
    args: [],
    mongooseInstance: fakeMongoose,
  }), /APP_ENV/);
  assert.equal(connections, 0);
});

test("connection proceeds only after local gate and post-connect checks pass", async () => {
  let connections = 0;
  let disconnects = 0;
  const fakeMongoose = {
    connect: async () => { connections += 1; },
    disconnect: async () => { disconnects += 1; },
    connection: { db: { marker: "fake" } },
  };
  const result = await connectDmrStagingReadOnly({
    env: validEnv(), args: [], mongooseInstance: fakeMongoose,
    verifyPermissions: async (db) => assert.equal(db.marker, "fake"),
    verifyPaymentProviders: async (db) => assert.equal(db.marker, "fake"),
  });
  assert.equal(result.db.marker, "fake");
  assert.equal(connections, 1);
  assert.equal(disconnects, 0);

  await assert.rejects(() => connectDmrStagingReadOnly({
    env: validEnv(), args: [], mongooseInstance: fakeMongoose,
    verifyPermissions: async () => { throw new Error("not read-only"); },
    verifyPaymentProviders: async () => {},
  }), /not read-only/);
  assert.equal(disconnects, 1);
});

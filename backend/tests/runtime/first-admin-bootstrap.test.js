import test from "node:test";
import assert from "node:assert/strict";

import {
  assertFirstAdminBootstrapGate,
  bootstrapFirstAdmin,
  readFirstAdminCredentials,
  safeBootstrapFailure,
} from "../../scripts/operations/first-admin-bootstrap.js";

const validEnv = (overrides = {}) => ({
  NODE_ENV: "production",
  APP_ENV: "staging",
  DB_ENVIRONMENT_ID: "staging",
  DB_URL: "mongodb://invalid.example/travel_staging",
  DB_NAME: "travel_staging",
  STAGING_DB_NAME: "travel_staging",
  PRODUCTION_DB_NAMES: "umrahDB,travel_production",
  DATA_OPERATION_MODE: "execute",
  DATA_OPERATION_CONFIRM: "travel_staging",
  FIRST_ADMIN_BOOTSTRAP_CONFIRM: "travel_staging",
  FIRST_ADMIN_USERNAME: "staging-admin",
  FIRST_ADMIN_EMAIL: "staging-admin@example.com",
  FIRST_ADMIN_PASSWORD: "correct-horse-battery-staple",
  ...overrides,
});

test("empty database permits the first SuperAdmin bootstrap", async () => {
  const writes = [];
  const result = await bootstrapFirstAdmin({
    env: validEnv(),
    userModel: {
      countDocuments: async () => 0,
      create: async (document) => {
        writes.push(document);
        return { _id: "admin-id", role: document.role };
      },
    },
    passwordHasher: async (password) => `hashed:${password.length}`,
  });
  assert.deepEqual(result, { id: "admin-id", role: "superAdmin" });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].password, "hashed:28");
  assert.equal(writes[0].createdBy, undefined);
});

test("an existing Admin or SuperAdmin blocks bootstrap without a write", async () => {
  let writes = 0;
  await assert.rejects(() => bootstrapFirstAdmin({
    env: validEnv(),
    userModel: {
      countDocuments: async () => 1,
      create: async () => { writes += 1; },
    },
  }), /already exists/);
  assert.equal(writes, 0);
});

test("wrong environment and Production targets are rejected", () => {
  assert.throws(() => assertFirstAdminBootstrapGate({
    env: validEnv({ APP_ENV: "production" }), args: ["--execute"],
  }), /APP_ENV/);
  assert.throws(() => assertFirstAdminBootstrapGate({
    env: validEnv({ DB_NAME: "umrahDB", STAGING_DB_NAME: "umrahDB" }), args: ["--execute"],
  }), /prohibited/);
});

test("missing or mismatched confirmation is rejected", () => {
  assert.throws(() => assertFirstAdminBootstrapGate({
    env: validEnv({ FIRST_ADMIN_BOOTSTRAP_CONFIRM: "" }), args: ["--execute"],
  }), /FIRST_ADMIN_BOOTSTRAP_CONFIRM/);
  assert.throws(() => assertFirstAdminBootstrapGate({
    env: validEnv(), args: [],
  }), /--execute/);
});

test("missing and invalid credentials are rejected without echoing secrets", () => {
  const secret = "do-not-print-this-password";
  for (const env of [
    validEnv({ FIRST_ADMIN_EMAIL: "" }),
    validEnv({ FIRST_ADMIN_EMAIL: "not-an-email" }),
    validEnv({ FIRST_ADMIN_PASSWORD: "short" }),
  ]) {
    assert.throws(() => readFirstAdminCredentials(env), (error) => {
      assert.equal(error.message, "FIRST_ADMIN credentials are missing or invalid");
      assert.equal(error.message.includes(secret), false);
      return true;
    });
  }
});

test("guard and bootstrap errors never contain credential values", async () => {
  const env = validEnv({ FIRST_ADMIN_PASSWORD: "unique-secret-never-log" });
  await assert.rejects(() => bootstrapFirstAdmin({
    env,
    userModel: { countDocuments: async () => 1 },
  }), (error) => {
    for (const secret of [env.DB_URL, env.FIRST_ADMIN_PASSWORD]) {
      assert.equal(error.message.includes(secret), false);
    }
    return true;
  });
  const unsafeProviderError = new Error(`connection failed: ${env.DB_URL} ${env.FIRST_ADMIN_PASSWORD}`);
  assert.equal(safeBootstrapFailure(unsafeProviderError), "Bootstrap failed safely");
});

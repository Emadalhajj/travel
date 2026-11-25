import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { assertExecuteApproved, getDatabaseConfig } from "../../scripts/operations/database-safety.js";
import { seedPaymentMethods } from "../../seeders/payment-method-seeder.js";
import {
  connectDB,
  getMongoConnectionConfig,
  isTransientMongoConnectionError,
} from "../../DB/mongoose.js";

test("database operations require an explicit database name and matching write confirmation", () => {
  assert.throws(() => getDatabaseConfig({ DB_URL: "mongodb://127.0.0.1:27017" }), /DB_NAME is required/);
  assert.doesNotThrow(() => assertExecuteApproved({ execute: false, operation: "test", env: { DB_URL: "mongodb://127.0.0.1:27017", DB_NAME: "staging" } }));
  assert.throws(() => assertExecuteApproved({ execute: true, operation: "test", env: { DB_URL: "mongodb://127.0.0.1:27017", DB_NAME: "staging" } }), /DATA_OPERATION_CONFIRM=staging/);
  assert.doesNotThrow(() => assertExecuteApproved({ execute: true, operation: "test", env: { DB_URL: "mongodb://127.0.0.1:27017", DB_NAME: "staging", DATA_OPERATION_CONFIRM: "staging" } }));
});

test("application MongoDB connection never falls back to a default database name", () => {
  assert.throws(
    () => getMongoConnectionConfig({ env: { DB_URL: "mongodb://127.0.0.1:27017" } }),
    /DB_NAME/,
  );
  assert.throws(
    () => getMongoConnectionConfig({ env: { DB_NAME: "travel_test" } }),
    /DB_URL/,
  );

  const config = getMongoConnectionConfig({
    env: {
      DB_URL: "mongodb://127.0.0.1:27017",
      DB_NAME: "travel_test",
    },
  });
  assert.equal(config.options.dbName, "travel_test");
  assert.equal(config.maxConnectAttempts, 3);
  assert.equal(config.retryDelayMs, 1000);
});

test("application MongoDB connection passes only the explicit database configuration", async () => {
  let received;
  const connection = { name: "travel_test" };

  await connectDB({
    env: {
      DB_URL: "mongodb://127.0.0.1:27017",
      DB_NAME: "travel_test",
    },
    mongooseClient: {
      connection,
      connect: async (...args) => {
        received = args;
      },
    },
  });

  assert.equal(received[0], "mongodb://127.0.0.1:27017");
  assert.equal(received[1].dbName, "travel_test");
});

test("MongoDB startup retries only bounded transient connection failures", async () => {
  const connection = { name: "travel_test", readyState: 0 };
  let attempts = 0;
  const delays = [];
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const result = await connectDB({
      env: {
        DB_URL: "mongodb://127.0.0.1:27017",
        DB_NAME: "travel_test",
        DB_CONNECT_MAX_ATTEMPTS: "3",
        DB_CONNECT_RETRY_DELAY_MS: "100",
      },
      mongooseClient: {
        connection,
        connect: async () => {
          attempts += 1;
          if (attempts < 3) {
            const error = new Error("querySrv ECONNREFUSED");
            error.code = "ECONNREFUSED";
            throw error;
          }
        },
      },
      sleep: async (delay) => delays.push(delay),
    });
    assert.equal(result, connection);
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(attempts, 3);
  assert.deepEqual(delays, [100, 200]);
});

test("MongoDB startup fails after bounded retries and never retries invalid configuration errors", async () => {
  const connection = { name: "travel_test", readyState: 0 };
  let transientAttempts = 0;
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    await assert.rejects(
      connectDB({
        env: {
          DB_URL: "mongodb://127.0.0.1:27017",
          DB_NAME: "travel_test",
          DB_CONNECT_MAX_ATTEMPTS: "2",
          DB_CONNECT_RETRY_DELAY_MS: "100",
        },
        mongooseClient: {
          connection,
          connect: async () => {
            transientAttempts += 1;
            const error = new Error("connection timed out");
            error.code = "ETIMEDOUT";
            throw error;
          },
        },
        sleep: async () => {},
      }),
    );
    assert.equal(transientAttempts, 2);

    let invalidAttempts = 0;
    await assert.rejects(
      connectDB({
        env: {
          DB_URL: "mongodb://127.0.0.1:27017",
          DB_NAME: "travel_test",
        },
        mongooseClient: {
          connection,
          connect: async () => {
            invalidAttempts += 1;
            const error = new Error("authentication failed");
            error.code = "AUTH_FAILED";
            throw error;
          },
        },
        sleep: async () => {},
      }),
    );
    assert.equal(invalidAttempts, 1);
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
  }
});

test("MongoDB startup never creates a duplicate connection", async () => {
  const connection = { name: "travel_test", readyState: 1 };
  let calls = 0;
  const result = await connectDB({
    env: {
      DB_URL: "mongodb://127.0.0.1:27017",
      DB_NAME: "travel_test",
    },
    mongooseClient: {
      connection,
      connect: async () => { calls += 1; },
    },
  });
  assert.equal(result, connection);
  assert.equal(calls, 0);
});

test("transient MongoDB errors are classified without treating credentials as retryable", () => {
  assert.equal(isTransientMongoConnectionError({ code: "ECONNREFUSED" }), true);
  assert.equal(isTransientMongoConnectionError(new Error("querySrv ECONNREFUSED")), true);
  assert.equal(isTransientMongoConnectionError({ code: "AUTH_FAILED" }), false);
});

test("payment recovery worker validates startup configuration before connecting", () => {
  const worker = fs.readFileSync(
    new URL("../../jobs/payment-recovery-worker.js", import.meta.url),
    "utf8",
  );
  assert.match(
    worker,
    /validateStartupEnvironment\(\);\s*await assertServiceDocumentStorageStartupReady\(\);\s*await connectDB\(\);/,
  );
});

test("payment method seed compares existing data and never overwrites it", async () => {
  const existing = { code: "BANK_TRANSFER", nameEn: "Custom production label" };
  const created = [];
  const PaymentMethodModel = {
    findOne: ({ code }) => ({ lean: async () => code === "BANK_TRANSFER" ? existing : null }),
    create: async (value) => created.push(value),
  };

  const dryRun = await seedPaymentMethods({ execute: false, PaymentMethodModel });
  assert.equal(dryRun.drifted, 1);
  assert.equal(created.length, 0);

  const execute = await seedPaymentMethods({ execute: true, PaymentMethodModel });
  assert.equal(execute.drifted, 1);
  assert.equal(execute.created, execute.scanned - 1);
  assert.equal(existing.nameEn, "Custom production label");
});

test("fresh database initialization uses timestamps and a schema-derived index manifest", () => {
  const transport = fs.readFileSync(new URL("../../models/transportition/transport-model.js", import.meta.url), "utf8");
  const preflight = fs.readFileSync(new URL("../../scripts/operations/index-preflight.js", import.meta.url), "utf8");
  assert.match(transport, /\{ timestamps: true \}/);
  assert.doesNotMatch(transport, /timeseries:\s*true/);
  assert.match(preflight, /buildExpectedIndexManifest\(models\)/);
  assert.doesNotMatch(preflight, /expectedCount\s*!==\s*\d+/);
});

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import { bootstrapFirstAdmin } from "../operations/first-admin-bootstrap.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const backend = path.join(root, "backend");
const frontend = path.join(root, "frontend");
const crossModule = process.argv.includes("--cross-module");
const playwrightSpec = crossModule
  ? "e2e/cross-module-regression.spec.mjs"
  : "e2e/cancellation-policies.spec.mjs";
const testDbName = `travel_e2e_${Date.now()}`;
const testEmail = `e2e-admin-${Date.now()}@example.com`;
const testPassword = crypto.randomBytes(24).toString("base64url");
const testWriteAcknowledgement = "isolated-cancellation-policy-test";

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const findFreeLoopbackPort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close((error) => (error ? reject(error) : resolve(String(port))));
  });
});

const run = (command, args, { cwd, env, label }) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const collect = (data) => { output = `${output}${data}`.slice(-8000); };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.once("error", reject);
  child.once("close", (code) => {
    if (code === 0) resolve(output);
    else reject(new Error(`${label} exited with code ${code}.\n${output}`));
  });
});

const start = (command, args, { cwd, env, label }) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const collect = (data) => { output = `${output}${data}`.slice(-8000); };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.once("error", (error) => { output = `${output}${error.message}`; });
  return { child, label, output: () => output };
};

const stop = async ({ child } = {}) => {
  if (!child || child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("close", resolve)),
    wait(5000),
  ]);
  if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
};

const waitForHealthy = async (url, label) => {
  let lastError = null;
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`${label} returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await wait(1000);
  }
  throw new Error(`${label} did not start: ${lastError?.message || "unknown error"}`);
};

const assertIsolatedDatabase = ({ uri, dbName }) => {
  const host = new URL(uri).hostname;
  if (!/^travel_e2e_\d+$/.test(dbName)) {
    throw new Error("E2E database name does not match the disposable naming contract");
  }
  if (!new Set(["127.0.0.1", "localhost", "::1"]).has(host)) {
    throw new Error("E2E MongoDB must be loopback-only");
  }
};

let mongo;
let backendProcess;
let frontendProcess;
const failures = [];

try {
  const backendPort = await findFreeLoopbackPort();
  const frontendPort = await findFreeLoopbackPort();
  mongo = await MongoMemoryReplSet.create({
    instanceOpts: [{ ip: "127.0.0.1", launchTimeout: 120000 }],
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const mongoUri = mongo.getUri(testDbName);
  assertIsolatedDatabase({ uri: mongoUri, dbName: testDbName });

  const env = {
    ...process.env,
    NODE_ENV: "test",
    DB_URL: mongoUri,
    DB_NAME: testDbName,
    JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
    JWT_EXPIRES_IN: "1h",
    PORT: backendPort,
    FRONTEND_URL: `http://127.0.0.1:${frontendPort}`,
    EMAIL_ENABLED: "false",
    WHATSAPP_ENABLED: "false",
    AUTH_COOKIE_SECURE: "false",
    // The isolated runner uses HTTP loopback origins; do not inherit a
    // production cross-site cookie mode that would require HTTPS.
    AUTH_COOKIE_SAME_SITE: "lax",
    AUTH_RATE_LIMIT_MAX: "200",
    E2E_TEST_DB_NAME: testDbName,
    E2E_ALLOW_ISOLATED_WRITES: testWriteAcknowledgement,
  };

  await mongoose.connect(mongoUri, { dbName: testDbName });
  if (mongoose.connection.name !== testDbName) throw new Error("MongoDB identity verification failed");
  await bootstrapFirstAdmin({
    env: {
      ...env,
      FIRST_ADMIN_FIRST_NAME: "E2E",
      FIRST_ADMIN_LAST_NAME: "Administrator",
      FIRST_ADMIN_USERNAME: "e2e-admin",
      FIRST_ADMIN_EMAIL: testEmail,
      FIRST_ADMIN_PASSWORD: testPassword,
    },
  });
  await mongoose.disconnect();

  const backendEntry = path.join(backend, "server.js");
  backendProcess = start(process.execPath, [backendEntry], { cwd: backend, env, label: "Backend" });
  await waitForHealthy(`http://127.0.0.1:${backendPort}/ready`, "Backend");

  if (crossModule) {
    try {
      await run(process.execPath, ["--test", "tests/integration/cross-module-regression.test.js"], {
        cwd: backend,
        env: {
          ...env,
          CROSS_MODULE_DB_URL: mongoUri,
          CROSS_MODULE_DB_NAME: testDbName,
          CROSS_MODULE_API_URL: `http://127.0.0.1:${backendPort}/api`,
          CROSS_MODULE_ADMIN_EMAIL: testEmail,
        },
        label: "Cross-module backend integration",
      });
    } catch (error) {
      failures.push(String(error?.message || error));
    }
  }

  const reactScripts = path.join(frontend, "node_modules", "react-scripts", "bin", "react-scripts.js");
  frontendProcess = start(process.execPath, [reactScripts, "start"], {
    cwd: frontend,
    env: {
      ...env,
      PORT: frontendPort,
      BROWSER: "none",
      REACT_APP_API_URL: `http://127.0.0.1:${backendPort}/api`,
    },
    label: "Frontend",
  });
  await waitForHealthy(`http://127.0.0.1:${frontendPort}`, "Frontend");

  const playwrightCli = path.join(frontend, "node_modules", "@playwright", "test", "cli.js");
  await run(process.execPath, [playwrightCli, "install", "chromium"], {
    cwd: frontend,
    env,
    label: "Playwright browser installation",
  });
  try {
    await run(process.execPath, [playwrightCli, "test", playwrightSpec], {
      cwd: frontend,
      env: {
        ...env,
        E2E_BASE_URL: `http://127.0.0.1:${frontendPort}`,
        E2E_ADMIN_EMAIL: testEmail,
        E2E_ADMIN_PASSWORD: testPassword,
      },
      label: crossModule ? "Cross-module Playwright" : "Cancellation policy E2E",
    });
  } catch (error) {
    failures.push(String(error?.message || error));
  }
  if (failures.length) throw new Error(failures.join("\n\n"));
  console.log(JSON.stringify({ status: "PASS", dbName: testDbName, suite: crossModule ? "cross-module" : "cancellation" }));
} catch (error) {
  console.error(JSON.stringify({ status: "FAIL", reason: String(error?.message || error) }));
  if (backendProcess?.output()) console.error(`Backend output:\n${backendProcess.output()}`);
  if (frontendProcess?.output()) console.error(`Frontend output:\n${frontendProcess.output()}`);
  process.exitCode = 1;
} finally {
  await stop(frontendProcess);
  await stop(backendProcess);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await mongo.stop();
}

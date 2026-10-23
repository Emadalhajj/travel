const REQUIRED_WRITE_ACK = "isolated-cancellation-policy-test";

export default async function globalSetup() {
  const missing = [
    "E2E_BASE_URL",
    "E2E_TEST_DB_NAME",
    "E2E_ADMIN_EMAIL",
    "E2E_ADMIN_PASSWORD",
  ].filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`E2E is blocked: set ${missing.join(", ")} for a disposable test environment.`);
  }
  if (!/(test|e2e)/i.test(process.env.E2E_TEST_DB_NAME)) {
    throw new Error("E2E_TEST_DB_NAME must name a disposable test database.");
  }
  if (process.env.E2E_ALLOW_ISOLATED_WRITES !== REQUIRED_WRITE_ACK) {
    throw new Error(`E2E is blocked: E2E_ALLOW_ISOLATED_WRITES must equal ${REQUIRED_WRITE_ACK}.`);
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import { PROGRAM_BOOKING_CANCELLATION_POLICIES, PROGRAM_BOOKING_LEGAL_DOCUMENTS, readOptionalStagingStripeCredentials, seedFreshStagingLegalAndPayment } from "../../seeders/fresh-staging-seeder.js";
import { assertFreshStagingSeedGate } from "../../seeders/run-fresh-staging-seeder.js";

const query = (value) => ({ lean: async () => value });
const provider = { _id: "provider-1", code: "STRIPE", environment: "TEST", isActive: true };
const validConfiguration = { _id: "config-1", providerId: "provider-1", configurationType: "PROVIDER", supportedCurrencies: ["SAR"], isActive: true };

const harness = ({ configuration = validConfiguration, activeProvider = provider } = {}) => {
  const documents = [];
  const policies = [];
  let storedConfiguration = configuration;
  const calls = { legalCreate: 0, policyCreate: 0, configurationCreate: 0, configurationUpdate: 0, providerCreate: 0 };
  const models = {
    LegalDocument: { findOne: (filter) => query(documents.find((item) => item.documentType === filter.documentType && item.version === filter.version) || null) },
    CancellationPolicy: { findOne: (filter) => query(policies.find((item) => item.code === filter.code && item.version === filter.version) || null) },
    PaymentProvider: { findOne: (filter) => query(filter.environment === "TEST" ? activeProvider : null) },
    PaymentConfiguration: { findOne: async () => storedConfiguration },
  };
  const services = {
    createLegalDocument: async ({ data }) => { calls.legalCreate += 1; documents.push({ ...data }); },
    createCancellationPolicy: async ({ data }) => { calls.policyCreate += 1; policies.push(structuredClone(data)); },
    createPaymentProviderService: async () => { calls.providerCreate += 1; return provider; },
    createPaymentConfigurationService: async ({ payload }) => { calls.configurationCreate += 1; storedConfiguration = { _id: "config-new", ...payload }; },
    updatePaymentConfigurationService: async ({ payload }) => { calls.configurationUpdate += 1; storedConfiguration = { ...storedConfiguration, ...payload }; },
  };
  return { documents, policies, calls, models, services };
};

test("fresh staging legal/payment seed is idempotent and preserves an existing Stripe TEST provider", async () => {
  const state = harness();
  const first = await seedFreshStagingLegalAndPayment({ execute: true, models: state.models, services: state.services, env: {} });
  const second = await seedFreshStagingLegalAndPayment({ execute: true, models: state.models, services: state.services, env: {} });
  assert.equal(first.legalDocuments.created, 4);
  assert.equal(second.legalDocuments.unchanged, 4);
  assert.equal(state.documents.length, 4);
  assert.equal(state.policies.length, 5);
  assert.equal(first.cancellationPolicies.created, 5);
  assert.equal(second.cancellationPolicies.unchanged, 5);
  assert.deepEqual(new Set(state.policies.map(({ serviceType }) => serviceType)), new Set(PROGRAM_BOOKING_CANCELLATION_POLICIES.map(({ serviceType }) => serviceType)));
  assert.deepEqual(new Set(state.documents.map(({ documentType }) => documentType)), new Set(PROGRAM_BOOKING_LEGAL_DOCUMENTS.map(({ documentType }) => documentType)));
  assert.equal(first.stripeProvider, "PRESERVED");
  assert.equal(first.paymentConfiguration, "PRESERVED");
  assert.deepEqual(state.calls, { legalCreate: 4, policyCreate: 5, configurationCreate: 0, configurationUpdate: 0, providerCreate: 0 });
});

test("missing Stripe secrets skips provider and payment binding without failing legal seed", async () => {
  const state = harness({ activeProvider: null, configuration: null });
  const result = await seedFreshStagingLegalAndPayment({ execute: true, models: state.models, services: state.services, env: {} });
  assert.equal(result.legalDocuments.created, 4);
  assert.equal(result.stripeProvider, "SKIPPED_PENDING_CREDENTIALS");
  assert.equal(result.paymentConfiguration, "PENDING");
  assert.equal(state.calls.providerCreate, 0);
});

test("optional Stripe automation rejects partial or live credentials without exposing values", () => {
  assert.equal(readOptionalStagingStripeCredentials({}), null);
  assert.throws(() => readOptionalStagingStripeCredentials({ STAGING_STRIPE_TEST_SECRET_KEY: "sk_test_hidden" }), /complete group/);
  assert.throws(() => readOptionalStagingStripeCredentials({ STAGING_STRIPE_TEST_PUBLISHABLE_KEY: "pk_live_hidden", STAGING_STRIPE_TEST_SECRET_KEY: "sk_live_hidden", STAGING_STRIPE_TEST_WEBHOOK_SECRET: "whsec_hidden" }), /TEST key prefixes/);
});

test("fresh staging runner gate is fail-closed", () => {
  const env = { NODE_ENV: "production", APP_ENV: "staging", DB_ENVIRONMENT_ID: "staging", DB_URL: "mongodb://staging.invalid", DB_NAME: "travel_staging", STAGING_DB_NAME: "travel_staging", PRODUCTION_DB_NAMES: "umrahDB", DATA_OPERATION_MODE: "execute", DATA_OPERATION_CONFIRM: "travel_staging" };
  assert.equal(assertFreshStagingSeedGate({ env, args: ["--execute"] }).dbName, "travel_staging");
  assert.throws(() => assertFreshStagingSeedGate({ env: { ...env, DB_NAME: "umrahDB", STAGING_DB_NAME: "umrahDB" }, args: ["--execute"] }), /prohibited/);
  assert.throws(() => assertFreshStagingSeedGate({ env: { ...env, DATA_OPERATION_CONFIRM: "" }, args: ["--execute"] }), /DATA_OPERATION_CONFIRM/);
});

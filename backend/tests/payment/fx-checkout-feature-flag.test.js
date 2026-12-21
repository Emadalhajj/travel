import test from "node:test";
import assert from "node:assert/strict";
import { getFxCheckoutConfiguration } from "../../config/environment.js";

test("FX checkout requires explicit reviewed and environment-matched configuration", () => {
  const enabled = { FX_CHECKOUT_ENABLED: "true", FX_CHECKOUT_CONFIG_REVIEWED: "true" };
  for (const [APP_ENV, NODE_ENV, FX_CHECKOUT_PROVIDER_ENVIRONMENT] of [["test", "test", "TEST"], ["staging", "production", "TEST"], ["production", "production", "LIVE"]]) {
    const value = { ...enabled, APP_ENV, NODE_ENV, FX_CHECKOUT_PROVIDER_ENVIRONMENT };
    assert.equal(getFxCheckoutConfiguration(value).enabled, true);
    for (const changed of [{ FX_CHECKOUT_ENABLED: undefined }, { FX_CHECKOUT_ENABLED: "TRUE" }, { FX_CHECKOUT_CONFIG_REVIEWED: "false" }, { FX_CHECKOUT_PROVIDER_ENVIRONMENT: undefined }, { APP_ENV: undefined }]) {
      assert.equal(getFxCheckoutConfiguration({ ...value, ...changed }).enabled, false);
    }
  }
  for (const value of [
    { NODE_ENV: "production", APP_ENV: "production", FX_CHECKOUT_PROVIDER_ENVIRONMENT: "TEST" },
    { NODE_ENV: "production", APP_ENV: "staging", FX_CHECKOUT_PROVIDER_ENVIRONMENT: "LIVE" },
    { NODE_ENV: "test", APP_ENV: "production", FX_CHECKOUT_PROVIDER_ENVIRONMENT: "LIVE" },
    { NODE_ENV: "test", APP_ENV: "test", FX_CHECKOUT_TEST_ENABLED: "true" },
  ]) assert.equal(getFxCheckoutConfiguration({ ...enabled, ...value }).enabled, false);
});

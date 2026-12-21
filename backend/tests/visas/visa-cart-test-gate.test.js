import test from "node:test";
import assert from "node:assert/strict";
import { visaCartTestEnabled, visaCartNewAdmissionEnabled, visaCartAdmissionMatches } from "../../config/visa-cart-test-gate.js";

test("VISA cart opt-in is limited to NODE_ENV=test", () => {
  const nodeEnv = process.env.NODE_ENV;
  const flag = process.env.VISA_CART_TEST_ENABLED;
  try {
    process.env.VISA_CART_TEST_ENABLED = "true";
    for (const environment of ["production", "development", "staging"]) {
      process.env.NODE_ENV = environment;
      assert.equal(visaCartTestEnabled(), false);
    }
    process.env.NODE_ENV = "test";
    assert.equal(visaCartTestEnabled(), true);
    process.env.VISA_CART_TEST_ENABLED = "false";
    assert.equal(visaCartTestEnabled(), false);
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
    if (flag === undefined) delete process.env.VISA_CART_TEST_ENABLED; else process.env.VISA_CART_TEST_ENABLED = flag;
  }
});

test("production admission is default-off, account-scoped, and continuation is bound to the saved visa", () => {
  const previous = { NODE_ENV: process.env.NODE_ENV, VISA_CART_NEW_ENABLED: process.env.VISA_CART_NEW_ENABLED, VISA_CART_ALLOWED_USER_IDS: process.env.VISA_CART_ALLOWED_USER_IDS };
  const owner = "507f1f77bcf86cd799439011";
  try {
    process.env.NODE_ENV = "production";
    delete process.env.VISA_CART_NEW_ENABLED;
    process.env.VISA_CART_ALLOWED_USER_IDS = owner;
    assert.equal(visaCartNewAdmissionEnabled(owner), false);
    process.env.VISA_CART_NEW_ENABLED = "true";
    assert.equal(visaCartNewAdmissionEnabled(owner), true);
    assert.equal(visaCartNewAdmissionEnabled("507f1f77bcf86cd799439012"), false);
    const draft = { visaCartAdmission: owner, data: { selectedProducts: [{ type: "visa", productId: owner }] } };
    assert.equal(visaCartAdmissionMatches(draft), true);
    draft.data.selectedProducts[0].productId = "507f1f77bcf86cd799439012";
    assert.equal(visaCartAdmissionMatches(draft), false);
    process.env.NODE_ENV = "test";
    assert.equal(visaCartNewAdmissionEnabled(owner), false);
  } finally {
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

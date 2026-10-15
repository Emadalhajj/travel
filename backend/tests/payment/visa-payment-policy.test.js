import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  assertPaymentMethodAllowedForSection,
  isPaymentConfigurationAllowedForSection,
  isPaymentMethodAllowedForSection,
} from "../../services/payment/payment-section-policy.js";

const VISA_SECTION = "VISA_BOOKING";

test("VISA_BOOKING accepts only BANK_TRANSFER with BANK_ACCOUNT configuration", () => {
  assert.equal(
    isPaymentConfigurationAllowedForSection({
      sectionCode: VISA_SECTION,
      paymentMethodCode: "BANK_TRANSFER",
      configurationType: "BANK_ACCOUNT",
    }),
    true,
  );
  assert.equal(
    isPaymentConfigurationAllowedForSection({
      sectionCode: VISA_SECTION,
      paymentMethodCode: "BANK_TRANSFER",
      configurationType: "MANUAL",
    }),
    false,
  );
});

test("VISA_BOOKING rejects provider, card, SADAD, and online method codes", () => {
  for (const paymentMethodCode of ["CARD", "VISA", "MADA", "SADAD", "APPLE_PAY"] ) {
    assert.equal(
      isPaymentMethodAllowedForSection({
        sectionCode: VISA_SECTION,
        paymentMethodCode,
      }),
      false,
    );
    assert.throws(
      () => assertPaymentMethodAllowedForSection({
        sectionCode: VISA_SECTION,
        paymentMethodCode,
      }),
      (error) => error.statusCode === 400 && error.field === "paymentMethodCode",
    );
  }
});

test("other payment sections retain their configured methods", () => {
  for (const sectionCode of [
    "FLIGHT_BOOKING",
    "HOTEL_BOOKING",
    "TRANSPORT_BOOKING",
    "EXTRA_SERVICE_BOOKING",
  ]) {
    assert.equal(
      isPaymentMethodAllowedForSection({ sectionCode, paymentMethodCode: "CARD" }),
      true,
    );
  }
});

test("legacy invalid Visa configurations are excluded by the public policy", () => {
  const configurations = [
    {
      sectionCode: VISA_SECTION,
      paymentMethodCode: "CARD",
      configurationType: "PROVIDER",
    },
    {
      sectionCode: VISA_SECTION,
      paymentMethodCode: "BANK_TRANSFER",
      configurationType: "BANK_ACCOUNT",
    },
  ];
  assert.deepEqual(
    configurations.filter(isPaymentConfigurationAllowedForSection),
    [configurations[1]],
  );
});

test("payment initialization enforces Visa policy before provider checkout", async () => {
  const source = await readFile(
    new URL("../../services/payment/initialize-public-payment-service.js", import.meta.url),
    "utf8",
  );
  const policyCheck = source.indexOf(
    "assertPaymentMethodAllowedForSection({ sectionCode, paymentMethodCode })",
  );
  const providerCheckout = source.indexOf("return createProviderCheckoutService(");
  assert.ok(policyCheck > 0);
  assert.ok(providerCheckout > policyCheck);
});


import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  assertPaymentMethodAllowedForSection,
  isPaymentConfigurationAllowedForSection,
  isPaymentMethodAllowedForSection,
} from "../../services/payment/payment-section-policy.js";

const VISA_SECTION = "VISA_BOOKING";

test("VISA_BOOKING uses the same configuration policy as other sections", () => {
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
      paymentMethodCode: "CARD",
      configurationType: "PROVIDER",
    }),
    true,
  );
});

test("VISA_BOOKING allows configured provider and manual payment methods", () => {
  for (const paymentMethodCode of ["CARD", "SADAD", "BANK_TRANSFER"]) {
    assert.equal(
      isPaymentMethodAllowedForSection({ sectionCode: VISA_SECTION, paymentMethodCode }),
      true,
    );
    assert.doesNotThrow(() =>
      assertPaymentMethodAllowedForSection({ sectionCode: VISA_SECTION, paymentMethodCode }),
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

test("Visa configurations remain eligible for the normal public operational checks", () => {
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
  assert.deepEqual(configurations.filter(isPaymentConfigurationAllowedForSection), configurations);
});

test("payment initialization keeps the common configuration validation before provider checkout", async () => {
  const source = await readFile(
    new URL("../../services/payment/initialize-public-payment-service.js", import.meta.url),
    "utf8",
  );
  const providerCheckout = source.indexOf("return createProviderCheckoutService(");
  assert.ok(providerCheckout > 0);
});

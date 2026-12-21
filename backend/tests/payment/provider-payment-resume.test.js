import test from "node:test";
import assert from "node:assert/strict";

import { shouldResumeProviderPayment } from "../../services/payment/initialize-public-payment-service.js";

const providerConfiguration = {
  _id: "configuration-1",
  configurationType: "PROVIDER",
  paymentMethodCode: "CARD",
};

test("resumes matching initiated and processing provider payments", () => {
  for (const providerCode of ["STRIPE", "HYPERPAY"]) for (const status of ["initiated", "processing"]) {
    assert.equal(
      shouldResumeProviderPayment({
        existingPayment: {
          status,
          paymentConfigurationId: "configuration-1",
          providerCode,
          methodCode: "CARD",
        },
        configuration: providerConfiguration,
      }),
      true,
    );
  }
});

test("does not resume settled, manual, or differently configured payments", () => {
  for (const input of [
    {
      existingPayment: {
        status: "success",
        paymentConfigurationId: "configuration-1",
        providerCode: "STRIPE",
        methodCode: "CARD",
      },
      configuration: providerConfiguration,
    },
    {
      existingPayment: {
        status: "initiated",
        paymentConfigurationId: "configuration-1",
        providerCode: "STRIPE",
        methodCode: "CARD",
      },
      configuration: { ...providerConfiguration, configurationType: "MANUAL" },
    },
    {
      existingPayment: {
        status: "processing",
        paymentConfigurationId: "configuration-2",
        providerCode: "STRIPE",
        methodCode: "CARD",
      },
      configuration: providerConfiguration,
    },
    {
      existingPayment: {
        status: "processing",
        paymentConfigurationId: "configuration-1",
        providerCode: "STRIPE",
        methodCode: "MADA",
      },
      configuration: providerConfiguration,
    },
    {
      existingPayment: {
        status: "processing",
        paymentConfigurationId: "configuration-1",
        providerCode: "UNSUPPORTED",
        methodCode: "CARD",
      },
      configuration: providerConfiguration,
    },
  ]) {
    assert.equal(shouldResumeProviderPayment(input), false);
  }
});

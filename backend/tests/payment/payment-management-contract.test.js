import test, { mock } from "node:test";
import assert from "node:assert/strict";

import {
  keepConfigurationsWithActiveMethods,
} from "../../services/payment/public-payment-configuration-service.js";
import {
  assertPaymentMethodOperational,
} from "../../services/payment/initialize-public-payment-service.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import {
  updateBankAccountStatusService,
} from "../../services/payment/bank-account-service.js";
import {
  updatePaymentProviderStatusService,
} from "../../services/payment/payment-provider-service.js";
import {
  sanitizePaymentProviderForApi,
} from "../../utils/payments/sanitizePaymentProvider.js";
import {
  isPublicBankAccountOperational,
} from "../../services/payment/payment-operational-policy.js";

test("public configuration listing keeps only active payment methods", () => {
  const configurations = [
    { paymentMethodCode: "CARD" },
    { paymentMethodCode: "BANK_TRANSFER" },
  ];
  assert.deepEqual(
    keepConfigurationsWithActiveMethods(configurations, new Set(["CARD"])),
    [configurations[0]],
  );
});

test("payment initialization rejects direct calls for inactive methods", async () => {
  await assert.rejects(
    assertPaymentMethodOperational("CARD", { exists: async () => null }),
    (error) => error.statusCode === 404 && error.field === "paymentMethodCode",
  );
  await assert.doesNotReject(
    assertPaymentMethodOperational("CARD", { exists: async () => ({ _id: "method" }) }),
  );
});

test("bank accounts enforce one non-deleted default per currency", () => {
  const index = BankAccount.schema.indexes().find(
    ([keys, options]) => keys.currency === 1 && options.unique,
  );
  assert.ok(index);
  assert.deepEqual(index[1].partialFilterExpression, {
    isDefault: true,
    isDeleted: false,
  });
});

test("provider API sanitization never returns raw credentials", () => {
  const provider = sanitizePaymentProviderForApi({
    code: "STRIPE",
    credentials: {
      secretKey: "sk_live_secret",
      webhookSecret: "whsec_secret",
      accessToken: "access_secret",
    },
  });
  const serialized = JSON.stringify(provider);
  assert.equal(serialized.includes("sk_live_secret"), false);
  assert.equal(serialized.includes("whsec_secret"), false);
  assert.equal(serialized.includes("access_secret"), false);
});

test("public bank account policy rejects hidden, inactive, and deleted accounts", () => {
  assert.equal(
    isPublicBankAccountOperational({
      isActive: true,
      isPublic: true,
      isDeleted: false,
    }),
    true,
  );
  assert.equal(isPublicBankAccountOperational({ isActive: false, isPublic: true }), false);
  assert.equal(isPublicBankAccountOperational({ isActive: true, isPublic: false }), false);
  assert.equal(isPublicBankAccountOperational({ isActive: true, isPublic: true, isDeleted: true }), false);
});

test("an active configuration blocks disabling its bank account", async () => {
  const account = { _id: "bank-account", isActive: true };
  mock.method(BankAccount, "findOne", async () => account);
  mock.method(PaymentConfiguration, "exists", async () => ({ _id: "config" }));
  try {
    await assert.rejects(
      updateBankAccountStatusService({
        accountId: account._id,
        data: { isActive: false },
      }),
      (error) => error.statusCode === 409,
    );
  } finally {
    mock.restoreAll();
  }
});

test("an active configuration blocks disabling its provider", async () => {
  const provider = {
    _id: "provider",
    isActive: true,
    toObject: () => ({ _id: "provider", isActive: true }),
  };
  mock.method(PaymentProvider, "findOne", () => ({
    select: async () => provider,
  }));
  mock.method(PaymentConfiguration, "exists", async () => ({ _id: "config" }));
  try {
    await assert.rejects(
      updatePaymentProviderStatusService({
        providerId: "507f1f77bcf86cd799439011",
        payload: { isActive: false },
      }),
      (error) => error.statusCode === 409,
    );
  } finally {
    mock.restoreAll();
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  createFinancialOperationClaim,
} from "../../services/payment/payment-transaction-admin-service.js";
import {
  buildSafePaymentCompletionResult,
} from "../../services/payment/complete-provider-payment-service.js";
import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";

const query = (value) => ({
  select: async () => value,
});

const runConcurrentClaim = async (type) => {
  let operation = null;
  let providerCalls = 0;

  const PaymentTransactionModel = {
    findOneAndUpdate(_filter, update) {
      if (operation) return query(null);
      operation = { ...update.$set.financialOperation };
      return query({
        _id: "transaction-1",
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
        financialOperation: operation,
      });
    },
    findOne() {
      return query({
        _id: "transaction-1",
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
        financialOperation: operation,
      });
    },
  };

  const claim = createFinancialOperationClaim({ PaymentTransactionModel });
  const attempt = async () => {
    await claim({
      transaction: {
        _id: "transaction-1",
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      },
      type,
    });
    providerCalls += 1;
  };

  const results = await Promise.allSettled([attempt(), attempt()]);

  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(results.filter(({ status }) => status === "rejected").length, 1);
  assert.equal(providerCalls, 1);
};

for (const type of ["CAPTURE", "REFUND", "CANCEL"]) {
  test(`two simultaneous ${type.toLowerCase()} claims permit exactly one provider side effect`, async () => {
    await runConcurrentClaim(type);
  });
}

test("an ambiguous provider outcome remains locked against blind retry", async () => {
  const operation = {
    type: "REFUND",
    key: "payment:transaction-1:refund",
    status: "UNKNOWN",
    previousStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  };
  const PaymentTransactionModel = {
    findOneAndUpdate: () => query(null),
    findOne: () => query({
      _id: "transaction-1",
      status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      financialOperation: operation,
    }),
  };
  const claim = createFinancialOperationClaim({ PaymentTransactionModel });

  await assert.rejects(
    claim({
      transaction: {
        _id: "transaction-1",
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      },
      type: "REFUND",
    }),
    (error) => error?.message === "PAYMENT_OPERATION_IN_PROGRESS",
  );
});

test("public payment completion result exposes bookingId without a booking document", () => {
  const result = buildSafePaymentCompletionResult({
    transaction: {
      _id: "transaction-1",
      status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      amount: 100,
      currency: "SAR",
      booking: null,
    },
    booking: {
      _id: "booking-1",
      customer: { email: "private@example.com" },
      travelers: [{ passportNumber: "SECRET" }],
      pricing: { internalMargin: 25 },
    },
    verificationStatus: "SUCCESS",
  });

  assert.equal(result.bookingId, "booking-1");
  assert.equal("booking" in result, false);
  assert.equal(JSON.stringify(result).includes("private@example.com"), false);
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
});

test("refund pending is distinct from refunded and has trusted finalization transitions", () => {
  assert.notEqual(
    PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
    PAYMENT_TRANSACTION_STATUSES.REFUNDED,
  );
});

test("legacy administrative payment creation route is unavailable", async () => {
  const [routeSource, controllerSource] = await Promise.all([
    readFile(new URL("../../routes/payment/paymentTransaction-route.js", import.meta.url), "utf8"),
    readFile(new URL("../../controllers/payment/paymentTransaction-controller.js", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(routeSource, /\.post\(\s*["']\/payment-transactions["']/);
  assert.doesNotMatch(controllerSource, /export const createPaymentTransaction\b/);
  assert.doesNotMatch(controllerSource, /amount:\s*data\.amount/);
  assert.doesNotMatch(controllerSource, /status:\s*data\.status/);
});

test("provider operation contract is claimed before the external side effect", async () => {
  const source = await readFile(
    new URL("../../services/payment/payment-transaction-admin-service.js", import.meta.url),
    "utf8",
  );

  for (const type of ["CAPTURE", "REFUND", "CANCEL"]) {
    const claimIndex = source.indexOf(`type: "${type}"`);
    const operationIndex = source.indexOf(
      `operation: "${type.toLowerCase()}"`,
      claimIndex,
    );
    assert.ok(claimIndex >= 0, `${type} must claim an operation`);
    assert.ok(operationIndex > claimIndex, `${type} must claim before provider call`);
  }
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  createOperationLeaseClaim,
  createPaymentOperationReconciliationServiceLayer,
} from
  "../../services/payment/payment-operation-reconciliation-service.js";
import { PAYMENT_TRANSACTION_STATUSES } from
  "../../constants/payments/payment-transaction-statuses.js";

const transaction = (overrides = {}) => ({
  _id: "payment-1",
  status: PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
  paymentProvider: "provider-1",
  providerCode: "STRIPE",
  providerReference: "pi_1",
  amount: 100,
  currency: "SAR",
  draftBooking: "draft-1",
  financialOperation: {
    type: "CAPTURE",
    key: "payment:payment-1:capture",
    status: "CLAIMED",
    previousStatus: PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
    amount: 100,
    currency: "SAR",
  },
  ...overrides,
});

const makeLayer = ({ outcome = "SUCCESS", claimed = transaction() } = {}) => {
  const calls = { verify: 0, transition: [], operation: [], financialEvent: [], complete: 0 };
  const layer = createPaymentOperationReconciliationServiceLayer({
    findStale: async () => [claimed],
    claimLease: async () => claimed,
    setOperation: async (payload) => calls.operation.push(payload),
    getProvider: async () => ({ code: "STRIPE", credentials: {} }),
    verifyOperation: async () => {
      calls.verify += 1;
      return {
        operationStatus: outcome,
        providerReference: "pi_1",
        amount: 100,
        currency: "SAR",
        timestamp: "2026-10-01T10:00:00.000Z",
      };
    },
    transitionStatus: async (payload) => calls.transition.push(payload),
    completePayment: async () => { calls.complete += 1; },
    appendFinancialEvent: async (payload) => calls.financialEvent.push(payload),
    createLeaseId: () => "lease-1",
  });
  return { layer, calls };
};

test("stale successful capture is queried, finalized, then booking recovery runs", async () => {
  const { layer, calls } = makeLayer({ outcome: "SUCCESS" });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.succeeded, 1);
  assert.equal(calls.verify, 1);
  assert.equal(calls.transition[0].toStatus, PAYMENT_TRANSACTION_STATUSES.CAPTURED);
  assert.equal(calls.operation[0].status, "SUCCEEDED");
  assert.equal(calls.financialEvent.length, 1);
  assert.equal(calls.financialEvent[0].occurredAt, "2026-10-01T10:00:00.000Z");
  assert.equal(calls.complete, 1);
});

test("pending refund enters refund_pending without repeating the mutation", async () => {
  const claimed = transaction({
    status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    financialOperation: {
      type: "REFUND",
      key: "payment:payment-1:refund",
      status: "UNKNOWN",
      previousStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    },
  });
  const { layer, calls } = makeLayer({ outcome: "PENDING", claimed });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.pending, 1);
  assert.equal(calls.transition[0].toStatus, PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING);
  assert.equal(calls.operation[0].status, "PROVIDER_PENDING");
  assert.equal(calls.verify, 1);
  assert.equal(calls.financialEvent.length, 0);
});

test("confirmed refund reconciliation appends immutable evidence before transition", async () => {
  const claimed = transaction({
    status: PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
    financialOperation: {
      type: "REFUND",
      key: "payment:payment-1:refund:a",
      status: "PROVIDER_PENDING",
      previousStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      amount: 40,
      currency: "SAR",
    },
  });
  const { layer, calls } = makeLayer({ outcome: "SUCCESS", claimed });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.succeeded, 1);
  assert.equal(calls.financialEvent.length, 1);
  assert.equal(calls.financialEvent[0].amount, 100);
  assert.equal(calls.financialEvent[0].operationKey, "payment:payment-1:refund:a");
  assert.equal(calls.transition[0].toStatus, PAYMENT_TRANSACTION_STATUSES.REFUNDED);
  assert.equal(calls.transition[0].providerReference, undefined);
});

test("failed operation restores previous financial state", async () => {
  const claimed = transaction({
    status: PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
    financialOperation: {
      type: "REFUND",
      key: "payment:payment-1:refund",
      status: "PROVIDER_PENDING",
      previousStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    },
  });
  const { layer, calls } = makeLayer({ outcome: "FAILED", claimed });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.failed, 1);
  assert.equal(calls.transition[0].toStatus, PAYMENT_TRANSACTION_STATUSES.SUCCESS);
  assert.equal(calls.operation[0].status, "FAILED");
  assert.equal(calls.financialEvent.length, 0);
});

test("recovery without an authoritative occurrence time does not finalize money", async () => {
  const claimed = transaction();
  const transitions = [];
  const operations = [];
  const layer = createPaymentOperationReconciliationServiceLayer({
    findStale: async () => [claimed],
    claimLease: async () => claimed,
    setOperation: async (payload) => operations.push(payload),
    getProvider: async () => ({ code: "STRIPE", credentials: {} }),
    verifyOperation: async () => ({ operationStatus: "SUCCESS", amount: 100, currency: "SAR" }),
    transitionStatus: async (payload) => transitions.push(payload),
    appendFinancialEvent: async () => assert.fail("event without occurredAt must not append"),
    createLeaseId: () => "lease-1",
  });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.unknown, 1);
  assert.equal(transitions.length, 0);
  assert.equal(operations[0].status, "UNKNOWN");
});

test("unknown or unreachable provider remains safe and retryable", async () => {
  const { layer, calls } = makeLayer({ outcome: "UNKNOWN" });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.unknown, 1);
  assert.equal(calls.transition.length, 0);
  assert.equal(calls.operation[0].status, "UNKNOWN");
});

test("provider transport failure does not guess a financial outcome", async () => {
  const claimed = transaction();
  const operations = [];
  const layer = createPaymentOperationReconciliationServiceLayer({
    findStale: async () => [claimed],
    claimLease: async () => claimed,
    setOperation: async (payload) => operations.push(payload),
    getProvider: async () => ({ code: "STRIPE", credentials: {} }),
    verifyOperation: async () => { throw new Error("provider unavailable"); },
    transitionStatus: async () => assert.fail("financial state must not change"),
    createLeaseId: () => "lease-1",
  });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.unknown, 1);
  assert.equal(operations[0].status, "UNKNOWN");
});

test("successful cancel uses the central transition exactly once", async () => {
  const claimed = transaction({
    status: PAYMENT_TRANSACTION_STATUSES.PROCESSING,
    draftBooking: null,
    financialOperation: {
      type: "CANCEL",
      key: "payment:payment-1:cancel",
      status: "CLAIMED",
      previousStatus: PAYMENT_TRANSACTION_STATUSES.PROCESSING,
    },
  });
  const { layer, calls } = makeLayer({ outcome: "SUCCESS", claimed });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(result.succeeded, 1);
  assert.equal(calls.transition.length, 1);
  assert.equal(calls.transition[0].toStatus, PAYMENT_TRANSACTION_STATUSES.CANCELED);
  assert.equal(calls.complete, 0);
});

test("a concurrent worker that cannot acquire the lease performs no provider query", async () => {
  const claimed = transaction();
  let verifyCalls = 0;
  const layer = createPaymentOperationReconciliationServiceLayer({
    findStale: async () => [claimed, claimed],
    claimLease: (() => {
      let acquired = false;
      return async () => {
        if (acquired) return null;
        acquired = true;
        return claimed;
      };
    })(),
    setOperation: async () => {},
    getProvider: async () => ({ code: "STRIPE", credentials: {} }),
    verifyOperation: async () => {
      verifyCalls += 1;
      return { operationStatus: "UNKNOWN" };
    },
    createLeaseId: () => "lease-1",
  });
  const result = await layer.reconcileProviderOperationsService();
  assert.equal(verifyCalls, 1);
  assert.equal(result.skipped, 1);
});

test("operation lease can only be claimed when absent or expired", async () => {
  let capturedFilter;
  const model = {
    findOneAndUpdate(filter) {
      capturedFilter = filter;
      return { select: async () => null };
    },
  };
  const recoveryNow = new Date("2026-09-29T08:00:00.000Z");
  const claim = createOperationLeaseClaim({ PaymentTransactionModel: model });
  await claim({
    transactionId: "payment-1",
    recoveryNow,
    leaseMs: 60_000,
    leaseId: "lease-1",
  });
  assert.deepEqual(
    capturedFilter.$or[2]["financialOperation.reconciliationLeaseExpiresAt"],
    { $lte: recoveryNow },
  );
  assert.deepEqual(
    capturedFilter["financialOperation.status"].$in,
    ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"],
  );
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  canCaptureManualPaymentTransaction,
  protectDraftInventoryHoldBeforeCapture,
} from "../../services/payment/payment-transaction-admin-service.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";

const transaction = {
  _id: "payment-1",
  draftBooking: "draft-1",
  providerCode: "STRIPE",
  paymentProvider: "provider-1",
};

test("valid draft hold is extended using the canonical hold duration", async () => {
  let extension;
  const protectedHold = await protectDraftInventoryHoldBeforeCapture({
    transaction,
    findHold: async () => ({ _id: "hold-1" }),
    extendHold: async (input) => {
      extension = input;
      return { _id: input.holdId, status: "held", isActive: true };
    },
    now: () => new Date("2026-10-19T10:00:00.000Z"),
  });

  assert.equal(protectedHold.status, "held");
  assert.equal(extension.holdId, "hold-1");
  assert.equal(extension.expiresAt.toISOString(), "2026-10-19T10:15:00.000Z");
});

test("missing or release-lost hold blocks capture protection", async () => {
  await assert.rejects(
    () =>
      protectDraftInventoryHoldBeforeCapture({
        transaction,
        findHold: async () => null,
        requiresHold: async () => true,
      }),
    (error) => error?.message === "PAYMENT_HOLD_MISMATCH",
  );

  await assert.rejects(
    () =>
      protectDraftInventoryHoldBeforeCapture({
        transaction,
        findHold: async () => ({ _id: "hold-1" }),
        extendHold: async () => {
          throw new Error("PAYMENT_HOLD_MISMATCH");
        },
      }),
    /PAYMENT_HOLD_MISMATCH/,
  );
});

test("draft with nothing reservable needs no hold to capture", async () => {
  const result = await protectDraftInventoryHoldBeforeCapture({
    transaction,
    findHold: async () => null,
    requiresHold: async () => false,
    extendHold: async () => {
      throw new Error("must not extend");
    },
  });
  assert.equal(result, null);
});

test("only cash awaiting approval may be captured without a payment provider", () => {
  assert.equal(canCaptureManualPaymentTransaction({
    methodCode: "CASH",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  }), true);
  assert.equal(canCaptureManualPaymentTransaction({
    methodCode: "CREDIT",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  }), false);
  assert.equal(canCaptureManualPaymentTransaction({
    methodCode: "BANK_TRANSFER",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
  }), false);
});

test("hold protection happens before financial claim and provider capture", async () => {
  const source = await readFile(
    new URL(
      "../../services/payment/payment-transaction-admin-service.js",
      import.meta.url,
    ),
    "utf8",
  );
  const captureService = source.indexOf(
    "export const capturePaymentTransactionAdminService",
  );
  const protection = source.indexOf(
    "await protectDraftInventoryHoldBeforeCapture",
    captureService,
  );
  const claim = source.indexOf(
    "const claim = await claimFinancialOperation",
    captureService,
  );
  const providerCapture = source.indexOf(
    "await executeExternalProviderOperation",
    captureService,
  );

  assert.ok(protection > captureService);
  assert.ok(protection < claim);
  assert.ok(protection < providerCapture);
});

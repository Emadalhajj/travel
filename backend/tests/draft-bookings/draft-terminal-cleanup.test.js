import assert from "node:assert/strict";
import test from "node:test";

import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  createDraftTerminalCleanupService,
} from "../../services/draft-bookings/draft-terminal-cleanup-service.js";
import {
  buildExpiredDraftUpdate,
  createCancelDraftBookingService,
  createExpireOldDraftBookingsService,
} from "../../services/draft-bookings/draft-booking-service.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";

test("terminal cleanup releases every active hold and uncommitted coupon claim idempotently", async () => {
  const releasedHolds = [];
  const releasedClaims = [];
  const cleanup = createDraftTerminalCleanupService({
    findTransactions: async () => [
      { _id: "payment-failed", status: PAYMENT_TRANSACTION_STATUSES.FAILED },
      { _id: "payment-refunded", status: PAYMENT_TRANSACTION_STATUSES.REFUNDED },
    ],
    findHolds: async () => [{ _id: "hold-a" }, { _id: "hold-b" }],
    releaseHold: async (payload) => releasedHolds.push(payload),
    releaseCouponClaim: async (payload) => releasedClaims.push(payload),
  });

  const first = await cleanup({ draftId: "draft-1", reason: "draft_cancelled" });
  const second = await cleanup({ draftId: "draft-1", reason: "draft_cancelled" });

  assert.deepEqual(first, { holdsReleased: 2, couponClaimsChecked: 2 });
  assert.deepEqual(second, first);
  assert.equal(releasedHolds.length, 4);
  assert.equal(releasedClaims.length, 4);
});

test("terminal cleanup preserves holds and coupon claims when payment needs recovery", async () => {
  let releases = 0;
  const cleanup = createDraftTerminalCleanupService({
    findTransactions: async () => [
      { _id: "payment-pending", status: PAYMENT_TRANSACTION_STATUSES.PROCESSING },
    ],
    findHolds: async () => [{ _id: "hold-a" }],
    releaseHold: async () => { releases += 1; },
    releaseCouponClaim: async () => { releases += 1; },
  });

  await assert.rejects(
    cleanup({ draftId: "draft-1", reason: "draft_cancelled" }),
    ({ message }) => message === "PAYMENT_OPERATION_IN_PROGRESS",
  );
  assert.equal(releases, 0);
});

test("explicit cancellation marks the Draft once and retries terminal cleanup", async () => {
  let saves = 0;
  let cleanups = 0;
  const draft = {
    _id: "draft-1",
    status: DRAFT_BOOKING_STATUS.DRAFT,
    currentStep: "review",
    save: async () => { saves += 1; },
  };
  const cancel = createCancelDraftBookingService({
    findDraft: async () => draft,
    cleanup: async () => { cleanups += 1; },
  });

  await cancel({ draftId: draft._id, userId: "user-1" });
  await cancel({ draftId: draft._id, userId: "user-1" });

  assert.equal(draft.status, DRAFT_BOOKING_STATUS.CANCELLED);
  assert.equal(draft.currentStep, "review");
  assert.equal(saves, 1);
  assert.equal(cleanups, 2);
});

test("terminal lifecycle belongs to status while currentStep remains a valid wizard step", () => {
  const currentStep = DraftBooking.schema.path("currentStep");
  assert.equal(currentStep.enumValues.includes("cancelled"), false);
  assert.equal(currentStep.enumValues.includes("expired"), false);
  assert.equal(currentStep.enumValues.includes("review"), true);
  assert.deepEqual(buildExpiredDraftUpdate(), {
    $set: { status: DRAFT_BOOKING_STATUS.EXPIRED },
  });
});

test("explicit cancellation does not mark the Draft when payment recovery owns it", async () => {
  let saves = 0;
  const draft = {
    _id: "draft-1",
    status: DRAFT_BOOKING_STATUS.DRAFT,
    save: async () => { saves += 1; },
  };
  const cancel = createCancelDraftBookingService({
    findDraft: async () => draft,
    cleanup: async () => {
      throw Object.assign(new Error("PAYMENT_OPERATION_IN_PROGRESS"), { statusCode: 409 });
    },
  });

  await assert.rejects(
    cancel({ draftId: draft._id, userId: "user-1" }),
    ({ message }) => message === "PAYMENT_OPERATION_IN_PROGRESS",
  );
  assert.equal(draft.status, DRAFT_BOOKING_STATUS.DRAFT);
  assert.equal(saves, 0);
});

test("expiration performs cleanup before marking every eligible Draft expired", async () => {
  const cleaned = [];
  const expire = createExpireOldDraftBookingsService({
    findDrafts: async () => [
      { _id: "new-expiry", status: DRAFT_BOOKING_STATUS.DRAFT },
      { _id: "retry-expiry", status: DRAFT_BOOKING_STATUS.DRAFT },
    ],
    markExpired: async (id) => ({ _id: id, status: DRAFT_BOOKING_STATUS.EXPIRED }),
    cleanup: async ({ draftId }) => { cleaned.push(draftId); },
  });

  const result = await expire();
  assert.deepEqual(result, { modifiedCount: 2, cleanedCount: 2, deferredCount: 0 });
  assert.deepEqual(cleaned, ["new-expiry", "retry-expiry"]);
});

test("expiration defers cleanup when payment recovery owns the Draft resources", async () => {
  const expire = createExpireOldDraftBookingsService({
    findDrafts: async () => [{ _id: "paid-draft", status: DRAFT_BOOKING_STATUS.DRAFT }],
    markExpired: async (id) => ({ _id: id, status: DRAFT_BOOKING_STATUS.EXPIRED }),
    cleanup: async () => {
      throw Object.assign(new Error("PAYMENT_OPERATION_IN_PROGRESS"), { statusCode: 409 });
    },
  });

  const result = await expire();
  assert.deepEqual(result, { modifiedCount: 0, cleanedCount: 0, deferredCount: 1 });
});

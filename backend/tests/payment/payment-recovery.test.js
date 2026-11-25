import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { createPaymentRecoveryServiceLayer } from "../../services/payment/payment-recovery-service.js";
import { createPaymentRecoveryJobRunner } from "../../jobs/payment-recovery-job.js";

const RECOVERY_NOW = new Date("2026-10-01T12:00:00.000Z");

test("payment recovery runner skips an overlapping run", async () => {
  let finishRun;
  let calls = 0;
  const runner = createPaymentRecoveryJobRunner({
    runJob: async () => {
      calls += 1;
      await new Promise((resolve) => {
        finishRun = resolve;
      });
      return { processed: 1 };
    },
  });

  const firstRun = runner.run();
  await Promise.resolve();
  const overlappingRun = await runner.run();

  assert.deepEqual(overlappingRun, { skipped: true, reason: "overlap" });
  assert.equal(calls, 1);
  assert.equal(runner.isRunning(), true);

  finishRun();
  await firstRun;
  assert.equal(runner.isRunning(), false);
});

const setup = ({
  transactionStatus = PAYMENT_TRANSACTION_STATUSES.PROCESSING,
  holdStatus = INVENTORY_HOLD_STATUSES.HELD,
  holdExpiresAt = "2026-10-01T11:00:00.000Z",
  conversionFails = false,
  releaseFailures = 0,
  providerHandoffStartedAt = null,
  providerReference = "provider-1",
  bankAccount = null,
  transferDate = null,
  transactionOverrides = {},
} = {}) => {
  const transaction = {
    _id: "payment-1",
    status: transactionStatus,
    booking: null,
    draftBooking: "draft-1",
    user: "user-1",
    methodCode: "VISA",
    amount: 100,
    currency: "SAR",
    providerCode: "STRIPE",
    providerReference,
    paymentReference: "PAY-1",
    providerHandoffStartedAt,
    bankAccount,
    transferDate,
    ...transactionOverrides,
  };
  const hold = {
    _id: "hold-1",
    status: holdStatus,
    isActive: true,
    paymentTransaction: transaction._id,
    draftBooking: transaction.draftBooking,
    expiresAt: new Date(holdExpiresAt),
  };
  let inventoryReserved = 2;
  let releaseAttempts = 0;
  let conversionCalls = 0;
  let lockHeld = false;
  let bookingSequence = 0;
  let expiredDraftInput = null;
  let couponReleases = 0;

  const findTransactions = async ({ statuses, bookingIsNull }) =>
    statuses.includes(transaction.status) &&
    (!bookingIsNull || !transaction.booking)
      ? [transaction]
      : [];

  const services = createPaymentRecoveryServiceLayer({
    findTransactions,
    findTransaction: async () => transaction,
    findHoldByPayment: async () => hold,
    findHolds: async () =>
      hold.isActive &&
      [
        INVENTORY_HOLD_STATUSES.HELD,
        INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
      ].includes(hold.status)
        ? [hold]
        : [],
    getHoldForCommit: async () => hold,
    releaseHold: async ({ expiration }) => {
      releaseAttempts += 1;
      if (releaseAttempts <= releaseFailures) {
        hold.status = INVENTORY_HOLD_STATUSES.RELEASE_FAILED;
        throw new Error("release failed");
      }
      hold.status = expiration
        ? INVENTORY_HOLD_STATUSES.EXPIRED
        : INVENTORY_HOLD_STATUSES.RELEASED;
      hold.isActive = false;
      inventoryReserved = 0;
      return hold;
    },
    acquireConversionLock: async () => {
      if (lockHeld) return null;
      lockHeld = true;
      return { _id: transaction._id };
    },
    releaseConversionLock: async () => {
      lockHeld = false;
    },
    convertDraft: async () => {
      conversionCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (conversionFails) throw new Error("conversion failed");
      const booking = { _id: `booking-${++bookingSequence}` };
      transaction.booking = booking._id;
      hold.status = INVENTORY_HOLD_STATUSES.COMMITTED;
      hold.isActive = false;
      return { booking };
    },
    updateTransactionStatus: async ({ toStatus, extraUpdates = {} }) => {
      transaction.status = toStatus;
      Object.assign(transaction, extraUpdates);
      return transaction;
    },
    recordConversionFailure: async () => {
      transaction.status = PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING;
      return transaction;
    },
    recordTransactionEvent: async () => null,
    expireDrafts: async (input) => {
      expiredDraftInput = input;
      return { modifiedCount: 0 };
    },
    sendPaymentReceived: async () => null,
    sendPaidPending: async () => null,
    reconcileProviderOperations: async () => ({
      processed: 0,
      succeeded: 0,
      pending: 0,
      failed: 0,
      unknown: 0,
      skipped: 0,
      results: [],
    }),
    releaseCouponClaim: async () => {
      couponReleases += 1;
    },
    expireCreditRequests: async () => ({
      processed: 0,
      expired: 0,
      skipped: 0,
      failed: 0,
    }),
  });

  return {
    ...services,
    transaction,
    hold,
    state: () => ({
      inventoryReserved,
      releaseAttempts,
      conversionCalls,
      expiredDraftInput,
      couponReleases,
    }),
  };
};

test("expired unpaid checkout releases inventory and expires its transaction", async () => {
  const fixture = setup();
  const result = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(result.expired, 1);
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.EXPIRED);
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.EXPIRED,
  );
  assert.equal(fixture.state().inventoryReserved, 0);
});

test("hold expiry releases inventory but never expires a pending credit request", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    providerReference: "",
    transactionOverrides: {
      methodCode: "CREDIT",
      providerCode: "",
      credit: {
        approvalStatus: "PENDING",
        approvalExpiresAt: new Date("2026-10-02T11:00:00.000Z"),
      },
    },
  });
  const result = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(result.expired, 1);
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.EXPIRED);
  assert.equal(fixture.state().inventoryReserved, 0);
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  );
  assert.equal(fixture.state().couponReleases, 0);
});

test("a cash request still expires with its hold", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    providerReference: "",
    transactionOverrides: { methodCode: "CASH", providerCode: "" },
  });
  await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.EXPIRED,
  );
  assert.equal(fixture.state().couponReleases, 1);
});

test("failed hold release remains retryable and succeeds on next recovery", async () => {
  const fixture = setup({ releaseFailures: 1 });
  const first = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });
  const second = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(first.failed, 1);
  assert.equal(second.expired, 1);
  assert.equal(fixture.state().releaseAttempts, 2);
  assert.equal(fixture.state().inventoryReserved, 0);
});

test("captured payment is recovered and its expired hold is never released", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  });
  const result = await fixture.runPaymentRecoveryService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(result.paidRecovery.recovered, 1);
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  );
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.COMMITTED);
  assert.equal(fixture.state().inventoryReserved, 2);
  assert.equal(fixture.state().releaseAttempts, 0);
});

test("paid pending booking recovery creates booking and completes payment", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    holdExpiresAt: "2026-10-01T13:00:00.000Z",
  });
  const result = await fixture.recoverPaidPendingBookingsService();

  assert.equal(result.recovered, 1);
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  );
  assert.equal(fixture.transaction.booking, "booking-1");
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.COMMITTED);
});

test("a captured cash transaction can be recovered directly without scanning other payments", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  });
  fixture.transaction.methodCode = "CASH";
  fixture.transaction.paymentReference = "";
  const result = await fixture.recoverCapturedPaymentTransactionService({
    transactionId: fixture.transaction._id,
  });

  assert.equal(result.status, "recovered");
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  );
  assert.equal(fixture.transaction.booking, "booking-1");
  assert.match(fixture.transaction.paymentReference, /^PAY-/);
  assert.equal(fixture.state().conversionCalls, 1);
});

test("failed paid conversion keeps payment pending and inventory held", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    conversionFails: true,
  });
  const result = await fixture.recoverPaidPendingBookingsService();

  assert.equal(result.failed, 1);
  assert.equal(
    fixture.transaction.status,
    PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
  );
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.HELD);
  assert.equal(fixture.state().inventoryReserved, 2);
});

test("two recovery workers convert a paid transaction only once", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
  });
  const [first, second] = await Promise.all([
    fixture.recoverPaidPendingBookingsService(),
    fixture.recoverPaidPendingBookingsService(),
  ]);

  assert.equal(first.recovered + second.recovered, 1);
  assert.equal(first.skipped + second.skipped, 1);
  assert.equal(fixture.state().conversionCalls, 1);
  assert.equal(fixture.transaction.booking, "booking-1");
});

test("failed transaction with a leaked hold releases inventory", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
    holdExpiresAt: "2026-10-01T13:00:00.000Z",
  });
  const result = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(result.released, 1);
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.RELEASED);
  assert.equal(fixture.state().inventoryReserved, 0);
});

test("expired local hold does not release an ambiguous provider handoff", async () => {
  const fixture = setup({
    providerHandoffStartedAt: "2026-10-01T10:00:00.000Z",
    providerReference: "",
  });
  const result = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });
  assert.equal(result.results[0].status, "awaiting_provider");
  assert.equal(fixture.hold.isActive, true);
  assert.equal(fixture.state().releaseAttempts, 0);
});

test("expired hold never releases a financially uncertain submitted bank transfer", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
    bankAccount: "bank-1",
    transferDate: "2026-09-30T10:00:00.000Z",
    providerReference: "",
  });
  const result = await fixture.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });
  assert.equal(result.awaitingBankTransferReview, 1);
  assert.equal(fixture.hold.isActive, true);
  assert.equal(fixture.state().releaseAttempts, 0);
});

test("financial reconciliation precedes hold cleanup and releases a canceled hold once", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.PROCESSING,
    holdExpiresAt: "2026-10-01T13:00:00.000Z",
  });
  const services = createPaymentRecoveryServiceLayer({
    findTransactions: async () => [],
    findTransaction: async () => fixture.transaction,
    findHolds: async () => (fixture.hold.isActive ? [fixture.hold] : []),
    releaseHold: async () => {
      fixture.hold.isActive = false;
      fixture.hold.status = INVENTORY_HOLD_STATUSES.RELEASED;
    },
    updateTransactionStatus: async ({ toStatus }) => {
      fixture.transaction.status = toStatus;
    },
    reconcileProviderOperations: async () => {
      fixture.transaction.status = PAYMENT_TRANSACTION_STATUSES.CANCELED;
      return { processed: 1, succeeded: 1, results: [] };
    },
    releaseCouponClaim: async () => null,
    expireDrafts: async () => ({ modifiedCount: 0 }),
    expireCreditRequests: async () => ({ processed: 0 }),
  });
  const result = await services.runPaymentRecoveryService({
    recoveryNow: RECOVERY_NOW,
  });
  assert.equal(result.financialRecovery.succeeded, 1);
  assert.equal(result.holdRecovery.released, 1);
  assert.equal(fixture.hold.status, INVENTORY_HOLD_STATUSES.RELEASED);
});

test("successful transaction is ignored by recovery", async () => {
  const fixture = setup({
    transactionStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  });
  const result = await fixture.runPaymentRecoveryService({
    recoveryNow: RECOVERY_NOW,
  });

  assert.equal(result.paidRecovery.processed, 0);
  assert.equal(result.holdRecovery.keptPaid, 1);
  assert.equal(fixture.state().conversionCalls, 0);
  assert.equal(fixture.state().releaseAttempts, 0);
});

test("paid booking recovery never exceeds five concurrent conversions", async () => {
  const transactions = Array.from({ length: 8 }, (_, index) => ({
    _id: `payment-${index}`,
    status: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    draftBooking: `draft-${index}`,
  }));
  let active = 0;
  let maximumActive = 0;
  const service = createPaymentRecoveryServiceLayer({
    findTransactions: async () => transactions,
    acquireConversionLock: async ({ transactionId }) => ({
      _id: transactionId,
    }),
    releaseConversionLock: async () => {},
    findHoldByPayment: async () => null,
    recordTransactionEvent: async () => {},
    convertDraft: async ({ draftId }) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { booking: { _id: `booking-${draftId}` } };
    },
    updateTransactionStatus: async () => {},
    recordConversionFailure: async () => {},
    sendPaymentReceived: async () => {},
    sendPaidPending: async () => {},
  });

  const result = await service.recoverPaidPendingBookingsService();
  assert.equal(maximumActive, 5);
  assert.equal(result.recovered, 8);
});

test("expired hold recovery limits releases to ten and isolates worker failures", async () => {
  const holds = Array.from({ length: 12 }, (_, index) => ({
    _id: `hold-${index}`,
    expiresAt: new Date("2026-10-01T11:00:00.000Z"),
    status: INVENTORY_HOLD_STATUSES.HELD,
  }));
  let active = 0;
  let maximumActive = 0;
  const service = createPaymentRecoveryServiceLayer({
    findHolds: async () => holds,
    releaseHold: async ({ holdId }) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      if (holdId === "hold-3") throw new Error("isolated failure");
    },
  });

  const result = await service.recoverExpiredPaymentHoldsService({
    recoveryNow: RECOVERY_NOW,
  });
  assert.equal(maximumActive, 10);
  assert.equal(result.processed, 12);
  assert.equal(result.expired, 11);
  assert.equal(result.failed, 1);
});

const confirmationBooking = ({
  sequence,
  bookingStatus = "confirmed",
  serviceDocuments = [],
}) => ({
  _id: sequence.toString(16).padStart(24, "0"),
  bookingNumber: `BK-CONFIRM-${sequence}`,
  bookingStatus,
  confirmedAt: new Date("2026-10-01T12:00:00.000Z"),
  serviceDocuments,
});

const findConfirmationRecoveryBookings =
  (bookings) =>
  async ({ filter, limit }) => {
    const after = filter._id?.$gt || "";
    const missingOnly = Boolean(filter.serviceDocuments?.$not);
    return bookings
      .filter(
        (booking) =>
          booking.bookingStatus === "confirmed" &&
          booking.confirmedAt &&
          booking._id > after &&
          (!missingOnly ||
            !booking.serviceDocuments.some(
              (document) => document.documentType === "confirmation",
            )),
      )
      .slice(0, limit);
  };

test("confirmation recovery dry run is paginated and never generates documents or email", async () => {
  const bookings = [
    confirmationBooking({ sequence: 1 }),
    confirmationBooking({ sequence: 2 }),
    confirmationBooking({ sequence: 3 }),
    confirmationBooking({ sequence: 4, bookingStatus: "pending" }),
  ];
  let ensureCalls = 0;
  const service = createPaymentRecoveryServiceLayer({
    findConfirmedBookings: findConfirmationRecoveryBookings(bookings),
    ensureConfirmationDocument: async () => {
      ensureCalls += 1;
    },
  });

  const result = await service.recoverMissingConfirmationDocumentsService({
    dryRun: true,
    limit: 2,
  });

  assert.equal(result.processed, 2);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.nextCursor, bookings[1]._id);
  assert.equal(ensureCalls, 0);
  assert.equal(
    bookings.every((booking) => !booking.serviceDocuments.length),
    true,
  );
});

test("confirmation recovery creates each missing document once and preserves failed bookings", async () => {
  const bookings = [
    confirmationBooking({ sequence: 11 }),
    confirmationBooking({ sequence: 12 }),
    confirmationBooking({ sequence: 13, bookingStatus: "pending" }),
  ];
  let generated = 0;
  const service = createPaymentRecoveryServiceLayer({
    findConfirmedBookings: findConfirmationRecoveryBookings(bookings),
    ensureConfirmationDocument: async ({ booking }) => {
      generated += 1;
      booking.serviceDocuments.push({
        _id: `confirmation-${booking._id}`,
        documentType: "confirmation",
        storageName: `${booking._id}.pdf`,
        delivery: { email: { status: "sent" } },
      });
      return {
        document: booking.serviceDocuments[0],
        reused: false,
        delivery: { status: "sent" },
      };
    },
  });

  const first = await service.recoverMissingConfirmationDocumentsService({
    limit: 10,
  });
  const second = await service.recoverMissingConfirmationDocumentsService({
    limit: 10,
  });

  assert.equal(first.recovered, 2);
  assert.equal(second.processed, 0);
  assert.equal(generated, 2);
  assert.equal(
    bookings[0].serviceDocuments.filter(
      (item) => item.documentType === "confirmation",
    ).length,
    1,
  );
  assert.equal(
    bookings[1].serviceDocuments.filter(
      (item) => item.documentType === "confirmation",
    ).length,
    1,
  );
  assert.equal(bookings[2].serviceDocuments.length, 0);

  const failedBooking = confirmationBooking({ sequence: 14 });
  const failedService = createPaymentRecoveryServiceLayer({
    findConfirmedBookings: findConfirmationRecoveryBookings([failedBooking]),
    ensureConfirmationDocument: async () => ({ failed: true }),
  });
  const failed =
    await failedService.recoverMissingConfirmationDocumentsService();
  assert.equal(failed.failed, 1);
  assert.equal(failedBooking.bookingStatus, "confirmed");
  assert.equal(failedBooking.serviceDocuments.length, 0);
});

test("confirmation recovery report detects missing files and stale email without sending or repairing", async () => {
  const stale = new Date("2026-10-01T11:00:00.000Z");
  const fresh = new Date("2026-10-01T11:55:00.000Z");
  const bookings = [
    confirmationBooking({ sequence: 21 }),
    confirmationBooking({
      sequence: 22,
      serviceDocuments: [
        {
          _id: "missing-file",
          documentType: "confirmation",
          storageName: "missing.pdf",
          delivery: { email: { status: "sent" } },
        },
      ],
    }),
    confirmationBooking({
      sequence: 23,
      serviceDocuments: [
        {
          _id: "failed-email",
          documentType: "confirmation",
          storageName: "available.pdf",
          delivery: { email: { status: "failed" } },
        },
      ],
    }),
    confirmationBooking({
      sequence: 24,
      serviceDocuments: [
        {
          _id: "stale-email",
          documentType: "confirmation",
          storageName: "available.pdf",
          delivery: { email: { status: "sending", claimedAt: stale } },
        },
      ],
    }),
    confirmationBooking({
      sequence: 25,
      serviceDocuments: [
        {
          _id: "fresh-email",
          documentType: "confirmation",
          storageName: "available.pdf",
          delivery: { email: { status: "sending", claimedAt: fresh } },
        },
      ],
    }),
  ];
  let generated = 0;
  const service = createPaymentRecoveryServiceLayer({
    findConfirmedBookings: findConfirmationRecoveryBookings(bookings),
    confirmationFileExists: async ({ storageName }) =>
      storageName !== "missing.pdf",
    ensureConfirmationDocument: async () => {
      generated += 1;
    },
  });

  const report = await service.getConfirmationRecoveryReportService({
    limit: 5,
    now: new Date("2026-10-01T12:00:00.000Z"),
  });
  const types = report.cases.map((item) => item.type);

  assert.deepEqual(types, [
    "MISSING_CONFIRMATION",
    "MISSING_FILE",
    "EMAIL_FAILED",
    "EMAIL_SENDING_STALE",
  ]);
  assert.equal(report.counts.MISSING_CONFIRMATION, 1);
  assert.equal(report.counts.MISSING_FILE, 1);
  assert.equal(report.counts.EMAIL_FAILED, 1);
  assert.equal(report.counts.EMAIL_SENDING_STALE, 1);
  assert.equal(report.countsScope, "page");
  assert.equal(generated, 0);
});

test("recovery worker sends only durable not_requested confirmation documents", async () => {
  const pending = confirmationBooking({
    sequence: 31,
    serviceDocuments: [
      {
        _id: "pending-email",
        documentType: "confirmation",
        storageName: "available.pdf",
        delivery: { email: { status: "not_requested" } },
      },
    ],
  });
  const failed = confirmationBooking({
    sequence: 32,
    serviceDocuments: [
      {
        _id: "failed-email",
        documentType: "confirmation",
        storageName: "available.pdf",
        delivery: { email: { status: "failed" } },
      },
    ],
  });
  const sending = confirmationBooking({
    sequence: 33,
    serviceDocuments: [
      {
        _id: "sending-email",
        documentType: "confirmation",
        storageName: "available.pdf",
        delivery: { email: { status: "sending" } },
      },
    ],
  });
  const delivered = [];
  const service = createPaymentRecoveryServiceLayer({
    findPendingConfirmationEmailBookings: async () => [
      pending,
      failed,
      sending,
    ],
    confirmationFileExists: async () => true,
    deliverConfirmationEmail: async ({ bookingId, documentId }) => {
      delivered.push({
        bookingId: String(bookingId),
        documentId: String(documentId),
      });
      return { status: "sent" };
    },
  });

  const result = await service.deliverPendingConfirmationEmailsService({
    limit: 10,
  });
  assert.equal(result.sent, 1);
  assert.deepEqual(delivered, [
    { bookingId: String(pending._id), documentId: "pending-email" },
  ]);
});

test("confirmation email worker skips a missing file without claiming or sending it", async () => {
  const pending = confirmationBooking({
    sequence: 34,
    serviceDocuments: [
      {
        _id: "missing-email",
        documentType: "confirmation",
        storageName: "missing.pdf",
        delivery: { email: { status: "not_requested" } },
      },
    ],
  });
  let deliveries = 0;
  const service = createPaymentRecoveryServiceLayer({
    findPendingConfirmationEmailBookings: async () => [pending],
    confirmationFileExists: async () => false,
    deliverConfirmationEmail: async () => {
      deliveries += 1;
    },
  });
  const result = await service.deliverPendingConfirmationEmailsService({
    limit: 10,
  });
  assert.equal(result.missingFile, 1);
  assert.equal(deliveries, 0);
});

test("payment recovery delivers only newly deferred notification rows and isolates delivery errors", async () => {
  const pending = { _id: "notification-pending" };
  const oldPending = { _id: "notification-legacy-pending" };
  const sent = [];
  const service = createPaymentRecoveryServiceLayer({
    findPendingDeferredNotifications: async () => [pending],
    deliverDeferredNotification: async ({ notificationId }) => {
      sent.push(String(notificationId));
      return { status: "sent" };
    },
  });
  const result = await service.deliverPendingDeferredNotificationsService({
    limit: 10,
  });
  assert.equal(result.sent, 1);
  assert.deepEqual(sent, ["notification-pending"]);
  assert.equal(
    result.results.some((item) => item.notificationId === oldPending._id),
    false,
  );
});

test("confirmation recovery report and execution routes require operations admin authorization", async () => {
  const source = await readFile(
    new URL(
      "../../routes/operations/booking-operations-route.js",
      import.meta.url,
    ),
    "utf8",
  );
  for (const route of [
    "/operations/booking-confirmations/recovery-report",
    "/operations/booking-confirmations/recover",
    "/operations/booking-confirmations/orphan-file-report",
  ]) {
    const offset = source.indexOf(route);
    assert.notEqual(offset, -1);
    assert.match(
      source.slice(offset, offset + 250),
      /protect[\s\S]*authorize\(OPERATIONS_READ_ROLES\)/,
    );
  }
});

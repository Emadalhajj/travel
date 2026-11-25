import assert from "node:assert/strict";
import test from "node:test";

import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { FULFILLMENT_STATUS } from "../../constants/booking/booking-fulfillment.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { transitionBookingStatusService } from
  "../../services/booking/booking-lifecycle-service.js";
import { updateBookingFulfillmentService } from
  "../../services/operations/booking-fulfillment-service.js";
import bookingRoute from "../../routes/booking/booking-route.js";

const BOOKING_ID = "507f1f77bcf86cd799439011";
const booking = (overrides = {}) => ({
  _id: BOOKING_ID,
  __v: 1,
  bookingStatus: BOOKING_STATUS.CONFIRMED,
  paymentStatus: "paid",
  fulfillment: {
    serviceType: "EXTRA_SERVICE",
    status: FULFILLMENT_STATUS.IN_PROGRESS,
    currentStep: "SERVICE_READY",
  },
  ...overrides,
});

const lifecycleDependencies = ({ current, updateResult } = {}) => ({
  findBooking: async () => current,
  compareAndSetBooking: async (_filter, update) => updateResult?.(update),
  createBookingLog: async () => {},
  createAudit: async () => {},
  captureConfirmationBrandingSnapshot: async () => ({ companyNameEn: "Historical Identity" }),
  findPaymentTransactions: async () => [],
});

test("paid or captured booking cannot be cancelled before refund", async () => {
  const current = booking({ paymentStatus: "paid" });
  await assert.rejects(
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: {
        ...lifecycleDependencies({ current }),
        findPaymentTransactions: async () => [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
      },
    }),
    ({ message }) => message === "PAID_PAYMENT_CANCEL_FORBIDDEN",
  );
});

test("pending or ambiguous payment blocks booking cancellation", async () => {
  const current = booking();
  await assert.rejects(
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: {
        ...lifecycleDependencies({ current }),
        findPaymentTransactions: async () => [{ status: PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW }],
      },
    }),
    ({ message }) => message === "PAYMENT_OPERATION_IN_PROGRESS",
  );
});

test("fully refunded transaction permits booking cancellation", async () => {
  const current = booking({ paymentStatus: "refunded" });
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CANCELLED,
    dependencies: {
      ...lifecycleDependencies({
        current,
        updateResult: (update) => ({ ...current, bookingStatus: update.$set.bookingStatus }),
      }),
      findPaymentTransactions: async () => [{ status: PAYMENT_TRANSACTION_STATUSES.REFUNDED }],
    },
  });
  assert.equal(result.bookingStatus, BOOKING_STATUS.CANCELLED);
});

test("booking completion rejects incomplete fulfillment", async () => {
  const current = booking();
  await assert.rejects(
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.COMPLETED,
      dependencies: lifecycleDependencies({ current }),
    }),
    ({ message, field }) =>
      message === "BOOKING_FULFILLMENT_INCOMPLETE" && field === "fulfillment",
  );
});

test("booking completion succeeds through the central transition", async () => {
  const current = booking({
    fulfillment: {
      serviceType: "EXTRA_SERVICE",
      status: FULFILLMENT_STATUS.COMPLETED,
      currentStep: "DELIVERED",
    },
  });
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.COMPLETED,
    dependencies: lifecycleDependencies({
      current,
      updateResult: (update) => ({
        ...current,
        bookingStatus: update.$set.bookingStatus,
      }),
    }),
  });
  assert.equal(result.bookingStatus, BOOKING_STATUS.COMPLETED);
});

test("admin confirmation persists a durable confirmation-document intent", async () => {
  const current = booking({
    bookingStatus: BOOKING_STATUS.PENDING,
    confirmedAt: null,
  });
  let statusUpdate;
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CONFIRMED,
    userId: "admin-1",
    dependencies: {
      ...lifecycleDependencies({
        current,
        updateResult: (update) => {
          statusUpdate = update;
          return {
          ...current,
          bookingStatus: update.$set.bookingStatus,
          confirmedAt: update.$set.confirmedAt,
          };
        },
      }),
    },
  });
  assert.equal(result.bookingStatus, BOOKING_STATUS.CONFIRMED);
  assert.ok(result.confirmedAt);
  assert.equal(statusUpdate.$set.confirmationDocumentGenerationIntent.status, "pending");
  assert.equal(statusUpdate.$set.confirmationDocumentGenerationIntent.event, "booking_confirmation_document");
  assert.equal(
    statusUpdate.$set.confirmationDocumentGenerationIntent.brandingSnapshot.companyNameEn,
    "Historical Identity",
  );
});

test("repeating admin confirmation does not generate a document inline", async () => {
  const current = booking({ confirmedAt: new Date("2030-01-01T00:00:00.000Z") });
  let writes = 0;
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CONFIRMED,
    dependencies: {
      ...lifecycleDependencies({ current, updateResult: async () => { writes += 1; } }),
    },
  });
  assert.equal(result, current);
  assert.equal(writes, 0);
});

test("a concurrent admin confirmation leaves generation to the durable worker", async () => {
  const current = booking({ bookingStatus: BOOKING_STATUS.PENDING, confirmedAt: null });
  const confirmed = booking({ confirmedAt: new Date("2030-01-01T00:00:00.000Z") });
  let reads = 0;
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CONFIRMED,
    dependencies: {
      ...lifecycleDependencies({ current, updateResult: () => null }),
      findBooking: async () => (reads++ === 0 ? current : confirmed),
    },
  });
  assert.equal(result, confirmed);
});

test("booking cancellation atomically cancels active fulfillment", async () => {
  const current = booking({ paymentStatus: "pending" });
  let update;
  await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CANCELLED,
    dependencies: lifecycleDependencies({
      current,
      updateResult: (value) => {
        update = value;
        return {
          ...current,
          bookingStatus: BOOKING_STATUS.CANCELLED,
          fulfillment: { ...current.fulfillment, status: FULFILLMENT_STATUS.CANCELLED },
        };
      },
    }),
  });
  assert.equal(update.$set.bookingStatus, BOOKING_STATUS.CANCELLED);
  assert.equal(update.$set["fulfillment.status"], FULFILLMENT_STATUS.CANCELLED);
});

test("cancelled booking cannot progress fulfillment", async () => {
  const current = booking({ bookingStatus: BOOKING_STATUS.CANCELLED });
  await assert.rejects(
    updateBookingFulfillmentService({
      bookingId: BOOKING_ID,
      nextStep: "DELIVERED",
      dependencies: {
        findBooking: async () => current,
        compareAndSetBooking: async () => assert.fail("must not write"),
      },
    }),
    ({ message }) => message === "FULFILLMENT_BOOKING_TERMINAL",
  );
});

test("last fulfillment step delegates booking completion exactly once", async () => {
  const current = booking();
  let writes = 0;
  let completions = 0;
  await updateBookingFulfillmentService({
    bookingId: BOOKING_ID,
    nextStep: "DELIVERED",
    status: FULFILLMENT_STATUS.IN_PROGRESS,
    dependencies: {
      findBooking: async () => current,
      compareAndSetBooking: async (_filter, update) => {
        writes += 1;
        return { ...current, __v: 2, fulfillment: update.$set.fulfillment };
      },
      transitionBookingStatus: async () => { completions += 1; },
      createBookingLog: async () => {},
      createAudit: async () => {},
      notify: async () => {},
    },
  });
  assert.equal(writes, 1);
  assert.equal(completions, 1);
});

test("two concurrent final-step requests produce one fulfillment write and one completion", async () => {
  let current = booking();
  let writes = 0;
  let completions = 0;
  let bookingCompleted = false;
  const dependencies = {
    findBooking: async () => current,
    compareAndSetBooking: async (filter, update) => {
      if (filter.__v !== current.__v) return null;
      writes += 1;
      current = { ...current, __v: current.__v + 1, fulfillment: update.$set.fulfillment };
      return current;
    },
    transitionBookingStatus: async () => {
      if (!bookingCompleted) {
        bookingCompleted = true;
        completions += 1;
      }
    },
    createBookingLog: async () => {},
    createAudit: async () => {},
    notify: async () => {},
  };
  await Promise.all([
    updateBookingFulfillmentService({
      bookingId: BOOKING_ID,
      nextStep: "DELIVERED",
      status: FULFILLMENT_STATUS.IN_PROGRESS,
      dependencies,
    }),
    updateBookingFulfillmentService({
      bookingId: BOOKING_ID,
      nextStep: "DELIVERED",
      status: FULFILLMENT_STATUS.IN_PROGRESS,
      dependencies,
    }),
  ]);
  assert.equal(writes, 1);
  assert.equal(completions, 1);
});

test("legacy admin Booking payment mutation route is absent", () => {
  const paths = bookingRoute.stack
    .filter((layer) => layer.route)
    .map((layer) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`);
  assert.equal(paths.includes("patch /bookings/:id/payment-status"), false);
});

const createConcurrentStore = (initial = {}) => {
  let state = booking(initial);
  let auditWrites = 0;
  const findBooking = async () => ({
    ...state,
    fulfillment: { ...state.fulfillment },
  });
  const compareAndSetBooking = async (filter, update) => {
    if (filter.__v !== state.__v) return null;
    if (filter.bookingStatus && filter.bookingStatus !== state.bookingStatus) return null;
    const next = { ...state, fulfillment: { ...state.fulfillment } };
    for (const [path, value] of Object.entries(update.$set || {})) {
      if (path.startsWith("fulfillment.")) {
        next.fulfillment[path.slice("fulfillment.".length)] = value;
      } else {
        next[path] = value;
      }
    }
    next.__v += update.$inc?.__v || 0;
    state = next;
    return findBooking();
  };
  const lifecycleDependencies = {
    findBooking,
    compareAndSetBooking,
    findPaymentTransactions: async () => [
      { status: PAYMENT_TRANSACTION_STATUSES.REFUNDED },
    ],
    createBookingLog: async () => { auditWrites += 1; },
    createAudit: async () => { auditWrites += 1; },
  };
  const fulfillmentDependencies = {
    findBooking,
    compareAndSetBooking,
    createBookingLog: async () => { auditWrites += 1; },
    createAudit: async () => { auditWrites += 1; },
    notify: async () => {},
    transitionBookingStatus: (payload) => transitionBookingStatusService({
      ...payload,
      dependencies: lifecycleDependencies,
    }),
  };
  return {
    state: () => state,
    auditWrites: () => auditWrites,
    lifecycleDependencies,
    fulfillmentDependencies,
  };
};

test("crash after final fulfillment persistence is recovered by the same final-step request", async () => {
  const current = booking({
    fulfillment: {
      serviceType: "EXTRA_SERVICE",
      status: FULFILLMENT_STATUS.COMPLETED,
      currentStep: "DELIVERED",
    },
  });
  let completions = 0;
  await updateBookingFulfillmentService({
    bookingId: BOOKING_ID,
    nextStep: "DELIVERED",
    status: FULFILLMENT_STATUS.IN_PROGRESS,
    dependencies: {
      findBooking: async () => current,
      transitionBookingStatus: async () => { completions += 1; },
    },
  });
  assert.equal(completions, 1);
});

test("final step racing cancellation cannot produce a mixed terminal state", async () => {
  const store = createConcurrentStore();
  await Promise.allSettled([
    updateBookingFulfillmentService({
      bookingId: BOOKING_ID,
      nextStep: "DELIVERED",
      status: FULFILLMENT_STATUS.IN_PROGRESS,
      dependencies: store.fulfillmentDependencies,
    }),
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: store.lifecycleDependencies,
    }),
  ]);
  const result = store.state();
  assert.equal(
    result.bookingStatus === BOOKING_STATUS.COMPLETED,
    result.fulfillment.status === FULFILLMENT_STATUS.COMPLETED,
  );
  assert.equal(
    result.bookingStatus === BOOKING_STATUS.CANCELLED,
    result.fulfillment.status === FULFILLMENT_STATUS.CANCELLED,
  );
});

test("advance racing cancellation leaves cancellation terminal and blocks active fulfillment", async () => {
  const store = createConcurrentStore({
    fulfillment: {
      serviceType: "EXTRA_SERVICE",
      status: FULFILLMENT_STATUS.IN_PROGRESS,
      currentStep: "IN_PROGRESS",
    },
  });
  await Promise.allSettled([
    updateBookingFulfillmentService({
      bookingId: BOOKING_ID,
      nextStep: "SERVICE_READY",
      status: FULFILLMENT_STATUS.IN_PROGRESS,
      dependencies: store.fulfillmentDependencies,
    }),
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: store.lifecycleDependencies,
    }),
  ]);
  const result = store.state();
  if (result.bookingStatus === BOOKING_STATUS.CANCELLED) {
    assert.equal(result.fulfillment.status, FULFILLMENT_STATUS.CANCELLED);
  } else {
    assert.equal(result.bookingStatus, BOOKING_STATUS.CONFIRMED);
    assert.equal(result.fulfillment.status, FULFILLMENT_STATUS.IN_PROGRESS);
    assert.equal(result.fulfillment.currentStep, "SERVICE_READY");
  }
  assert.notEqual(
    result.bookingStatus === BOOKING_STATUS.CANCELLED &&
      result.fulfillment.status === FULFILLMENT_STATUS.IN_PROGRESS,
    true,
  );
});

for (const nextStep of ["SERVICE_READY", "DELIVERED"]) {
  test(`failure racing ${nextStep} produces one coherent fulfillment outcome`, async () => {
    const store = createConcurrentStore();
    await Promise.allSettled([
      updateBookingFulfillmentService({
        bookingId: BOOKING_ID,
        nextStep: "SERVICE_READY",
        status: FULFILLMENT_STATUS.FAILED,
        actionRequiredReason: "Provider failure",
        dependencies: store.fulfillmentDependencies,
      }),
      updateBookingFulfillmentService({
        bookingId: BOOKING_ID,
        nextStep,
        status: FULFILLMENT_STATUS.IN_PROGRESS,
        dependencies: store.fulfillmentDependencies,
      }),
    ]);
    const result = store.state();
    assert.notEqual(
      result.fulfillment.status === FULFILLMENT_STATUS.FAILED &&
        result.bookingStatus === BOOKING_STATUS.COMPLETED,
      true,
    );
  });
}

test("duplicate cancellation has one effective audit outcome", async () => {
  const store = createConcurrentStore();
  await Promise.all([
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: store.lifecycleDependencies,
    }),
    transitionBookingStatusService({
      bookingId: BOOKING_ID,
      nextStatus: BOOKING_STATUS.CANCELLED,
      dependencies: store.lifecycleDependencies,
    }),
  ]);
  assert.equal(store.state().bookingStatus, BOOKING_STATUS.CANCELLED);
  assert.equal(store.state().fulfillment.status, FULFILLMENT_STATUS.CANCELLED);
  assert.equal(store.auditWrites(), 2);
});

test("booking cancellation releases only its committed Draft inventory", async () => {
  const current = booking({ sourceDraft: "draft-1", paymentStatus: "pending" });
  const releases = [];
  const result = await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CANCELLED,
    dependencies: {
      ...lifecycleDependencies({
        current,
        updateResult: (update) => ({
          ...current,
          bookingStatus: update.$set.bookingStatus,
          sourceDraft: current.sourceDraft,
        }),
      }),
      releaseCommittedInventory: async (payload) => releases.push(payload),
    },
  });
  assert.equal(result.bookingStatus, BOOKING_STATUS.CANCELLED);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].draftBooking, "draft-1");
});

test("retrying an already-cancelled booking repairs an interrupted inventory release", async () => {
  const current = booking({
    bookingStatus: BOOKING_STATUS.CANCELLED,
    sourceDraft: "draft-1",
  });
  let releases = 0;
  await transitionBookingStatusService({
    bookingId: BOOKING_ID,
    nextStatus: BOOKING_STATUS.CANCELLED,
    dependencies: {
      ...lifecycleDependencies({ current }),
      releaseCommittedInventory: async () => { releases += 1; },
    },
  });
  assert.equal(releases, 1);
});

import assert from "node:assert/strict";
import mongoose from "mongoose";
import test from "node:test";

import BookingRoute from "../../routes/booking/booking-route.js";
import { protect } from "../../middleware/authMiddleware.js";
import { buildCustomerDashboardScope } from "../../controllers/booking/customer-dashboard-controller.js";
import {
  buildCustomerDashboardBookingPipeline,
  buildCustomerDashboardCreditDebtPipeline,
  buildCustomerDashboardDraftPipeline,
  buildCustomerDashboardFinancialSummaryPipeline,
  buildCustomerDashboardRecentTransactionsPipeline,
  resolveCustomerDashboardFilters,
} from "../../services/reports/customer-dashboard-service.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";

const ownerId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
const filters = resolveCustomerDashboardFilters(
  {
    fromDate: "2026-11-01",
    toDate: "2026-11-30",
    status: "confirmed",
    serviceType: "trip",
  },
  new Date("2026-11-18T12:00:00.000Z"),
);

const hasOwnedBookingScope = (pipeline) =>
  pipeline.some((stage) =>
    stage.$match?.$or?.some((clause) =>
      clause["ownedBooking.user"]?.equals?.(ownerId),
    ),
  );

test("dashboard controller derives account scope only from the authenticated session", () => {
  assert.deepEqual(
    buildCustomerDashboardScope({
      user: { _id: ownerId },
      query: { userId: otherUserId },
    }),
    { userId: ownerId },
  );
  assert.deepEqual(
    buildCustomerDashboardScope({ query: { userId: otherUserId } }),
    { userId: undefined },
  );
});

test("booking aggregate scopes owner and groups financial totals by currency", () => {
  const pipeline = buildCustomerDashboardBookingPipeline(ownerId, filters);
  assert.deepEqual(pipeline[0].$match, {
    user: ownerId,
    isDeleted: false,
    createdAt: filters.dateRange,
    bookingStatus: "confirmed",
    serviceType: "TRIP",
  });
  const group = pipeline[1].$facet.amountsByCurrency[0].$group;
  assert.deepEqual(group._id, { $ifNull: ["$pricing.currency", "SAR"] });
  assert.equal(Boolean(group.total), true);
  assert.equal(Boolean(group.paid), true);
  assert.equal(Boolean(group.remaining), true);
  assert.deepEqual(pipeline[1].$facet.amountsByCurrency[2].$project.paid, {
    $round: ["$paid", 2],
  });
  const bookingTypeGroup = pipeline[1].$facet.byType[0].$group._id.$switch;
  assert.equal(bookingTypeGroup.branches[0].case.$ne[1], "");
  assert.equal(bookingTypeGroup.branches[0].then.$toUpper.$trim.input.$ifNull[0], "$serviceType");
  assert.equal(bookingTypeGroup.branches[1].then.$toLower, "$bookingType");
  assert.deepEqual(bookingTypeGroup.default, {
    $ifNull: ["$bookingContext", "OTHER"],
  });
  const draftOnlyStatusPipeline = buildCustomerDashboardBookingPipeline(
    ownerId,
    { ...filters, status: "pending_review" },
  );
  assert.equal(draftOnlyStatusPipeline[0].$match._id, null);
});

test("draft type aggregate falls back to booking context when service type is blank", () => {
  const pipeline = buildCustomerDashboardDraftPipeline(ownerId, filters);
  const typeSwitch = pipeline[1].$facet.byType[0].$group._id.$switch;
  assert.equal(typeSwitch.branches[0].case.$ne[1], "");
  assert.deepEqual(typeSwitch.default, {
    $ifNull: ["$bookingContext", "OTHER"],
  });
});

test("payment aggregate separates captures, credit collections, refunds and top-ups", () => {
  const pipeline = buildCustomerDashboardFinancialSummaryPipeline(
    ownerId,
    filters,
  );
  assert.equal(pipeline[0].$match.user, ownerId);
  assert.equal(hasOwnedBookingScope(pipeline), true);
  const group = pipeline.find((stage) => stage.$group)?.$group;
  assert.deepEqual(group._id, {
    $ifNull: ["$financialEvents.currency", "$currency"],
  });
  const paymentConditions = group.payments.$sum.$cond[0].$and;
  assert.ok(
    paymentConditions.some(
      (condition) =>
        condition.$eq?.[0] === "$financialEvents.type" &&
        condition.$eq[1] === "CAPTURE",
    ),
  );
  assert.ok(
    paymentConditions.some(
      (condition) =>
        condition.$eq?.[0] === "$purpose" &&
        condition.$eq[1] === PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
    ),
  );
  assert.ok(
    paymentConditions.some(
      (condition) =>
        condition.$eq?.[0]?.$ifNull?.[0] === "$creditCollectionOf" &&
        condition.$eq[1] === null,
    ),
  );
  assert.ok(
    paymentConditions.some(
      (condition) =>
        condition.$ne?.[0] === "$methodCode" && condition.$ne[1] === "CREDIT",
    ),
  );
  assert.ok(
    group.collections.$sum.$cond[0].$and.some(
      (condition) => condition.$ne?.[0]?.$ifNull?.[0] === "$creditCollectionOf",
    ),
  );
  assert.deepEqual(group.refunds.$sum.$cond[0], {
    $eq: ["$financialEvents.type", "REFUND"],
  });
  assert.ok(
    group.topUps.$sum.$cond[0].$and.some(
      (condition) =>
        condition.$eq?.[0] === "$purpose" &&
        condition.$eq[1] === PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
    ),
  );
  assert.ok(
    pipeline.some(
      (stage) =>
        stage.$match?.["financialEvents.occurredAt"] === filters.dateRange,
    ),
  );
  const currencyProjection = pipeline.find(
    (stage) => stage.$project?.currency,
  )?.$project;
  assert.deepEqual(currencyProjection.payments, { $round: ["$payments", 2] });
  assert.deepEqual(currencyProjection.refunds, { $round: ["$refunds", 2] });
});

test("financial operation filters select only capture or refund events", () => {
  const paymentPipeline = buildCustomerDashboardFinancialSummaryPipeline(
    ownerId,
    { ...filters, operationType: "payment" },
  );
  const refundPipeline = buildCustomerDashboardFinancialSummaryPipeline(
    ownerId,
    { ...filters, operationType: "refund" },
  );
  assert.ok(
    paymentPipeline.some(
      (stage) => stage.$match?.["financialEvents.type"] === "CAPTURE",
    ),
  );
  assert.ok(
    refundPipeline.some(
      (stage) => stage.$match?.["financialEvents.type"] === "REFUND",
    ),
  );
});

test("credit balance pipeline is separate from captured-payment totals", () => {
  const pipeline = buildCustomerDashboardCreditDebtPipeline(ownerId);
  assert.equal(pipeline[0].$match.user, ownerId);
  assert.equal(hasOwnedBookingScope(pipeline), true);
  const match = pipeline.find(
    (stage) => stage.$match?.methodCode === "CREDIT",
  ).$match;
  assert.equal(
    match.status,
    PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
  );
  assert.equal(match["credit.approvalStatus"], "APPROVED");
  assert.equal(pipeline.find((stage) => stage.$group).$group._id, "$currency");
});

test("recent operation query is bounded, owner-scoped and respects operation filters", () => {
  const pipeline = buildCustomerDashboardRecentTransactionsPipeline(ownerId, {
    ...filters,
    operationType: "payment",
  });
  assert.equal(pipeline[0].$match.user, ownerId);
  assert.equal(
    pipeline.some(
      (stage) =>
        stage.$match?.purpose === PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
    ),
    true,
  );
  assert.equal(
    pipeline.some((stage) => stage.$limit === 8),
    true,
  );
  assert.equal(
    pipeline.some((stage) => stage.$project?.financialEvents),
    false,
  );
  assert.equal(
    pipeline.some((stage) => stage.$project?.draftBooking),
    true,
  );
  const projection = pipeline.find((stage) => stage.$project)?.$project;
  assert.equal(projection.capturedAmount, 1);
  assert.equal(projection.refundedAmount, 1);
  const roundedEvents = pipeline.find((stage) => stage.$addFields)?.$addFields;
  assert.deepEqual(roundedEvents.capturedAmount.$round[1], 2);
  assert.deepEqual(roundedEvents.refundedAmount.$round[1], 2);
  assert.equal(
    pipeline.some((stage) =>
      stage.$match?.$or?.some(
        (clause) => clause["financialEvents.occurredAt"] === filters.dateRange,
      ),
    ),
    true,
  );
});

test("date filters clamp to a bounded range and discard unsupported statuses and operation types", () => {
  const bounded = resolveCustomerDashboardFilters(
    {
      fromDate: "2020-01-01",
      toDate: "2026-11-18",
      status: "{ $ne: null }",
      operationType: "admin_analytics",
    },
    new Date("2026-11-18T12:00:00.000Z"),
  );
  assert.equal(bounded.fromDate, "2025-11-18");
  assert.equal(bounded.status, "");
  assert.equal(bounded.operationType, "");
  const reversed = resolveCustomerDashboardFilters(
    {
      fromDate: "2026-11-25",
      toDate: "2026-11-18",
    },
    new Date("2026-11-18T12:00:00.000Z"),
  );
  assert.ok(reversed.dateRange.$gte < reversed.dateRange.$lte);
});

test("personal dashboard route is authenticated and precedes the dynamic booking route", () => {
  const route = BookingRoute.stack.find(
    (layer) => layer.route?.path === "/bookings/my-dashboard",
  );
  assert.ok(route);
  assert.equal(route.route.stack[0].handle, protect);
});

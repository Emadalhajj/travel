import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import User from "../../models/user-model.js";
import { BOOKING_STATUS_LIST } from "../../constants/booking/booking-status.js";
import { DRAFT_BOOKING_STATUS_LIST } from "../../constants/draft-bookings/draft-booking-status.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";

const MAX_PERIOD_DAYS = 366;
const RECENT_LIMIT = 8;
const OPERATION_TYPES = new Set([
  "payment",
  "collection",
  "refund",
  "top_up",
  "credit",
]);
const PENDING_STATUSES = [
  PAYMENT_TRANSACTION_STATUSES.PENDING,
  PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
  PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
];

const asUtcDay = (value, fallback) => {
  const date = value
    ? new Date(`${String(value).slice(0, 10)}T00:00:00.000Z`)
    : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
};

export const resolveCustomerDashboardFilters = (
  { fromDate, toDate, status, serviceType, operationType } = {},
  now = new Date(),
) => {
  const today = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      23,
      59,
      59,
      999,
    ),
  );
  const defaultFrom = new Date(today);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 89);
  const end = asUtcDay(toDate, today);
  end.setUTCHours(23, 59, 59, 999);
  let start = asUtcDay(fromDate, defaultFrom);
  if (start > end) {
    start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 89);
  }
  const maxStart = new Date(end);
  maxStart.setUTCDate(maxStart.getUTCDate() - (MAX_PERIOD_DAYS - 1));
  if (start < maxStart) start = maxStart;

  const normalizedOperationType = String(operationType || "")
    .trim()
    .toLowerCase();
  return {
    fromDate: start.toISOString().slice(0, 10),
    toDate: end.toISOString().slice(0, 10),
    dateRange: { $gte: start, $lte: end },
    status:
      BOOKING_STATUS_LIST.includes(String(status || "").toLowerCase()) ||
      DRAFT_BOOKING_STATUS_LIST.includes(String(status || "").toLowerCase())
        ? String(status).toLowerCase()
        : "",
    serviceType: String(serviceType || "")
      .trim()
      .toUpperCase(),
    operationType: OPERATION_TYPES.has(normalizedOperationType)
      ? normalizedOperationType
      : "",
  };
};

const bookingMatch = (userId, filters) => ({
  user: userId,
  isDeleted: false,
  createdAt: filters.dateRange,
  ...(filters.status
    ? BOOKING_STATUS_LIST.includes(filters.status)
      ? { bookingStatus: filters.status }
      : { _id: null }
    : {}),
  ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
});

export const buildCustomerDashboardBookingPipeline = (userId, filters) => [
  { $match: bookingMatch(userId, filters) },
  {
    $facet: {
      total: [{ $count: "count" }],
      byStatus: [
        {
          $group: {
            _id: { $ifNull: ["$bookingStatus", "unknown"] },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ],
      byType: [
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  {
                    case: {
                      $ne: [
                        { $trim: { input: { $ifNull: ["$serviceType", ""] } } },
                        "",
                      ],
                    },
                    then: {
                      $toUpper: {
                        $trim: { input: { $ifNull: ["$serviceType", ""] } },
                      },
                    },
                  },
                  {
                    case: {
                      $ne: [
                        { $trim: { input: { $ifNull: ["$bookingType", ""] } } },
                        "",
                      ],
                    },
                    then: { $toLower: "$bookingType" },
                  },
                ],
                default: { $ifNull: ["$bookingContext", "OTHER"] },
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ],
      amountsByCurrency: [
        {
          $group: {
            _id: { $ifNull: ["$pricing.currency", "SAR"] },
            total: {
              $sum: {
                $ifNull: [
                  "$pricing.totalPrice",
                  { $ifNull: ["$pricing.total", 0] },
                ],
              },
            },
            paid: { $sum: { $ifNull: ["$paidAmount", 0] } },
            remaining: {
              $sum: {
                $ifNull: [
                  "$remainingAmount",
                  {
                    $max: [
                      0,
                      {
                        $subtract: [
                          {
                            $ifNull: [
                              "$pricing.totalPrice",
                              { $ifNull: ["$pricing.total", 0] },
                            ],
                          },
                          { $ifNull: ["$paidAmount", 0] },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            currency: "$_id",
            total: { $round: ["$total", 2] },
            paid: { $round: ["$paid", 2] },
            remaining: { $round: ["$remaining", 2] },
          },
        },
      ],
      recent: [
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 1,
            bookingNumber: 1,
            bookingStatus: 1,
            paymentStatus: 1,
            bookingContext: 1,
            serviceType: 1,
            program: { nameAr: "$program.nameAr", nameEn: "$program.nameEn" },
            pricing: {
              total: {
                $ifNull: [
                  "$pricing.totalPrice",
                  { $ifNull: ["$pricing.total", 0] },
                ],
              },
              currency: { $ifNull: ["$pricing.currency", "SAR"] },
            },
            createdAt: 1,
          },
        },
      ],
    },
  },
  {
    $project: {
      count: { $ifNull: [{ $arrayElemAt: ["$total.count", 0] }, 0] },
      byStatus: 1,
      byType: 1,
      amountsByCurrency: 1,
      recent: 1,
    },
  },
];

const draftMatch = (userId, filters) => ({
  user: userId,
  isDeleted: false,
  createdAt: filters.dateRange,
  ...(filters.status
    ? DRAFT_BOOKING_STATUS_LIST.includes(filters.status)
      ? { status: filters.status }
      : { _id: null }
    : {}),
  ...(filters.serviceType ? { serviceType: filters.serviceType } : {}),
});

export const buildCustomerDashboardDraftPipeline = (userId, filters) => [
  { $match: draftMatch(userId, filters) },
  {
    $facet: {
      total: [{ $count: "count" }],
      byStatus: [
        {
          $group: {
            _id: { $ifNull: ["$status", "unknown"] },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ],
      byType: [
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  {
                    case: {
                      $ne: [
                        { $trim: { input: { $ifNull: ["$serviceType", ""] } } },
                        "",
                      ],
                    },
                    then: {
                      $toUpper: {
                        $trim: { input: { $ifNull: ["$serviceType", ""] } },
                      },
                    },
                  },
                ],
                default: { $ifNull: ["$bookingContext", "OTHER"] },
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ],
      amountsByCurrency: [
        {
          $group: {
            _id: { $ifNull: ["$pricing.currency", "SAR"] },
            total: { $sum: { $ifNull: ["$pricing.total", 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            currency: "$_id",
            total: { $round: ["$total", 2] },
            count: 1,
          },
        },
      ],
      recent: [
        { $sort: { createdAt: -1, _id: -1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 1,
            status: 1,
            bookingContext: 1,
            serviceType: 1,
            program: { nameAr: "$program.nameAr", nameEn: "$program.nameEn" },
            pricing: {
              total: { $ifNull: ["$pricing.total", 0] },
              currency: { $ifNull: ["$pricing.currency", "SAR"] },
            },
            createdAt: 1,
          },
        },
      ],
    },
  },
  {
    $project: {
      count: { $ifNull: [{ $arrayElemAt: ["$total.count", 0] }, 0] },
      byStatus: 1,
      byType: 1,
      amountsByCurrency: 1,
      recent: 1,
    },
  },
];

const transactionScopeStages = (
  userId,
  dateRange,
  includeDate = true,
  preLookupMatch = null,
) => [
  {
    $match: {
      user: userId,
      isDeleted: false,
      ...(includeDate ? { createdAt: dateRange } : {}),
    },
  },
  ...(preLookupMatch ? [{ $match: preLookupMatch }] : []),
  {
    $lookup: {
      from: Booking.collection.name,
      localField: "booking",
      foreignField: "_id",
      as: "ownedBooking",
    },
  },
  {
    $match: {
      $or: [
        { "ownedBooking.user": userId },
        {
          purpose: {
            $in: [
              PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
              PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
            ],
          },
        },
      ],
    },
  },
];

const operationTypeMatch = (operationType) => {
  if (operationType === "payment")
    return {
      purpose: PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
      methodCode: { $ne: "CREDIT" },
      creditCollectionOf: null,
    };
  if (operationType === "collection")
    return { creditCollectionOf: { $ne: null } };
  if (operationType === "refund") return { "financialEvents.type": "REFUND" };
  if (operationType === "top_up")
    return { purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP };
  if (operationType === "credit") return { methodCode: "CREDIT" };
  return null;
};

export const buildCustomerDashboardFinancialSummaryPipeline = (
  userId,
  filters,
) => [
  ...transactionScopeStages(userId, null, false, {
    "financialEvents.occurredAt": filters.dateRange,
  }),
  ...(filters.operationType
    ? [{ $match: operationTypeMatch(filters.operationType) }]
    : []),
  { $unwind: "$financialEvents" },
  { $match: { "financialEvents.occurredAt": filters.dateRange } },
  ...(filters.operationType === "refund"
    ? [{ $match: { "financialEvents.type": "REFUND" } }]
    : ["payment", "collection", "top_up"].includes(filters.operationType)
      ? [{ $match: { "financialEvents.type": "CAPTURE" } }]
      : []),
  {
    $group: {
      _id: { $ifNull: ["$financialEvents.currency", "$currency"] },
      payments: {
        $sum: {
          $cond: [
            {
              $and: [
                { $eq: ["$financialEvents.type", "CAPTURE"] },
                {
                  $eq: [
                    "$purpose",
                    PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
                  ],
                },
                { $eq: [{ $ifNull: ["$creditCollectionOf", null] }, null] },
                { $ne: ["$methodCode", "CREDIT"] },
              ],
            },
            "$financialEvents.amount",
            0,
          ],
        },
      },
      collections: {
        $sum: {
          $cond: [
            {
              $and: [
                { $eq: ["$financialEvents.type", "CAPTURE"] },
                { $ne: [{ $ifNull: ["$creditCollectionOf", null] }, null] },
              ],
            },
            "$financialEvents.amount",
            0,
          ],
        },
      },
      refunds: {
        $sum: {
          $cond: [
            { $eq: ["$financialEvents.type", "REFUND"] },
            "$financialEvents.amount",
            0,
          ],
        },
      },
      topUps: {
        $sum: {
          $cond: [
            {
              $and: [
                { $eq: ["$financialEvents.type", "CAPTURE"] },
                {
                  $eq: [
                    "$purpose",
                    PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
                  ],
                },
              ],
            },
            "$financialEvents.amount",
            0,
          ],
        },
      },
    },
  },
  { $sort: { _id: 1 } },
  {
    $project: {
      _id: 0,
      currency: "$_id",
      payments: { $round: ["$payments", 2] },
      collections: { $round: ["$collections", 2] },
      refunds: { $round: ["$refunds", 2] },
      topUps: { $round: ["$topUps", 2] },
    },
  },
];

export const buildCustomerDashboardCreditDebtPipeline = (userId) => [
  ...transactionScopeStages(userId, null, false, {
    methodCode: "CREDIT",
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    "credit.approvalStatus": "APPROVED",
    "credit.reservation.amount": { $gt: 0 },
  }),
  {
    $group: {
      _id: "$currency",
      amount: { $sum: "$credit.reservation.amount" },
      count: { $sum: 1 },
    },
  },
  { $sort: { _id: 1 } },
  {
    $project: {
      _id: 0,
      currency: "$_id",
      amount: { $round: ["$amount", 2] },
      count: 1,
    },
  },
];

export const buildCustomerDashboardRecentTransactionsPipeline = (
  userId,
  filters,
) => [
  ...transactionScopeStages(userId, null, false, {
    $or: [
      { createdAt: filters.dateRange },
      { updatedAt: filters.dateRange },
      { "financialEvents.occurredAt": filters.dateRange },
    ],
  }),
  ...(filters.operationType
    ? [{ $match: operationTypeMatch(filters.operationType) }]
    : []),
  { $sort: { updatedAt: -1, _id: -1 } },
  { $limit: RECENT_LIMIT },
  {
    $addFields: {
      capturedAmount: {
        $round: [
          {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ["$financialEvents", []] },
                    as: "event",
                    cond: { $eq: ["$$event.type", "CAPTURE"] },
                  },
                },
                as: "event",
                in: "$$event.amount",
              },
            },
          },
          2,
        ],
      },
      refundedAmount: {
        $round: [
          {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: { $ifNull: ["$financialEvents", []] },
                    as: "event",
                    cond: { $eq: ["$$event.type", "REFUND"] },
                  },
                },
                as: "event",
                in: "$$event.amount",
              },
            },
          },
          2,
        ],
      },
    },
  },
  {
    $project: {
      _id: 1,
      purpose: 1,
      booking: 1,
      draftBooking: 1,
      creditCollectionOf: 1,
      amount: 1,
      capturedAmount: 1,
      refundedAmount: 1,
      currency: 1,
      status: 1,
      methodCode: 1,
      paymentReference: 1,
      transferReference: 1,
      createdAt: 1,
      updatedAt: 1,
    },
  },
];

export const buildCustomerDashboardScope = (req) => req.user?._id;

const classifyTransaction = (transaction) => {
  if (transaction.creditCollectionOf) return "collection";
  if (transaction.purpose === PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP)
    return "top_up";
  if (transaction.purpose === PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL)
    return "advance";
  if (transaction.methodCode === "CREDIT") return "credit";
  if (
    Number(transaction.refundedAmount) > 0 ||
    [
      PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
      PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
    ].includes(transaction.status)
  )
    return "refund";
  return "payment";
};

export const getCustomerDashboardService = async ({
  userId,
  query = {},
  now = new Date(),
}) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error("Customer dashboard requires an authenticated user id");
  }
  const ownerId = new mongoose.Types.ObjectId(userId);
  const filters = resolveCustomerDashboardFilters(query, now);
  const bookingPipeline = buildCustomerDashboardBookingPipeline(
    ownerId,
    filters,
  );
  const [bookingResult = {}] = await Booking.aggregate(bookingPipeline);
  const [draftResult = {}] = await DraftBooking.aggregate(
    buildCustomerDashboardDraftPipeline(ownerId, filters),
  );

  const [financeRows, creditRows, transactions, ledger, advanceBalances, user] =
    await Promise.all([
      PaymentTransaction.aggregate(
        buildCustomerDashboardFinancialSummaryPipeline(ownerId, filters),
      ),
      PaymentTransaction.aggregate(
        buildCustomerDashboardCreditDebtPipeline(ownerId),
      ),
      PaymentTransaction.aggregate(
        buildCustomerDashboardRecentTransactionsPipeline(ownerId, filters),
      ),
      AdvanceBalanceLedger.find({
        user: ownerId,
        createdAt: filters.dateRange,
        $or: [
          { paymentTransaction: null },
          { paymentTransaction: { $exists: false } },
        ],
      })
        .select(
          "account amount direction entryType operationKey sourceType sourceId paymentTransaction currency createdAt",
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(RECENT_LIMIT)
        .lean(),
      AdvanceBalanceAccount.find({ user: ownerId })
        .select("currency availableAmount reservedAmount")
        .sort({ currency: 1 })
        .lean(),
      User.findById(ownerId)
        .select(
          "commercialProfile.accountType creditAccount.enabled creditAccount.limitMode creditAccount.creditLimit creditAccount.currency creditAccount.usedAmount",
        )
        .lean(),
    ]);

  const transactionIds = new Set(
    transactions.map((transaction) => String(transaction._id)),
  );
  const recentOperations = [
    ...transactions.map((transaction) => ({
      id: String(transaction._id),
      transactionId: String(transaction._id),
      bookingId: transaction.booking ? String(transaction.booking) : "",
      draftBookingId: transaction.draftBooking
        ? String(transaction.draftBooking)
        : "",
      type: classifyTransaction(transaction),
      status: transaction.status,
      amount:
        Number(transaction.refundedAmount) > 0
          ? Number(transaction.refundedAmount)
          : Number(transaction.capturedAmount) ||
            Number(transaction.amount) ||
            0,
      currency: transaction.currency || "SAR",
      paymentMethodCode: transaction.methodCode || "",
      paymentReference:
        transaction.transferReference || transaction.paymentReference || "",
      createdAt: transaction.createdAt,
      updatedAt: transaction.updatedAt,
    })),
    ...ledger
      .filter(
        (entry) =>
          !entry.paymentTransaction ||
          !transactionIds.has(String(entry.paymentTransaction)),
      )
      .map((entry) => ({
        id: `ledger:${entry._id}`,
        transactionId: entry.paymentTransaction
          ? String(entry.paymentTransaction)
          : "",
        bookingId: "",
        draftBookingId: "",
        type: "advance",
        status: "posted",
        amount: Number(entry.amount) || 0,
        currency: entry.currency || "SAR",
        paymentMethodCode: entry.entryType || entry.sourceType || "",
        paymentReference: entry.sourceId || "",
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
      })),
  ]
    .sort(
      (left, right) =>
        new Date(right.updatedAt || right.createdAt) -
        new Date(left.updatedAt || left.createdAt),
    )
    .slice(0, RECENT_LIMIT);

  const creditAccount = user?.creditAccount?.enabled
    ? {
        enabled: true,
        limitMode: user.creditAccount.limitMode,
        creditLimit: Number(user.creditAccount.creditLimit) || 0,
        usedAmount: Number(user.creditAccount.usedAmount) || 0,
        currency: user.creditAccount.currency || "SAR",
      }
    : null;

  return {
    filters: {
      fromDate: filters.fromDate,
      toDate: filters.toDate,
      status: filters.status,
      serviceType: filters.serviceType,
      operationType: filters.operationType,
    },
    accountType: user?.commercialProfile?.accountType || "CUSTOMER",
    bookings: {
      count: bookingResult.count || 0,
      byStatus: bookingResult.byStatus || [],
      byType: bookingResult.byType || [],
      amountsByCurrency: bookingResult.amountsByCurrency || [],
      recent: bookingResult.recent || [],
    },
    drafts: {
      count: draftResult.count || 0,
      byStatus: draftResult.byStatus || [],
      byType: draftResult.byType || [],
      amountsByCurrency: draftResult.amountsByCurrency || [],
      recent: draftResult.recent || [],
    },
    finance: { byCurrency: financeRows || [], recentOperations },
    credit: { account: creditAccount, debtsByCurrency: creditRows || [] },
    advanceBalances: advanceBalances.map((account) => ({
      currency: account.currency,
      availableAmount: Number(account.availableAmount) || 0,
      reservedAmount: Number(account.reservedAmount) || 0,
    })),
  };
};

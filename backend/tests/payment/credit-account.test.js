import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";

import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import AuditLog from "../../models/audit/audit-log-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import User from "../../models/user-model.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import {
  CREDIT_APPROVAL_STATUSES,
  CREDIT_APPROVAL_WINDOW_MS,
  CREDIT_RESERVATION_STATUSES,
} from "../../constants/payments/credit-constants.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { authorize } from "../../middleware/authMiddleware.js";
import { canCaptureManualPaymentTransaction } from "../../services/payment/payment-transaction-admin-service.js";
import {
  assertCreditEligibleService,
  buildCreditBalance,
  expireCreditRequestsService,
  getCreditBalanceService,
  reconcileCreditUsageService,
  releaseCreditForTransactionService,
  reserveCreditForTransactionService,
  reserveCreditService,
  updateCreditAccountService,
} from "../../services/payment/credit-account-service.js";
import {
  buildCreditRequest,
  isPendingCreditRequest,
} from "../../services/payment/credit-request-policy.js";
import { updateCreditAccountSchema } from "../../services/validators/payment/credit-account-validation.js";

const NOW = new Date("2026-11-02T10:00:00.000Z");
const code = (expected) => (error) => error?.message === expected;

let server;
let available = true;
let skipReason = "";
let sequence = 0;
const externalMongoUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();

before(async () => {
  try {
    if (externalMongoUrl) {
      await mongoose.connect(externalMongoUrl);
      const existingUsers = await User.find({
        email: /^credit-user-\d+@example\.test$/,
      }).select("_id").lean();
      const userIds = existingUsers.map((user) => user._id);
      await Promise.all([
        PaymentTransaction.deleteMany({ user: { $in: userIds } }),
        AuditLog.deleteMany({ user: { $in: userIds } }),
        User.deleteMany({ _id: { $in: userIds } }),
      ]);
    } else {
      server = await MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: "wiredTiger" },
        instanceOpts: [{ launchTimeout: 60000 }],
      });
      await mongoose.connect(server.getUri("credit_account"));
    }
  } catch (error) {
    available = false;
    skipReason = `MongoDB test server unavailable: ${error.message}`;
    await mongoose.disconnect().catch(() => {});
  }
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
  await server?.stop().catch(() => {});
});

const dbTest = (name, run) =>
  test(name, async (t) => {
    if (!available) return t.skip(skipReason);
    await run(t);
  });

const account = (overrides = {}) => ({
  enabled: true,
  creditLimit: 1000,
  currency: "SAR",
  usedAmount: 0,
  defaultTermsDays: 30,
  ...overrides,
});

const createUser = (creditAccount, overrides = {}) => {
  sequence += 1;
  return User.create({
    email: `credit-user-${sequence}@example.com`,
    username: `credit-user-${sequence}`,
    password: "secret-password",
    role: "user",
    ...(creditAccount ? { creditAccount } : {}),
    ...overrides,
  });
};

const createCreditTransaction = ({
  user,
  amount = 300,
  now = NOW,
  credit = {},
  status = PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
} = {}) =>
  PaymentTransaction.create({
    draftBooking: new mongoose.Types.ObjectId(),
    user: user._id,
    methodCode: "CREDIT",
    amount,
    currency: "SAR",
    status,
    credit: { ...buildCreditRequest({ termsDays: 30, now }), ...credit },
  });

const usedAmountOf = async (user) =>
  (await User.findById(user._id).select("creditAccount")).creditAccount
    .usedAmount;

const runAuthorization = async (user, roles = [USER_ROLES.SUPER_ADMIN]) => {
  let response = null;
  let nextCalled = false;
  await authorize(...roles)(
    {
      user,
      headers: {},
      method: "PATCH",
      originalUrl: "/api/users/id/credit-account",
    },
    {
      status(statusCode) {
        return {
          json(payload) {
            response = { statusCode, payload };
          },
        };
      },
    },
    () => {
      nextCalled = true;
    },
  );
  return { response, nextCalled };
};

/* ------------------------------ eligibility ------------------------------ */

dbTest(
  "eligibility rejects accounts that are missing, disabled, inactive, or in another currency",
  async () => {
    const noAccount = await createUser(null);
    const disabled = await createUser(account({ enabled: false }));
    const inactive = await createUser(account(), { isActive: false });
    const usd = await createUser(account({ currency: "USD" }));
    const check = (user, currency = "SAR") =>
      assertCreditEligibleService({ userId: user._id, amount: 100, currency });

    await assert.rejects(check(noAccount), code("CREDIT_NOT_ELIGIBLE"));
    await assert.rejects(check(disabled), code("CREDIT_NOT_ELIGIBLE"));
    await assert.rejects(check(inactive), code("CREDIT_NOT_ELIGIBLE"));
    await assert.rejects(check(usd), code("CREDIT_CURRENCY_MISMATCH"));
  },
);

dbTest(
  "eligibility is per customer and reports the available balance",
  async () => {
    const small = await createUser(account({ creditLimit: 200 }));
    const large = await createUser(
      account({ creditLimit: 5000, usedAmount: 1000 }),
    );

    await assert.rejects(
      assertCreditEligibleService({
        userId: small._id,
        amount: 300,
        currency: "SAR",
      }),
      code("CREDIT_LIMIT_EXCEEDED"),
    );
    const balance = await assertCreditEligibleService({
      userId: large._id,
      amount: 300,
      currency: "SAR",
    });
    assert.equal(balance.availableAmount, 4000);
    assert.equal(balance.defaultTermsDays, 30);
  },
);

dbTest(
  "balance never reports negative availability when the limit is lowered below usage",
  async () => {
    const user = await createUser(
      account({ creditLimit: 100, usedAmount: 250 }),
    );
    const balance = await getCreditBalanceService({ userId: user._id });
    assert.equal(balance.usedAmount, 250);
    assert.equal(balance.availableAmount, 0);
    assert.equal(buildCreditBalance(null).availableAmount, 0);
  },
);

/* ------------------------------ credit limit ------------------------------ */

dbTest(
  "reservation stops exactly at the limit and leaves usage unchanged when exceeded",
  async () => {
    const user = await createUser(account({ usedAmount: 800 }));
    const args = (amount) => ({ userId: user._id, amount, currency: "SAR" });

    await assert.rejects(
      reserveCreditService(args(300)),
      code("CREDIT_LIMIT_EXCEEDED"),
    );
    assert.equal(await usedAmountOf(user), 800);

    await reserveCreditService(args(200));
    assert.equal(await usedAmountOf(user), 1000);
    await assert.rejects(
      reserveCreditService(args(0.01)),
      code("CREDIT_LIMIT_EXCEEDED"),
    );
  },
);

dbTest(
  "concurrent approvals of different transactions can never exceed the credit limit",
  async () => {
    const user = await createUser(account({ creditLimit: 1000 }));
    const transactions = await Promise.all(
      Array.from({ length: 10 }, () =>
        createCreditTransaction({ user, amount: 300 }),
      ),
    );

    const outcomes = await Promise.allSettled(
      transactions.map((transaction) =>
        reserveCreditForTransactionService({
          transactionId: transaction._id,
          now: NOW,
        }),
      ),
    );

    const fulfilled = outcomes.filter(({ status }) => status === "fulfilled");
    const rejected = outcomes.filter(({ status }) => status === "rejected");
    assert.equal(fulfilled.length, 3);
    assert.equal(rejected.length, 7);
    assert.ok(
      rejected.every(
        ({ reason }) => reason.message === "CREDIT_LIMIT_EXCEEDED",
      ),
    );
    assert.equal(await usedAmountOf(user), 900);

    const reservations = await PaymentTransaction.find({ user: user._id });
    const reserved = reservations.filter(
      (item) =>
        item.credit.reservation.status === CREDIT_RESERVATION_STATUSES.RESERVED,
    );
    assert.equal(reserved.length, 3);
    assert.ok(
      reservations
        .filter((item) => !reserved.includes(item))
        .every(
          (item) =>
            item.credit.reservation.status === CREDIT_RESERVATION_STATUSES.NONE,
        ),
    );
    assert.deepEqual(await reconcileCreditUsageService({ userId: user._id }), {
      recordedUsedAmount: 900,
      reservedByTransactions: 900,
      drift: 0,
      inSync: true,
    });
  },
);

dbTest(
  "repeated concurrent approvals of the same transaction reserve its amount once",
  async () => {
    const user = await createUser(account());
    const transaction = await createCreditTransaction({ user, amount: 300 });

    const outcomes = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        reserveCreditForTransactionService({
          transactionId: transaction._id,
          now: NOW,
        }),
      ),
    );

    const freshReservations = outcomes.filter(
      ({ status, value }) => status === "fulfilled" && value.reserved,
    );
    assert.equal(freshReservations.length, 1);
    assert.equal(await usedAmountOf(user), 300);
    const stored = await PaymentTransaction.findById(transaction._id);
    assert.equal(
      stored.credit.reservation.status,
      CREDIT_RESERVATION_STATUSES.RESERVED,
    );
    assert.equal(stored.credit.reservation.amount, 300);

    const repeat = await reserveCreditForTransactionService({
      transactionId: transaction._id,
      now: NOW,
    });
    assert.equal(repeat.alreadyReserved, true);
    assert.equal(await usedAmountOf(user), 300);
  },
);

dbTest(
  "an interruption after the account update rolls back the reservation and usage together",
  async () => {
    const user = await createUser(account());
    const transaction = await createCreditTransaction({ user, amount: 300 });

    await assert.rejects(
      reserveCreditForTransactionService({
        transactionId: transaction._id,
        now: NOW,
        dependencies: {
          afterAccountReservation: async () => {
            throw new Error("simulated interruption");
          },
        },
      }),
      /simulated interruption/,
    );

    assert.equal(await usedAmountOf(user), 0);
    const stored = await PaymentTransaction.findById(transaction._id);
    assert.equal(
      stored.credit.reservation.status,
      CREDIT_RESERVATION_STATUSES.NONE,
    );
    assert.equal(stored.credit.reservation.amount, 0);
  },
);

dbTest(
  "reservation is refused after the approval deadline or outside a pending request",
  async () => {
    const user = await createUser(account());
    const expired = await createCreditTransaction({
      user,
      now: new Date(NOW.getTime() - CREDIT_APPROVAL_WINDOW_MS - 1000),
    });
    const settled = await createCreditTransaction({
      user,
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    });

    await assert.rejects(
      reserveCreditForTransactionService({
        transactionId: expired._id,
        now: NOW,
      }),
      code("CREDIT_REQUEST_EXPIRED"),
    );
    await assert.rejects(
      reserveCreditForTransactionService({
        transactionId: settled._id,
        now: NOW,
      }),
      code("CREDIT_REQUEST_NOT_PENDING"),
    );
    assert.equal(await usedAmountOf(user), 0);
  },
);

dbTest(
  "legacy CREDIT transactions without credit data require resubmission",
  async () => {
    const user = await createUser(account());
    const legacy = await PaymentTransaction.create({
      draftBooking: new mongoose.Types.ObjectId(),
      user: user._id,
      methodCode: "CREDIT",
      amount: 300,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    });

    await assert.rejects(
      reserveCreditForTransactionService({
        transactionId: legacy._id,
        now: NOW,
      }),
      code("CREDIT_REQUEST_LEGACY_REQUIRES_RESUBMISSION"),
    );
    assert.equal(await usedAmountOf(user), 0);
  },
);

dbTest(
  "releasing a reservation is idempotent and never drives usage negative",
  async () => {
    const user = await createUser(account());
    const transaction = await createCreditTransaction({ user, amount: 250 });
    await reserveCreditForTransactionService({
      transactionId: transaction._id,
      now: NOW,
    });

    const first = await releaseCreditForTransactionService({
      transactionId: transaction._id,
      now: NOW,
    });
    const second = await releaseCreditForTransactionService({
      transactionId: transaction._id,
      now: NOW,
    });

    assert.equal(first.released, true);
    assert.equal(second.released, false);
    assert.equal(await usedAmountOf(user), 0);
    const stored = await PaymentTransaction.findById(transaction._id);
    assert.equal(
      stored.credit.reservation.status,
      CREDIT_RESERVATION_STATUSES.RELEASED,
    );
  },
);

/* ------------------------------ approval deadline ------------------------------ */

test("a credit request gets a 24 hour deadline that is separate from the payment expiry", () => {
  const request = buildCreditRequest({ termsDays: 30, now: NOW });

  assert.equal(request.approvalStatus, CREDIT_APPROVAL_STATUSES.PENDING);
  assert.equal(
    request.approvalExpiresAt.getTime() - NOW.getTime(),
    24 * 60 * 60 * 1000,
  );
  assert.equal(request.dueDate, undefined);
  assert.equal(request.termsDays, 30);
  assert.equal(
    isPendingCreditRequest({
      methodCode: "CREDIT",
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
      credit: request,
    }),
    true,
  );
  assert.equal(
    isPendingCreditRequest({
      methodCode: "CASH",
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
      credit: request,
    }),
    false,
  );
});

test("credit approval never reuses the financial capture states or manual cash capture", () => {
  assert.equal(
    canCaptureManualPaymentTransaction({
      methodCode: "CREDIT",
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    }),
    false,
  );
  assert.deepEqual(Object.values(CREDIT_APPROVAL_STATUSES).sort(), [
    "APPROVED",
    "EXPIRED",
    "PENDING",
    "REJECTED",
  ]);
});

test("the credit request is created after the eligibility check and without a transaction expiry", async () => {
  const source = await readFile(
    new URL(
      "../../services/payment/initialize-public-payment-service.js",
      import.meta.url,
    ),
    "utf8",
  );
  const manual = source.indexOf("const initializeManualPayment");
  const eligibility = source.indexOf("assertCreditEligibleService({", manual);
  const creation = source.indexOf("createPaymentTransactionService({", manual);
  const creditBlock = source.slice(eligibility, creation);

  assert.ok(eligibility > manual && creation > eligibility);
  assert.equal(creditBlock.includes("expiresAt"), false);
});

dbTest(
  "expiry ends only overdue requests that have no reservation in progress",
  async () => {
    await PaymentTransaction.deleteMany({});
    const user = await createUser(account());
    const overdueAt = new Date(
      NOW.getTime() - CREDIT_APPROVAL_WINDOW_MS - 1000,
    );
    const overdue = await createCreditTransaction({ user, now: overdueAt });
    const fresh = await createCreditTransaction({ user, now: NOW });
    const reservingNow = await createCreditTransaction({
      user,
      now: overdueAt,
      credit: {
        reservation: {
          status: CREDIT_RESERVATION_STATUSES.RESERVING,
          amount: 0,
        },
      },
    });
    const released = [];
    const couponReleases = [];
    const dependencies = {
      findHoldByPayment: async ({ paymentTransaction }) => ({
        _id: `hold-${paymentTransaction}`,
        isActive: true,
      }),
      releaseHold: async ({ holdId, reason }) =>
        released.push({ holdId, reason }),
      releaseCouponClaim: async ({ paymentTransactionId }) =>
        couponReleases.push(String(paymentTransactionId)),
    };

    const result = await expireCreditRequestsService({
      now: NOW,
      dependencies,
    });

    assert.equal(result.expired, 1);
    assert.equal(result.skipped, 1);
    const stored = await PaymentTransaction.findById(overdue._id).select(
      "+events",
    );
    assert.equal(stored.status, PAYMENT_TRANSACTION_STATUSES.EXPIRED);
    assert.equal(
      stored.credit.approvalStatus,
      CREDIT_APPROVAL_STATUSES.EXPIRED,
    );
    assert.equal(stored.events.at(-1).eventCode, "CREDIT_REQUEST_EXPIRED");
    assert.deepEqual(released, [
      { holdId: `hold-${overdue._id}`, reason: "credit_request_expired" },
    ]);
    assert.deepEqual(couponReleases, [String(overdue._id)]);
    assert.equal(
      (await PaymentTransaction.findById(fresh._id)).status,
      PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    );
    assert.equal(
      (await PaymentTransaction.findById(reservingNow._id)).credit
        .approvalStatus,
      CREDIT_APPROVAL_STATUSES.PENDING,
    );

    const rerun = await expireCreditRequestsService({ now: NOW, dependencies });
    assert.equal(rerun.expired, 0);
  },
);

dbTest(
  "an interrupted expiry is completed on the next run without releasing twice",
  async () => {
    await PaymentTransaction.deleteMany({});
    const user = await createUser(account());
    const overdue = await createCreditTransaction({
      user,
      now: new Date(NOW.getTime() - CREDIT_APPROVAL_WINDOW_MS - 1000),
    });
    const dependencies = {
      findHoldByPayment: async () => null,
      releaseCouponClaim: async () => null,
    };

    const interrupted = await expireCreditRequestsService({
      now: NOW,
      dependencies: {
        ...dependencies,
        updateTransactionStatus: async () => {
          throw new Error("status update interrupted");
        },
      },
    });
    assert.equal(interrupted.failed, 1);
    const midway = await PaymentTransaction.findById(overdue._id);
    assert.equal(midway.status, PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL);
    assert.equal(
      midway.credit.approvalStatus,
      CREDIT_APPROVAL_STATUSES.EXPIRED,
    );

    const completed = await expireCreditRequestsService({
      now: NOW,
      dependencies,
    });
    assert.equal(completed.expired, 1);
    assert.equal(
      (await PaymentTransaction.findById(overdue._id)).status,
      PAYMENT_TRANSACTION_STATUSES.EXPIRED,
    );
  },
);

/* ------------------------------ account administration ------------------------------ */

dbTest(
  "credit-account updates require authentication and the superAdmin role",
  async () => {
    const unauthenticated = await runAuthorization(undefined);
    assert.equal(unauthenticated.response.statusCode, 401);
    assert.equal(unauthenticated.nextCalled, false);

    const administrator = await runAuthorization({
      _id: new mongoose.Types.ObjectId(),
      role: USER_ROLES.ADMIN,
    });
    assert.equal(administrator.response.statusCode, 403);
    assert.equal(administrator.nextCalled, false);

    const superAdministrator = await runAuthorization({
      _id: new mongoose.Types.ObjectId(),
      role: USER_ROLES.SUPER_ADMIN,
    });
    assert.equal(superAdministrator.response, null);
    assert.equal(superAdministrator.nextCalled, true);
  },
);

dbTest(
  "a super administrator creates a complete account, audits it, and cannot set usage",
  async () => {
    const target = await createUser(null);
    const actor = { _id: new mongoose.Types.ObjectId(), role: "superAdmin" };

    const balance = await updateCreditAccountService({
      targetUserId: target._id,
      data: { enabled: true, creditLimit: 2500.456, usedAmount: 999 },
      actor,
    });

    assert.equal(balance.enabled, true);
    assert.equal(balance.creditLimit, 2500.46);
    assert.equal(balance.usedAmount, 0);
    assert.equal(balance.currency, "SAR");
    assert.equal(balance.defaultTermsDays, 30);
    const log = await AuditLog.findOne({
      action: AUDIT_ACTIONS.CREDIT_ACCOUNT_UPDATED,
      entityId: target._id,
    });
    assert.equal(log.before.enabled, false);
    assert.equal(log.after.creditLimit, 2500.46);
  },
);

dbTest(
  "a super administrator cannot change the currency while credit is in use",
  async () => {
    const target = await createUser(account({ usedAmount: 100 }));
    const superAdmin = {
      _id: new mongoose.Types.ObjectId(),
      role: "superAdmin",
    };

    await assert.rejects(
      updateCreditAccountService({
        targetUserId: target._id,
        data: { currency: "USD" },
        actor: superAdmin,
      }),
      code("CREDIT_CURRENCY_CHANGE_BLOCKED"),
    );
    assert.equal(await usedAmountOf(target), 100);
  },
);

dbTest(
  "an administrator cannot change a credit account even when it manages the target user",
  async () => {
    const target = await createUser(account());
    const admin = { _id: new mongoose.Types.ObjectId(), role: "admin" };

    await assert.rejects(
      updateCreditAccountService({
        targetUserId: target._id,
        data: { creditLimit: 1 },
        actor: admin,
      }),
      code("CREDIT_ACCOUNT_UPDATE_FORBIDDEN"),
    );
  },
);

test("credit account validation rejects unsafe values and strips usage", () => {
  const validate = (value) =>
    updateCreditAccountSchema.validate(value, {
      abortEarly: false,
      stripUnknown: true,
    });

  assert.equal(validate({}).error?.details[0].type, "object.min");
  assert.ok(validate({ creditLimit: -1 }).error);
  assert.ok(validate({ defaultTermsDays: 0 }).error);
  assert.ok(validate({ defaultTermsDays: 12.5 }).error);
  assert.ok(validate({ currency: "XXX" }).error);
  assert.deepEqual(validate({ creditLimit: 500, usedAmount: 5 }).value, {
    creditLimit: 500,
  });
});

test("general user updates cannot accept a credit account payload", async () => {
  const { updateUserSchema } =
    await import("../../services/validators/userValidator.js");
  const result = updateUserSchema.validate(
    {
      firstName: "Safe",
      creditAccount: { enabled: true, creditLimit: 999999 },
    },
    { abortEarly: false, stripUnknown: true },
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(result.value, { firstName: "Safe" });
});

test("the credit-account endpoint keeps protect before superAdmin authorization", async () => {
  const source = await readFile(
    new URL("../../routes/users-routes.js", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /"\/:id\/credit-account",\s*protect,\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/s,
  );
});

dbTest("credit approval and rejection endpoints require authenticated admin roles", async () => {
  const source = await readFile(
    new URL("../../routes/payment/paymentTransaction-route.js", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /"\/payment-transactions\/:id\/credit\/approve",\s*protect,\s*authorize\("admin", "superAdmin"\),\s*approveCredit/s,
  );
  assert.match(
    source,
    /"\/payment-transactions\/:id\/credit\/reject",\s*protect,\s*authorize\("admin", "superAdmin"\),\s*rejectCredit/s,
  );

  const unauthenticated = await runAuthorization(undefined, ["admin", "superAdmin"]);
  assert.equal(unauthenticated.response.statusCode, 401);
  const customer = await runAuthorization({ role: USER_ROLES.USER }, ["admin", "superAdmin"]);
  assert.equal(customer.response.statusCode, 403);
  const administrator = await runAuthorization({ role: USER_ROLES.ADMIN }, ["admin", "superAdmin"]);
  assert.equal(administrator.nextCalled, true);
});

test("model validation protects the credit account and the credit request", () => {
  assert.ok(
    new User({
      email: "a@example.com",
      password: "secret-password",
      creditAccount: { creditLimit: -5 },
    }).validateSync()?.errors["creditAccount.creditLimit"],
  );
  assert.ok(
    new User({
      email: "a@example.com",
      password: "secret-password",
      creditAccount: { defaultTermsDays: 1.5 },
    }).validateSync()?.errors["creditAccount.defaultTermsDays"],
  );

  const transaction = new PaymentTransaction({
    draftBooking: new mongoose.Types.ObjectId(),
    methodCode: "CREDIT",
    amount: 10,
    credit: { ...buildCreditRequest({ termsDays: 0, now: NOW }) },
  });
  assert.ok(transaction.validateSync()?.errors["credit.termsDays"]);
  assert.equal(
    new PaymentTransaction({
      draftBooking: new mongoose.Types.ObjectId(),
      methodCode: "CASH",
      amount: 10,
    }).credit,
    undefined,
  );
});

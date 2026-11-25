import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import mongoose from "mongoose";

import AuditLog from "../../models/audit/audit-log-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import User from "../../models/user-model.js";
import { PAYMENT_SECTION_CODES } from "../../constants/payments/payment-section-codes.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { buildCreditRequest } from "../../services/payment/credit-request-policy.js";
import {
  approveCreditService,
  assertCreditEligibleService,
  getCreditEligibilityService,
  getCreditEligibilityForDisplayService,
  getCreditDebtLifecycleState,
  listCreditDebtMonitoringService,
  reserveCreditService,
  updateCreditAccountService,
  updateCommercialProfileService,
  updateCreditSectionGrantService,
} from "../../services/payment/credit-account-service.js";
import { updateUserSchema } from "../../services/validators/userValidator.js";

const mongoUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
const databaseName = "travel_pay_eligibility_01_b";
let connected = false;
let sequence = 0;

const dbTest = (name, run) => test(name, { timeout: 60_000 }, async (t) => {
  if (!mongoUrl) return t.skip("CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set");
  await run(t);
});

const reset = async () => {
  await Promise.all([
    AuditLog.deleteMany({}),
    PaymentConfiguration.deleteMany({}),
    PaymentTransaction.deleteMany({}),
    User.deleteMany({}),
  ]);
};

const createUser = async (overrides = {}) => {
  sequence += 1;
  return User.create({
    email: `pay-eligibility-${sequence}@example.test`,
    username: `pay-eligibility-${sequence}`,
    password: "secret-password",
    role: USER_ROLES.USER,
    ...overrides,
  });
};

const createCreditPolicy = async ({
  sectionCode = PAYMENT_SECTION_CODES.VISA_BOOKING,
  customer = {},
  agent = {},
  isActive = true,
} = {}) => PaymentConfiguration.create({
  sectionCode,
  paymentMethodCode: "CREDIT",
  configurationType: "MANUAL",
  isActive,
  supportedCurrencies: ["SAR"],
  creditPolicy: {
    customer: {
      enabled: false,
      defaultGrantEnabled: false,
      defaultCreditLimit: 0,
      defaultTermsDays: 30,
      currency: "SAR",
      ...customer,
    },
    agent: {
      enabled: false,
      defaultLimitMode: "LIMITED",
      defaultCreditLimit: 300,
      defaultTermsDays: 15,
      currency: "SAR",
      ...agent,
    },
  },
});

test("new users default to CUSTOMER and generic user updates reject commercial credit fields", () => {
  const user = new User({
    email: "commercial-default@example.test",
    username: "commercial-default",
    password: "secret-password",
  });
  assert.equal(user.commercialProfile.accountType, "CUSTOMER");
  assert.equal(user.commercialProfile.agentApprovalStatus, "NOT_APPLICABLE");
  assert.ok(updateUserSchema.validate({
    commercialProfile: { accountType: "AGENT" },
  }).error);
  assert.ok(updateUserSchema.validate({
    creditSectionGrants: [{ sectionCode: "VISA_BOOKING", mode: "DENY" }],
  }).error);
});

test("credit policy is confined to CREDIT configuration and starts disabled", async () => {
  const nonCredit = new PaymentConfiguration({
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    paymentMethodCode: "CASH",
    configurationType: "MANUAL",
    creditPolicy: { customer: { enabled: true } },
  });
  await assert.rejects(nonCredit.validate(), /سياسة الائتمان مسموحة لطريقة CREDIT فقط/);
  const credit = new PaymentConfiguration({
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    paymentMethodCode: "CREDIT",
    configurationType: "MANUAL",
  });
  assert.equal(credit.creditPolicy, undefined);
});

test("commercial grant routes require protect and superAdmin authorization", async () => {
  const source = await readFile(new URL("../../routes/users-routes.js", import.meta.url), "utf8");
  assert.match(source, /"\/:id\/commercial-profile",\s*\n\s*protect,\s*\n\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/);
  assert.match(source, /"\/:id\/credit-section-grants\/:sectionCode",\s*\n\s*protect,\s*\n\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/);
});

test("PAY-ELIGIBILITY-01-B uses an isolated real Replica Set", { timeout: 60_000 }, async (t) => {
  if (!mongoUrl) return t.skip("CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set");
  await mongoose.connect(mongoUrl, { dbName: databaseName });
  connected = true;
  await mongoose.connection.dropDatabase();
  await Promise.all([AuditLog.init(), PaymentConfiguration.init(), User.init()]);
});

dbTest("customer default credit is virtual until a reservation and cannot be bypassed", async () => {
  await reset();
  await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 300, defaultTermsDays: 15 },
  });
  const customer = await createUser();

  const display = await getCreditEligibilityForDisplayService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    currency: "SAR",
  });
  assert.equal(display.eligible, true);
  assert.equal((await User.findById(customer._id).lean()).creditAccount, undefined);

  await assertCreditEligibleService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 300,
    currency: "SAR",
  });
  await assert.rejects(
    assertCreditEligibleService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 301,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_LIMIT_EXCEEDED",
  );
  await reserveCreditService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 300,
    currency: "SAR",
  });
  const stored = await User.findById(customer._id).lean();
  assert.equal(stored.creditAccount.usedAmount, 300);
  assert.equal(stored.creditAccount.sectionUsage[0].usedAmount, 300);
});

dbTest("concurrent first use of a customer default grant creates one account and one section reservation", async () => {
  await reset();
  await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 300, defaultTermsDays: 15 },
  });
  const customer = await createUser();

  const attempts = await Promise.allSettled([
    reserveCreditService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 200,
      currency: "SAR",
    }),
    reserveCreditService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 200,
      currency: "SAR",
    }),
  ]);

  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  const stored = await User.findById(customer._id).lean();
  assert.equal(stored.creditAccount.usedAmount, 200);
  assert.deepEqual(stored.creditAccount.sectionUsage, [{
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    usedAmount: 200,
  }]);
});

dbTest("approved agents require explicit account authorization, then inherit the agent policy", async () => {
  await reset();
  await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 300, defaultTermsDays: 15 },
    agent: { enabled: true },
  });
  const legacyCustomer = await createUser();
  const agent = await createUser({
    commercialProfile: { accountType: "AGENT", agentApprovalStatus: "APPROVED" },
  });
  const superAdmin = await createUser({ role: USER_ROLES.SUPER_ADMIN });

  assert.equal((await assertCreditEligibleService({
    userId: legacyCustomer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 100,
    currency: "SAR",
  })).grantSource, "CUSTOMER_DEFAULT");
  await assert.rejects(
    assertCreditEligibleService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 100, currency: "SAR" }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE" && error?.field === "creditAccount.enabled",
  );
  await updateCreditAccountService({
    targetUserId: agent._id,
    data: { enabled: true, limitMode: "UNLIMITED" },
    actor: superAdmin,
  });
  const inheritedAgent = await assertCreditEligibleService({
    userId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 100,
    currency: "SAR",
  });
  assert.equal(inheritedAgent.grantSource, "AGENT_DEFAULT");
  assert.equal(inheritedAgent.termsDays, 15);
  await updateCreditSectionGrantService({
    targetUserId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    data: { mode: "CUSTOM", creditLimit: 500, termsDays: 45, currency: "SAR" },
    actor: superAdmin,
  });
  assert.equal((await assertCreditEligibleService({
    userId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 400,
    currency: "SAR",
  })).termsDays, 45);
  await updateCreditSectionGrantService({
    targetUserId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    data: { mode: "DENY" },
    actor: superAdmin,
  });
  await assert.rejects(
    assertCreditEligibleService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 1, currency: "SAR" }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE" && error?.field === "creditSectionGrants",
  );
  await updateCreditSectionGrantService({
    targetUserId: legacyCustomer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    data: { mode: "DENY" },
    actor: superAdmin,
  });
  await assert.rejects(
    assertCreditEligibleService({ userId: legacyCustomer._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 1, currency: "SAR" }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE",
  );
});

dbTest("commercial profiles and section grants persist separately from current eligibility", async () => {
  await reset();
  const configuration = await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 1200, defaultTermsDays: 14 },
    agent: { enabled: true },
  });
  const target = await createUser();
  const superAdmin = await createUser({ role: USER_ROLES.SUPER_ADMIN });

  const inherited = await getCreditEligibilityService({
    userId: target._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    currency: "SAR",
    includePolicyContext: true,
  });
  assert.equal(inherited.eligible, true);
  assert.equal(inherited.grantSource, "CUSTOMER_DEFAULT");
  assert.equal(inherited.policyContext.individualGrantMode, "INHERIT");

  await updateCommercialProfileService({
    targetUserId: target._id,
    data: { accountType: "AGENT", agentApprovalStatus: "PENDING" },
    actor: superAdmin,
  });
  await updateCreditAccountService({
    targetUserId: target._id,
    data: { enabled: true, limitMode: "UNLIMITED" },
    actor: superAdmin,
  });
  let reloaded = await User.findById(target._id).lean();
  assert.deepEqual(reloaded.commercialProfile, {
    accountType: "AGENT",
    agentApprovalStatus: "PENDING",
  });

  await updateCommercialProfileService({
    targetUserId: target._id,
    data: { accountType: "AGENT", agentApprovalStatus: "APPROVED" },
    actor: superAdmin,
  });
  await updateCreditSectionGrantService({
    targetUserId: target._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    data: {
      mode: "CUSTOM",
      limitMode: "LIMITED",
      creditLimit: 5000,
      termsDays: 1,
      currency: "SAR",
    },
    actor: superAdmin,
  });

  reloaded = await User.findById(target._id).lean();
  assert.deepEqual(reloaded.commercialProfile, {
    accountType: "AGENT",
    agentApprovalStatus: "APPROVED",
  });
  assert.deepEqual(reloaded.creditSectionGrants.map((grant) => ({
    sectionCode: grant.sectionCode,
    mode: grant.mode,
    limitMode: grant.limitMode,
    creditLimit: grant.creditLimit,
    termsDays: grant.termsDays,
    currency: grant.currency,
  })), [{
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    mode: "CUSTOM",
    limitMode: "LIMITED",
    creditLimit: 5000,
    termsDays: 1,
    currency: "SAR",
  }]);

  const custom = await getCreditEligibilityService({
    userId: target._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    currency: "SAR",
    includePolicyContext: true,
  });
  assert.equal(custom.eligible, true);
  assert.equal(custom.grantSource, "USER_CUSTOM");
  assert.equal(custom.sectionLimit, 5000);
  assert.equal(custom.termsDays, 1);

  configuration.creditPolicy.agent.enabled = false;
  await configuration.save();
  const blocked = await getCreditEligibilityService({
    userId: target._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    currency: "SAR",
    includePolicyContext: true,
  });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.ineligibilityCode, "CREDIT_NOT_ELIGIBLE");
  assert.equal(blocked.ineligibilityField, "creditPolicy");
  assert.equal(blocked.policyContext.individualGrantMode, "CUSTOM");

  reloaded = await User.findById(target._id).lean();
  assert.equal(reloaded.creditSectionGrants[0].creditLimit, 5000);
  assert.equal(reloaded.creditSectionGrants[0].termsDays, 1);

  await updateCommercialProfileService({
    targetUserId: target._id,
    data: { accountType: "AGENT", agentApprovalStatus: "SUSPENDED" },
    actor: superAdmin,
  });
  await updateCommercialProfileService({
    targetUserId: target._id,
    data: { accountType: "CUSTOMER" },
    actor: superAdmin,
  });
  reloaded = await User.findById(target._id).lean();
  assert.deepEqual(reloaded.commercialProfile, {
    accountType: "CUSTOMER",
    agentApprovalStatus: "NOT_APPLICABLE",
  });
});

dbTest("current class, grant, approval, limit, and term policies are applied without rewriting legacy balances", async () => {
  await reset();
  const configuration = await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 500, defaultTermsDays: 15 },
    agent: { enabled: true },
  });
  const customer = await createUser({
    creditAccount: {
      enabled: false,
      creditLimit: 0,
      usedAmount: 450,
      currency: "SAR",
      defaultTermsDays: 30,
    },
  });
  const agent = await createUser({
    commercialProfile: { accountType: "AGENT", agentApprovalStatus: "APPROVED" },
    creditAccount: {
      enabled: true,
      limitMode: "UNLIMITED",
      creditLimit: 0,
      currency: "SAR",
      defaultTermsDays: 30,
    },
    creditSectionGrants: [{
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      mode: "CUSTOM",
      creditLimit: 600,
      termsDays: 30,
      currency: "SAR",
    }],
  });

  await assert.rejects(
    assertCreditEligibleService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 51,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_LIMIT_EXCEEDED",
  );
  configuration.creditPolicy.customer.defaultTermsDays = 45;
  await configuration.save();
  assert.equal((await assertCreditEligibleService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 1,
    currency: "SAR",
  })).termsDays, 45);
  assert.equal((await assertCreditEligibleService({
    userId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 100,
    currency: "SAR",
  })).termsDays, 30);

  configuration.creditPolicy.agent.enabled = false;
  await configuration.save();
  await assert.rejects(
    assertCreditEligibleService({
      userId: agent._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 100,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE",
  );
  configuration.creditPolicy.agent.enabled = true;
  configuration.creditPolicy.customer.defaultCreditLimit = 400;
  await configuration.save();
  await assert.rejects(
    assertCreditEligibleService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 1,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_LIMIT_EXCEEDED",
  );
  assert.equal((await User.findById(customer._id).lean()).creditAccount.usedAmount, 450);

  agent.commercialProfile.agentApprovalStatus = "SUSPENDED";
  await agent.save();
  await assert.rejects(
    assertCreditEligibleService({
      userId: agent._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 100,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE",
  );
  customer.creditSectionGrants = [{
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    mode: "DENY",
  }];
  await customer.save();
  await assert.rejects(
    assertCreditEligibleService({
      userId: customer._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      amount: 1,
      currency: "SAR",
    }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE",
  );
});

dbTest("agent inherited policies respect the shared cap atomically and disabling authorization preserves commitments", async () => {
  await reset();
  await createCreditPolicy({
    agent: { enabled: true, defaultCreditLimit: 400, defaultTermsDays: 20 },
  });
  await createCreditPolicy({
    sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING,
    agent: { enabled: true, defaultCreditLimit: 400, defaultTermsDays: 20 },
  });
  const agent = await createUser({
    commercialProfile: { accountType: "AGENT", agentApprovalStatus: "APPROVED" },
    creditAccount: {
      enabled: true,
      limitMode: "LIMITED",
      creditLimit: 500,
      currency: "SAR",
      usedAmount: 0,
    },
  });
  const superAdmin = await createUser({ role: USER_ROLES.SUPER_ADMIN });

  const attempts = await Promise.allSettled([
    reserveCreditService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 300, currency: "SAR" }),
    reserveCreditService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING, amount: 300, currency: "SAR" }),
  ]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal((await User.findById(agent._id).lean()).creditAccount.usedAmount, 300);

  await updateCreditAccountService({
    targetUserId: agent._id,
    data: { enabled: false },
    actor: superAdmin,
  });
  await assert.rejects(
    assertCreditEligibleService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 1, currency: "SAR" }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE" && error?.field === "creditAccount.enabled",
  );
  assert.equal((await User.findById(agent._id).lean()).creditAccount.usedAmount, 300);
});

dbTest("section and optional global limits remain atomic under concurrent reservations", async () => {
  await reset();
  await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 400, defaultTermsDays: 15 },
  });
  await createCreditPolicy({
    sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING,
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 400, defaultTermsDays: 15 },
  });
  const customer = await createUser({
    creditAccount: { enabled: true, creditLimit: 500, currency: "SAR", usedAmount: 0 },
  });
  const attempts = await Promise.allSettled([
    reserveCreditService({ userId: customer._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 300, currency: "SAR" }),
    reserveCreditService({ userId: customer._id, sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING, amount: 300, currency: "SAR" }),
  ]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal((await User.findById(customer._id)).creditAccount.usedAmount, 300);
});

dbTest("explicit unlimited section grants remain uncapped while a limited global account is still enforced", async () => {
  await reset();
  await createCreditPolicy({
    customer: {
      enabled: true,
      defaultGrantEnabled: true,
      defaultLimitMode: "UNLIMITED",
      defaultCreditLimit: 0,
      defaultTermsDays: 15,
    },
    agent: { enabled: true },
  });
  const customer = await createUser();
  const unlimited = await assertCreditEligibleService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 500000,
    currency: "SAR",
  });
  assert.equal(unlimited.sectionLimitMode, "UNLIMITED");
  assert.equal(unlimited.availableAmount, null);
  await reserveCreditService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 500000,
    currency: "SAR",
  });

  const superAdmin = await createUser({ role: USER_ROLES.SUPER_ADMIN });
  const agent = await createUser({
    commercialProfile: { accountType: "AGENT", agentApprovalStatus: "APPROVED" },
    creditAccount: { enabled: true, limitMode: "LIMITED", creditLimit: 500, currency: "SAR", usedAmount: 0 },
  });
  await updateCreditSectionGrantService({
    targetUserId: agent._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    data: { mode: "CUSTOM", limitMode: "UNLIMITED", termsDays: 30, currency: "SAR" },
    actor: superAdmin,
  });
  const attempts = await Promise.allSettled([
    reserveCreditService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 300, currency: "SAR" }),
    reserveCreditService({ userId: agent._id, sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING, amount: 300, currency: "SAR" }),
  ]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal((await User.findById(agent._id)).creditAccount.usedAmount, 300);
});

test("overdue classification uses the historical due date and policy grace without mutating financial state", () => {
  const transaction = {
    credit: {
      dueDate: new Date("2026-11-01T00:00:00.000Z"),
      reservation: { amount: 125 },
    },
  };
  const overdue = getCreditDebtLifecycleState({
    transaction,
    policy: { graceDays: 2, reminderEnabled: true, reminderLeadDays: 5 },
    now: new Date("2026-11-04T00:00:00.000Z"),
  });
  assert.equal(overdue.status, "OVERDUE");
  const settled = getCreditDebtLifecycleState({
    transaction: { credit: { ...transaction.credit, reservation: { amount: 0 } } },
    now: new Date("2026-11-04T00:00:00.000Z"),
  });
  assert.equal(settled.status, "SETTLED");
});

dbTest("credit debt monitoring classifies the full result before status filtering and pagination", async () => {
  await reset();
  const now = new Date("2026-11-10T12:00:00.000Z");
  const configuration = await createCreditPolicy();
  configuration.creditPolicy.overdue = {
    graceDays: 2,
    reminderEnabled: true,
    reminderLeadDays: 3,
    reminderIntervalDays: 7,
  };
  await configuration.save();
  const user = await createUser();
  const createDebt = ({ reference, dueDate, remainingAmount, currency = "SAR" }) =>
    PaymentTransaction.create({
      booking: new mongoose.Types.ObjectId(),
      user: user._id,
      methodCode: "CREDIT",
      amount: 100,
      currency,
      paymentReference: reference,
      status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      credit: {
        ...buildCreditRequest({ termsDays: 30, now }),
        approvalStatus: "APPROVED",
        dueDate,
        reservation: { status: "RESERVED", amount: remainingAmount },
        approvedTermsSnapshot: {
          amount: 100,
          currency,
          sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
          termsDays: 30,
          grantSource: "CUSTOMER_DEFAULT",
          approvedAt: now,
        },
      },
    });

  await Promise.all([
    createDebt({ reference: "debt-overdue", dueDate: new Date("2026-11-07T12:00:00.000Z"), remainingAmount: 100 }),
    createDebt({ reference: "debt-grace", dueDate: new Date("2026-11-09T12:00:00.000Z"), remainingAmount: 90 }),
    createDebt({ reference: "debt-due-soon", dueDate: new Date("2026-11-11T12:00:00.000Z"), remainingAmount: 80 }),
    createDebt({ reference: "debt-current", dueDate: new Date("2026-11-20T12:00:00.000Z"), remainingAmount: 70, currency: "USD" }),
    createDebt({ reference: "debt-settled", dueDate: new Date("2026-11-21T12:00:00.000Z"), remainingAmount: 0 }),
  ]);

  const grace = await listCreditDebtMonitoringService({
    page: 1, limit: 1, debtStatus: "GRACE", now,
  });
  assert.equal(grace.items.length, 1);
  assert.equal(grace.items[0].paymentReference, "debt-grace");
  assert.equal(grace.items[0].paymentMethodCode, "CREDIT");
  assert.equal(grace.pagination.total, 1);
  assert.equal(grace.pagination.totalPages, 1);
  assert.equal(grace.pagination.hasNextPage, false);

  const all = await listCreditDebtMonitoringService({ page: 2, limit: 2, now });
  assert.equal(all.pagination.total, 5);
  assert.equal(all.pagination.totalPages, 3);
  assert.equal(all.pagination.hasNextPage, true);
  assert.deepEqual(all.items.map((item) => item.creditDebt.status), ["DUE_SOON", "CURRENT"]);
  assert.deepEqual(all.summary, {
    totalDebtAmount: 500,
    totalCollectedAmount: 160,
    totalRemainingAmount: 340,
    totalDebtByCurrency: [{ currency: "SAR", amount: 400 }, { currency: "USD", amount: 100 }],
    totalCollectedByCurrency: [{ currency: "SAR", amount: 130 }, { currency: "USD", amount: 30 }],
    totalRemainingByCurrency: [{ currency: "SAR", amount: 270 }, { currency: "USD", amount: 70 }],
    statusCounts: {
      OVERDUE: 1,
      GRACE: 1,
      DUE_SOON: 1,
      CURRENT: 1,
      SETTLED: 1,
    },
  });
});

dbTest("commercial profile and grants are superAdmin-only at service boundary", async () => {
  await reset();
  const target = await createUser();
  const user = await createUser();
  await assert.rejects(
    updateCommercialProfileService({
      targetUserId: target._id,
      data: { accountType: "AGENT" },
      actor: user,
    }),
    (error) => error?.statusCode === 403 && error?.message === "COMMERCIAL_PROFILE_UPDATE_FORBIDDEN",
  );
  await assert.rejects(
    updateCreditSectionGrantService({
      targetUserId: target._id,
      sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
      data: { mode: "DENY" },
      actor: user,
    }),
    (error) => error?.statusCode === 403 && error?.message === "CREDIT_SECTION_GRANT_UPDATE_FORBIDDEN",
  );
});

dbTest("a policy change blocks a pending request without mutating an approved historical debt", async () => {
  await reset();
  const configuration = await createCreditPolicy({
    customer: { enabled: true, defaultGrantEnabled: true, defaultCreditLimit: 500, defaultTermsDays: 15 },
  });
  const customer = await createUser();
  const eligibility = await assertCreditEligibleService({
    userId: customer._id,
    sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
    amount: 200,
    currency: "SAR",
  });
  const pending = await PaymentTransaction.create({
    draftBooking: new mongoose.Types.ObjectId(),
    user: customer._id,
    methodCode: "CREDIT",
    amount: 200,
    currency: "SAR",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    credit: buildCreditRequest({
      termsDays: eligibility.termsDays,
      eligibilitySnapshot: eligibility,
    }),
  });
  const historical = await PaymentTransaction.create({
    draftBooking: new mongoose.Types.ObjectId(),
    user: customer._id,
    methodCode: "CREDIT",
    amount: 100,
    currency: "SAR",
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    credit: {
      ...buildCreditRequest({
        termsDays: eligibility.termsDays,
        eligibilitySnapshot: eligibility,
      }),
      approvalStatus: "APPROVED",
      approvedTermsSnapshot: {
        termsDays: 15,
        amount: 100,
        currency: "SAR",
        sectionCode: PAYMENT_SECTION_CODES.VISA_BOOKING,
        grantSource: "CUSTOMER_DEFAULT",
        approvedAt: new Date(),
      },
    },
  });

  configuration.isActive = false;
  await configuration.save();

  await assert.rejects(
    approveCreditService({ transactionId: pending._id }),
    (error) => error?.message === "CREDIT_NOT_ELIGIBLE",
  );
  assert.equal((await User.findById(customer._id).lean()).creditAccount, undefined);
  const unchangedHistorical = await PaymentTransaction.findById(historical._id).lean();
  assert.equal(unchangedHistorical.status, PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION);
  assert.equal(unchangedHistorical.credit.approvedTermsSnapshot.termsDays, 15);
});

test.after(async () => {
  if (connected) await mongoose.disconnect();
});

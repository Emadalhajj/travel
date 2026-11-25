import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after, before } from "node:test";
import mongoose from "mongoose";

import User from "../../models/user-model.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import {
  attachBankTransferProofService,
  normalizeUploadedPaymentProofs,
} from "../../services/payment/paymentTransaction-service.js";
import {
  approveAdvanceBalanceBankTopUpService,
  attachPendingTopUpsToAdvanceAccounts,
  createAdvanceBalanceTopUpService,
  postAdvanceBalanceMovementInSession,
  rejectAdvanceBalanceBankTopUpService,
  withAdvanceBalanceTransaction,
} from "../../services/payment/advance-balance-service.js";
import {
  ADVANCE_BALANCE_DIRECTIONS as DIRECTION,
  ADVANCE_BALANCE_ENTRY_TYPES as ENTRY,
} from "../../constants/payments/advance-balance-constants.js";
import { PAYMENT_TRANSACTION_STATUSES as STATUS } from "../../constants/payments/payment-transaction-statuses.js";

const url = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
let available = Boolean(url);
let reason = "CREDIT_SESSION_TEST_MONGO_URL is required for Advance Balance Replica Set tests";

before(async () => {
  if (!available) return;
  try {
    await mongoose.connect(url);
    await mongoose.connection.dropDatabase();
    await Promise.all([User.init(), AdvanceBalanceAccount.init(), AdvanceBalanceLedger.init(), PaymentTransaction.init(), PaymentMethod.init(), BankAccount.init(), AuditLog.init()]);
  } catch (error) {
    available = false;
    reason = error?.message || "Replica Set connection failed";
    await mongoose.disconnect().catch(() => {});
  }
});
after(async () => { await mongoose.disconnect().catch(() => {}); });
const dbTest = (name, fn) => test(name, async (t) => {
  if (!available) return t.skip(reason);
  await fn(t);
});

const createUser = () => User.create({ email: `advance-${new mongoose.Types.ObjectId()}@example.test`, googleId: `advance-${new mongoose.Types.ObjectId()}` });

const clearFinancialFixtures = async () => Promise.all([
  User.deleteMany({}),
  AdvanceBalanceAccount.deleteMany({}),
  AdvanceBalanceLedger.deleteMany({}),
  PaymentTransaction.deleteMany({}),
  PaymentMethod.deleteMany({}),
  BankAccount.deleteMany({}),
  AuditLog.deleteMany({}),
]);

const createTopUpPaymentFixtures = async () => {
  await PaymentMethod.create([
    { code: "CASH", nameAr: "نقدي", nameEn: "Cash", type: "cash" },
    { code: "BANK_TRANSFER", nameAr: "تحويل بنكي", nameEn: "Bank transfer", type: "offline", requiresBankAccount: true, requiresProofUpload: true },
  ]);
  return BankAccount.create({
    bankNameAr: "بنك الاختبار", accountNameAr: "حساب الاختبار", iban: "SA0380000000000000000000", currency: "SAR", isActive: true, isPublic: true,
  });
};

const proof = (name = "proof.png") => ({
  originalname: name,
  filename: `${new mongoose.Types.ObjectId()}-${name}`,
  mimetype: "image/png",
  size: 128,
});

test("admin balance rows include pending top-up amounts without changing available balance", () => {
  const accountId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const account = {
    _id: accountId,
    user: { _id: userId, email: "customer@example.test" },
    currency: "SAR",
    availableAmount: 0,
    reservedAmount: 0,
  };
  const pendingTopUps = [
    { _id: new mongoose.Types.ObjectId(), user: userId, currency: "SAR", amount: 1000, status: STATUS.PENDING_VERIFICATION, methodCode: "BANK_TRANSFER" },
    { _id: new mongoose.Types.ObjectId(), user: userId, currency: "SAR", amount: 250, status: STATUS.PENDING_PROOF, methodCode: "BANK_TRANSFER" },
  ];

  const [result] = attachPendingTopUpsToAdvanceAccounts([account], pendingTopUps);

  assert.equal(result.availableAmount, 0);
  assert.equal(result.reservedAmount, 0);
  assert.equal(result.pendingTopUpAmount, 1250);
  assert.equal(result.pendingTopUpCount, 2);
  assert.equal(result.pendingTopUps[0].status, STATUS.PENDING_VERIFICATION.toUpperCase());
});

test("administrative top-ups retain the admin/superAdmin and private-proof route guards", () => {
  const routeSource = fs.readFileSync(
    new URL("../../routes/payment/advance-balance-routes.js", import.meta.url),
    "utf8",
  );
  assert.match(routeSource, /authorize\("admin", "superAdmin"\), uploadPaymentProof\.array\("proofAttachments", 3\), createAdvanceBalanceTopUp/);
});

dbTest("top-up is durable once and rollback leaves neither account nor ledger entry", async () => {
  await Promise.all([User.deleteMany({}), AdvanceBalanceAccount.deleteMany({}), AdvanceBalanceLedger.deleteMany({})]);
  const user = await createUser();
  const session = await mongoose.startSession();
  try {
    await assert.rejects(session.withTransaction(async () => {
      await postAdvanceBalanceMovementInSession({ userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: "advance-rollback", sourceType: "TEST", session });
      throw new Error("rollback");
    }));
  } finally { await session.endSession(); }
  assert.equal(await AdvanceBalanceAccount.countDocuments(), 0);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 0);

  const first = await withAdvanceBalanceTransaction((activeSession) => postAdvanceBalanceMovementInSession({ userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: "advance-topup-once", sourceType: "TEST", session: activeSession }));
  const second = await withAdvanceBalanceTransaction((activeSession) => postAdvanceBalanceMovementInSession({ userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: "advance-topup-once", sourceType: "TEST", session: activeSession }));
  assert.equal(first.account.availableAmount, 100);
  assert.equal(second.alreadyProcessed, true);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 1);
});

dbTest("concurrent debits cannot spend the same prepaid balance twice", async () => {
  await Promise.all([User.deleteMany({}), AdvanceBalanceAccount.deleteMany({}), AdvanceBalanceLedger.deleteMany({})]);
  const user = await createUser();
  await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({ userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT, entryType: ENTRY.TOP_UP, operationKey: "advance-concurrent-credit", sourceType: "TEST", session }));
  const debit = (key) => withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({ userId: user._id, currency: "SAR", amount: 80, direction: DIRECTION.DEBIT, entryType: ENTRY.BOOKING_DEBIT, operationKey: key, sourceType: "TEST", session }));
  const results = await Promise.allSettled([debit("advance-concurrent-a"), debit("advance-concurrent-b")]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  const account = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
  assert.equal(account.availableAmount, 20);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 2);
});

dbTest("external-refund reservation is consumed or released exactly once", async () => {
  await Promise.all([User.deleteMany({}), AdvanceBalanceAccount.deleteMany({}), AdvanceBalanceLedger.deleteMany({})]);
  const user = await createUser();
  await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT,
    entryType: ENTRY.TOP_UP, operationKey: "withdraw-credit", sourceType: "TEST", session,
  }));
  await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 60, direction: DIRECTION.RESERVE,
    entryType: ENTRY.RESERVATION, operationKey: "withdraw-reserve", sourceType: "TEST", session,
  }));
  const duplicateReserve = await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 60, direction: DIRECTION.RESERVE,
    entryType: ENTRY.RESERVATION, operationKey: "withdraw-reserve", sourceType: "TEST", session,
  }));
  assert.equal(duplicateReserve.alreadyProcessed, true);
  await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 60, direction: DIRECTION.CONSUME_RESERVATION,
    entryType: ENTRY.EXTERNAL_REFUND_DEBIT, operationKey: "withdraw-consume", sourceType: "TEST", session,
  }));
  const account = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
  assert.equal(account.availableAmount, 40);
  assert.equal(account.reservedAmount, 0);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 3);
});

dbTest("a withdrawal reservation blocks a concurrent booking debit and rollback leaves no partial hold", async () => {
  await Promise.all([User.deleteMany({}), AdvanceBalanceAccount.deleteMany({}), AdvanceBalanceLedger.deleteMany({})]);
  const user = await createUser();
  await withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 100, direction: DIRECTION.CREDIT,
    entryType: ENTRY.TOP_UP, operationKey: "hold-credit", sourceType: "TEST", session,
  }));
  const reserve = (key) => withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 80, direction: DIRECTION.RESERVE,
    entryType: ENTRY.RESERVATION, operationKey: key, sourceType: "TEST", session,
  }));
  const debit = (key) => withAdvanceBalanceTransaction((session) => postAdvanceBalanceMovementInSession({
    userId: user._id, currency: "SAR", amount: 80, direction: DIRECTION.DEBIT,
    entryType: ENTRY.BOOKING_DEBIT, operationKey: key, sourceType: "TEST", session,
  }));
  const results = await Promise.allSettled([reserve("hold-reserve"), debit("hold-booking")]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  const account = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
  // One contender may spend the 80 or reserve it, but both can never claim it.
  assert.equal(account.availableAmount, 20);
  assert.ok([0, 80].includes(account.reservedAmount));
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 2);
});

dbTest("admin cash and bank top-ups preserve proofs, review gates, idempotency, and account creation", async () => {
  await clearFinancialFixtures();
  const [user, admin, bankAccount] = await Promise.all([createUser(), createUser(), createTopUpPaymentFixtures()]);

  await assert.rejects(
    createAdvanceBalanceTopUpService({ userId: user._id, amount: 10, currency: "SAR", paymentMethodCode: "CASH", actorId: admin._id }),
    (error) => error?.code === "PAYMENT_IDEMPOTENCY_KEY_REQUIRED",
  );

  const cash = await createAdvanceBalanceTopUpService({
    userId: user._id, amount: 100, currency: "SAR", paymentMethodCode: "CASH",
    idempotencyKey: "fin01-cash-with-receipt", actorId: admin._id, uploadedFiles: [proof("cash-receipt.png")],
  });
  assert.equal(cash.alreadyProcessed, false);
  assert.equal(cash.transaction.status, STATUS.CAPTURED);
  assert.equal(cash.transaction.proofAttachments.length, 1);
  assert.match(cash.transaction.proofAttachments[0].url, new RegExp(`/payment-proofs/${cash.transaction._id}/`));
  assert.equal(cash.account.availableAmount, 100);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 1);
  assert.equal(await AuditLog.countDocuments({ entityId: cash.transaction._id }), 1);

  const retry = await createAdvanceBalanceTopUpService({
    userId: user._id, amount: 100, currency: "SAR", paymentMethodCode: "CASH",
    idempotencyKey: "fin01-cash-with-receipt", actorId: admin._id,
  });
  assert.equal(retry.alreadyProcessed, true);
  assert.equal(await PaymentTransaction.countDocuments(), 1);
  await assert.rejects(
    createAdvanceBalanceTopUpService({ userId: user._id, amount: 101, currency: "SAR", paymentMethodCode: "CASH", idempotencyKey: "fin01-cash-with-receipt", actorId: admin._id }),
    (error) => error?.code === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT",
  );

  const awaitingProof = await createAdvanceBalanceTopUpService({
    userId: user._id, amount: 30, currency: "SAR", paymentMethodCode: "BANK_TRANSFER", bankAccountId: bankAccount._id,
    idempotencyKey: "fin01-bank-awaiting-proof", actorId: admin._id,
  });
  assert.equal(awaitingProof.transaction.status, STATUS.PENDING_PROOF);
  assert.equal((await AdvanceBalanceAccount.findById(cash.account._id).lean()).availableAmount, 100);
  await assert.rejects(
    createAdvanceBalanceTopUpService({
      userId: user._id, amount: 30, currency: "SAR", paymentMethodCode: "BANK_TRANSFER", bankAccountId: bankAccount._id,
      transferReference: "DIFFERENT-REFERENCE", idempotencyKey: "fin01-bank-awaiting-proof", actorId: admin._id,
    }),
    (error) => error?.code === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT",
  );
  const laterProof = proof("submitted-later.png");
  const submittedLater = await attachBankTransferProofService({
    transactionId: awaitingProof.transaction._id,
    transferReference: "BANK-FIN01-30",
    proofAttachments: normalizeUploadedPaymentProofs([laterProof], awaitingProof.transaction._id),
    submittedBy: user._id,
  });
  assert.equal(submittedLater.status, STATUS.PENDING_VERIFICATION);

  const awaitingReview = await createAdvanceBalanceTopUpService({
    userId: user._id, amount: 25, currency: "SAR", paymentMethodCode: "BANK_TRANSFER", bankAccountId: bankAccount._id,
    transferReference: "BANK-FIN01-25", idempotencyKey: "fin01-bank-review", actorId: admin._id, uploadedFiles: [proof()],
  });
  assert.equal(awaitingReview.transaction.status, STATUS.PENDING_VERIFICATION);
  assert.equal((await AdvanceBalanceAccount.findById(cash.account._id).lean()).availableAmount, 100);

  const approved = await approveAdvanceBalanceBankTopUpService({ transactionId: awaitingProof.transaction._id, adminUserId: admin._id, notes: "verified" });
  assert.equal(approved.transaction.status, STATUS.CAPTURED);
  assert.equal(approved.account.availableAmount, 130);
  const approvedRetry = await approveAdvanceBalanceBankTopUpService({ transactionId: awaitingProof.transaction._id, adminUserId: admin._id });
  assert.equal(approvedRetry.alreadyProcessed, true);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 2);

  const rejectedCandidate = await createAdvanceBalanceTopUpService({
    userId: user._id, amount: 15, currency: "SAR", paymentMethodCode: "BANK_TRANSFER", bankAccountId: bankAccount._id,
    transferReference: "BANK-FIN01-15", idempotencyKey: "fin01-bank-reject", actorId: admin._id, uploadedFiles: [proof("reject.png")],
  });
  const rejected = await rejectAdvanceBalanceBankTopUpService({ transactionId: rejectedCandidate.transaction._id, adminUserId: admin._id, reason: "reference mismatch" });
  assert.equal(rejected.transaction.status, STATUS.REJECTED);
  assert.equal((await AdvanceBalanceAccount.findById(cash.account._id).lean()).availableAmount, 130);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 2);
});

dbTest("concurrent administrative retries with one idempotency key create one top-up", async () => {
  await clearFinancialFixtures();
  const [user, admin] = await Promise.all([createUser(), createUser(), createTopUpPaymentFixtures()]);
  const request = () => createAdvanceBalanceTopUpService({
    userId: user._id, amount: 50, currency: "SAR", paymentMethodCode: "CASH", idempotencyKey: "fin01-concurrent-cash", actorId: admin._id,
  });
  const results = await Promise.all([request(), request()]);
  assert.equal(results.filter((result) => result.alreadyProcessed).length, 1);
  assert.equal(await PaymentTransaction.countDocuments({ idempotencyKey: "fin01-concurrent-cash" }), 1);
  assert.equal(await AdvanceBalanceLedger.countDocuments(), 1);
  const account = await AdvanceBalanceAccount.findOne({ user: user._id, currency: "SAR" }).lean();
  assert.equal(account.availableAmount, 50);
});

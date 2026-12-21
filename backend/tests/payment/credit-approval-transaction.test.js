import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import AuditLog from "../../models/audit/audit-log-model.js";
import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import User from "../../models/user-model.js";
import {
  CREDIT_APPROVAL_STATUSES,
  CREDIT_RESERVATION_STATUSES,
} from "../../constants/payments/credit-constants.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { buildCreditRequest } from "../../services/payment/credit-request-policy.js";
import {
  approveCreditService,
  expireCreditRequestsService,
  recordCreditCollectionService,
  rejectCreditService,
  reserveCreditForTransactionService,
  settleCreditCancellationService,
  confirmCreditCancellationRefundService,
} from "../../services/payment/credit-account-service.js";
import { refundPaymentTransactionAdminService } from "../../services/payment/payment-transaction-admin-service.js";
import {
  attachBankTransferProofService,
  getPublicBookingCreditDebtService,
  getPublicPaymentTransactionStatusService,
} from "../../services/payment/paymentTransaction-service.js";
import { getPaymentTransactionDetailsAdminService } from "../../services/payment/payment-transaction-admin-service.js";
import {
  approveBankTransferService,
  rejectBankTransferService,
} from "../../services/payment/bank-transfer-review-service.js";

const mongoUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
const databaseName = "travel_credit_02_approval";
let connected = false;
let sequence = 0;

const dbTest = (name, run) =>
  test(name, { timeout: 60_000 }, async (t) => {
    if (!mongoUrl)
      return t.skip(
        "CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set",
      );
    await run(t);
  });

test(
  "CREDIT cancellation settles the reservation atomically and refunds only through the fenced path",
  { timeout: 60_000 },
  async (t) => {
    if (!mongoUrl)
      return t.skip(
        "CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set",
      );
    await mongoose.connect(mongoUrl, {
      dbName: `${databaseName}_cancellation`,
    });
    connected = true;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([
        AuditLog.init(),
        Booking.init(),
        BookingLog.init(),
        DraftBooking.init(),
        PaymentTransaction.init(),
        PaymentMethod.init(),
        PaymentConfiguration.init(),
        PaymentProvider.init(),
        BankAccount.init(),
        User.init(),
      ]);
      await PaymentMethod.create({
        code: "CASH",
        nameAr: "نقدي",
        nameEn: "Cash",
        type: "cash",
        isActive: true,
      });

      const user = await createUser();
      const draft = await createDraft({ user });
      const request = await createCreditRequest({ user, draft });
      const approval = await approveCreditService({
        transactionId: request._id,
        adminUserId: user._id,
      });
      const booking = approval.booking;
      const decision = {
        requestedAt: new Date(),
        origin: "CUSTOMER",
        reason: "cancel",
        noShow: false,
        eligible: true,
        blockedReason: "",
        grossPaid: 0,
        refundableBeforeDeductions: 75,
        penalties: 25,
        externalFees: 0,
        supplierCosts: 0,
        alreadyRefunded: 0,
        refundableAmount: 0,
        refundNow: 0,
        retainedAmount: 25,
        currency: "SAR",
        breakdown: [],
        policyVersions: ["TEST@1"],
        calculatedAt: new Date(),
        reviewStatus: "APPROVED",
        approvedRefundAmount: 0,
        approvedRetainedAmount: 25,
        isCreditSettlement: true,
        creditTotalAmount: 100,
        creditRemainingDebt: 25,
        creditRefundDue: 0,
        creditRefundConfirmed: 0,
        settlementStatus: "NOT_STARTED",
      };
      await Booking.updateOne(
        { _id: booking._id },
        { $set: { cancellationDecision: decision } },
      );
      const uncollected = await settleCreditCancellationService({
        bookingId: booking._id,
        cancellationDecision: decision,
        adminUserId: user._id,
      });
      assert.equal(uncollected.refundPending, false);
      const uncollectedParent = await PaymentTransaction.findById(request._id);
      assert.equal(uncollectedParent.credit.reservation.amount, 25);
      assert.equal(
        uncollectedParent.credit.cancellationSettlement.status,
        "SETTLED",
      );
      assert.equal(
        (await Booking.findById(booking._id)).cancellationDecision
          .isCreditSettlement,
        true,
      );
      assert.equal(
        (await User.findById(user._id)).creditAccount.usedAmount,
        25,
      );

      // The regular refund API is forbidden for a CREDIT collection even after
      // it has captured money, because it cannot synchronize the debt.
      const collection = await recordCreditCollectionService({
        creditTransactionId: request._id,
        amount: 25,
        paymentMethodCode: "CASH",
        idempotencyKey: "cancel-collection",
        adminUserId: user._id,
      });
      assert.equal(
        collection.booking.cancellationDecision.isCreditSettlement,
        true,
      );
      assert.equal(collection.creditTransaction.credit.reservation.amount, 0);
      assert.equal(collection.booking.remainingAmount, 0);
      await assert.rejects(
        refundPaymentTransactionAdminService({
          transactionId: collection.collection._id,
          userId: user._id,
        }),
        (error) => error.code === "CREDIT_CANCELLATION_REFUND_REQUIRED",
      );
      assert.equal((await Booking.findById(booking._id)).remainingAmount, 0);

      // A second booking verifies the pending/refund path (captured 60, fee 25).
      const refundUser = await createUser();
      const refundDraft = await createDraft({ user: refundUser });
      const refundRequest = await createCreditRequest({
        user: refundUser,
        draft: refundDraft,
      });
      const refundApproval = await approveCreditService({
        transactionId: refundRequest._id,
        adminUserId: refundUser._id,
      });
      const paid = await recordCreditCollectionService({
        creditTransactionId: refundRequest._id,
        amount: 60,
        paymentMethodCode: "CASH",
        idempotencyKey: "cancel-refund-collection",
        adminUserId: refundUser._id,
      });
      const refundDecision = {
        ...decision,
        grossPaid: 60,
        refundNow: 35,
        refundableAmount: 35,
        approvedRefundAmount: 35,
        creditRefundDue: 35,
      };
      await Booking.updateOne(
        { _id: refundApproval.booking._id },
        { $set: { cancellationDecision: refundDecision } },
      );
      const pending = await settleCreditCancellationService({
        bookingId: refundApproval.booking._id,
        cancellationDecision: refundDecision,
        adminUserId: refundUser._id,
      });
      assert.equal(pending.refundPending, true);
      assert.equal(
        (await User.findById(refundUser._id)).creditAccount.usedAmount,
        0,
      );
      await assert.rejects(
        confirmCreditCancellationRefundService({
          collectionTransactionId: paid.collection._id,
          refundMethod: "BANK_TRANSFER",
          idempotencyKey: "bank-refund-without-reference",
          adminUserId: refundUser._id,
        }),
        (error) =>
          error.code === "CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED",
      );
      const [first, second] = await Promise.all([
        confirmCreditCancellationRefundService({
          collectionTransactionId: paid.collection._id,
          refundMethod: "CASH",
          idempotencyKey: "refund-proof",
          adminUserId: refundUser._id,
        }),
        confirmCreditCancellationRefundService({
          collectionTransactionId: paid.collection._id,
          refundMethod: "CASH",
          idempotencyKey: "refund-proof",
          adminUserId: refundUser._id,
        }),
      ]);
      assert.equal(first.amount, 35);
      assert.equal(second.amount, 35);
      const refreshedCollection = await PaymentTransaction.findById(
        paid.collection._id,
      ).select("+financialEvents");
      assert.equal(
        refreshedCollection.financialEvents.filter(
          (event) => event.type === "REFUND",
        ).length,
        1,
      );
      const refreshedParent = await PaymentTransaction.findById(
        refundRequest._id,
      );
      assert.equal(refreshedParent.credit.reservation.amount, 0);
      assert.equal(
        (await User.findById(refundUser._id)).creditAccount.usedAmount,
        0,
      );
    } finally {
      if (connected) await mongoose.disconnect();
      connected = false;
    }
  },
);

const createUser = async ({ creditLimit = 1_000 } = {}) => {
  sequence += 1;
  return User.create({
    email: `credit-approval-${sequence}@example.test`,
    username: `credit-approval-${sequence}`,
    password: "secret-password",
    role: "user",
    creditAccount: {
      enabled: true,
      creditLimit,
      usedAmount: 0,
      currency: "SAR",
      defaultTermsDays: 30,
    },
  });
};

const createDraft = async ({
  user,
  serviceType = "ACCOMMODATION",
  amount = 100,
}) => {
  const roomTypeId = new mongoose.Types.ObjectId();
  return DraftBooking.create({
    bookingContext: "SERVICE",
    serviceType,
    user: user._id,
    customer: {
      name: "Credit fixture",
      email: "credit-fixture@example.test",
      phone: "0500000000",
      nationality: "SA",
    },
    travelers: [
      {
        travelerId: new mongoose.Types.ObjectId().toString(),
        fullName: "Credit Traveler",
        passportNumber: "P1234567",
        nationality: "SA",
        gender: "male",
        birthDate: new Date("1990-01-01"),
        passengerCategory: "adult",
      },
    ],
    ...(serviceType === "ACCOMMODATION" ? { hotel: { roomTypeId, roomsCount: 1 } } : {}),
    pricing: {
      version: 2,
      ...(serviceType === "ACCOMMODATION" ? { lines: [{ sourceType: "ROOM_TYPE", sourceId: roomTypeId, unitPrice: amount, subtotal: amount, quantity: 1 }] } : {}),
      subtotal: amount,
      taxableAmount: amount,
      total: amount,
      totalPrice: amount,
      currency: "SAR",
    },
    data: {},
    status: "draft",
  });
};

const createCreditRequest = async ({
  user,
  draft,
  expired = false,
  amount = 100,
}) =>
  PaymentTransaction.create({
    draftBooking: draft._id,
    user: user._id,
    methodCode: "CREDIT",
    amount,
    currency: "SAR",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
    credit: buildCreditRequest({
      termsDays: 30,
      now: expired ? new Date(Date.now() - 25 * 60 * 60 * 1000) : new Date(),
    }),
  });

test(
  "credit approval and rejection use a real replica-set transaction",
  { timeout: 60_000 },
  async (t) => {
    if (!mongoUrl)
      return t.skip(
        "CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set",
      );
    await mongoose.connect(mongoUrl, { dbName: databaseName });
    connected = true;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([
        AuditLog.init(),
        Booking.init(),
        BookingLog.init(),
        DraftBooking.init(),
        PaymentTransaction.init(),
        PaymentMethod.init(),
        PaymentConfiguration.init(),
        PaymentProvider.init(),
        BankAccount.init(),
        User.init(),
      ]);
      await PaymentMethod.create({
        code: "CASH",
        nameAr: "نقدي",
        nameEn: "Cash",
        type: "cash",
        isActive: true,
      });
      const bankAccount = await BankAccount.create({
        bankNameAr: "بنك الاختبار",
        bankNameEn: "Test Bank",
        accountNameAr: "حساب الاختبار",
        accountNameEn: "Test Account",
        beneficiaryName: "Test Beneficiary",
        iban: "SA0310000000123456789012",
        accountNumber: "1234567890",
        swiftCode: "TESTSARI",
        notesAr: "ارفع إثبات التحويل بعد الإيداع.",
        notesEn: "Upload the transfer proof after deposit.",
        currency: "SAR",
        isActive: true,
        isPublic: true,
      });
      const alternateBankAccount = await BankAccount.create({
        bankNameAr: "بنك اختبار بديل",
        bankNameEn: "Alternate Test Bank",
        accountNameAr: "حساب اختبار بديل",
        accountNameEn: "Alternate Test Account",
        beneficiaryName: "Alternate Test Beneficiary",
        iban: "SA0410000000123456789013",
        accountNumber: "1234567891",
        swiftCode: "ALTTSARI",
        notesAr: "ارفع إثبات التحويل بعد الإيداع.",
        notesEn: "Upload the transfer proof after deposit.",
        currency: "SAR",
        isActive: true,
        isPublic: true,
      });
      await PaymentMethod.create({
        code: "BANK_TRANSFER",
        nameAr: "تحويل بنكي",
        nameEn: "Bank transfer",
        type: "offline",
        requiresBankAccount: true,
        requiresProofUpload: true,
        isActive: true,
      });

      const user = await createUser();
      const draft = await createDraft({ user });
      const request = await createCreditRequest({ user, draft });

      const results = await Promise.all([
        approveCreditService({
          transactionId: request._id,
          adminUserId: user._id,
        }),
        approveCreditService({
          transactionId: request._id,
          adminUserId: user._id,
        }),
      ]);
      assert.equal(
        results.filter((result) => result.alreadyProcessed).length,
        1,
      );

      const [approved, booking, refreshedUser] = await Promise.all([
        PaymentTransaction.findById(request._id).select("+events"),
        Booking.findOne({ sourceDraft: draft._id }).select(
          "+confirmationDocumentGenerationIntent +notificationDeliveryIntent",
        ),
        User.findById(user._id).select("creditAccount"),
      ]);
      assert.equal(
        approved.status,
        PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      );
      assert.equal(
        approved.credit.approvalStatus,
        CREDIT_APPROVAL_STATUSES.APPROVED,
      );
      assert.equal(
        approved.credit.reservation.status,
        CREDIT_RESERVATION_STATUSES.RESERVED,
      );
      assert.equal(approved.credit.dueDate instanceof Date, true);
      assert.equal(approved.credit.approvedTermsSnapshot.amount, 100);
      assert.equal(refreshedUser.creditAccount.usedAmount, 100);
      assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
      assert.equal(booking.bookingStatus, "confirmed");
      assert.equal(booking.paymentStatus, "pending");
      assert.equal(booking.paidAmount, 0);
      assert.equal(booking.remainingAmount, 100);
      assert.ok(booking.confirmationDocumentGenerationIntent);
      assert.ok(booking.notificationDeliveryIntent);

      const partialCollection = await recordCreditCollectionService({
        creditTransactionId: approved._id,
        amount: 40,
        paymentMethodCode: "CASH",
        idempotencyKey: "partial-cash-1",
        adminUserId: user._id,
      });
      assert.equal(partialCollection.alreadyProcessed, false);
      assert.equal(
        partialCollection.collection.status,
        PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      );
      assert.equal(
        (
          await recordCreditCollectionService({
            creditTransactionId: approved._id,
            amount: 40,
            paymentMethodCode: "CASH",
            idempotencyKey: "partial-cash-1",
            adminUserId: user._id,
          })
        ).alreadyProcessed,
        true,
      );
      let afterPartial = await PaymentTransaction.findById(approved._id);
      let afterPartialBooking = await Booking.findById(booking._id);
      assert.equal(
        afterPartial.status,
        PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      );
      assert.equal(
        afterPartial.credit.reservation.status,
        CREDIT_RESERVATION_STATUSES.RESERVED,
      );
      assert.equal(afterPartial.credit.reservation.amount, 60);
      assert.equal(
        (await User.findById(user._id)).creditAccount.usedAmount,
        60,
      );
      assert.equal(afterPartialBooking.bookingStatus, "confirmed");
      assert.equal(afterPartialBooking.paymentStatus, "partial");
      assert.equal(afterPartialBooking.paidAmount, 40);
      assert.equal(afterPartialBooking.remainingAmount, 60);
      assert.equal(
        await PaymentTransaction.countDocuments({
          creditCollectionOf: approved._id,
        }),
        1,
      );
      await assert.rejects(
        recordCreditCollectionService({
          creditTransactionId: approved._id,
          amount: 61,
          paymentMethodCode: "CASH",
          idempotencyKey: "exceeds-remaining",
          adminUserId: user._id,
        }),
        (error) => error?.message === "CREDIT_COLLECTION_EXCEEDS_REMAINING",
      );
      assert.equal(
        (await PaymentTransaction.findById(approved._id)).credit.reservation
          .amount,
        60,
      );
      assert.equal(
        (await User.findById(user._id)).creditAccount.usedAmount,
        60,
      );

      const concurrentCollections = await Promise.all([
        recordCreditCollectionService({
          creditTransactionId: approved._id,
          amount: 30,
          paymentMethodCode: "CASH",
          idempotencyKey: "partial-cash-2",
          adminUserId: user._id,
        }),
        recordCreditCollectionService({
          creditTransactionId: approved._id,
          amount: 30,
          paymentMethodCode: "CASH",
          idempotencyKey: "partial-cash-3",
          adminUserId: user._id,
        }),
      ]);
      assert.equal(
        concurrentCollections.every(
          ({ alreadyProcessed }) => !alreadyProcessed,
        ),
        true,
      );
      const settledCredit = await PaymentTransaction.findById(approved._id);
      const settledBooking = await Booking.findById(booking._id);
      assert.equal(
        settledCredit.status,
        PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
      );
      assert.equal(
        settledCredit.credit.reservation.status,
        CREDIT_RESERVATION_STATUSES.RELEASED,
      );
      assert.equal(settledCredit.credit.reservation.amount, 0);
      assert.equal((await User.findById(user._id)).creditAccount.usedAmount, 0);
      assert.equal(settledBooking.bookingStatus, "confirmed");
      assert.equal(settledBooking.paymentStatus, "paid");
      assert.equal(settledBooking.paidAmount, 100);
      assert.equal(settledBooking.remainingAmount, 0);
      assert.equal(
        await PaymentTransaction.countDocuments({
          creditCollectionOf: approved._id,
        }),
        3,
      );

      const bankUser = await createUser();
      const bankDraft = await createDraft({ user: bankUser });
      const bankRequest = await createCreditRequest({
        user: bankUser,
        draft: bankDraft,
      });
      const bankApproval = await approveCreditService({
        transactionId: bankRequest._id,
        adminUserId: bankUser._id,
      });
      await assert.rejects(
        recordCreditCollectionService({
          creditTransactionId: bankRequest._id,
          amount: 10,
          paymentMethodCode: "BANK_TRANSFER",
          idempotencyKey: "bank-missing-reference",
          adminUserId: bankUser._id,
        }),
        (error) => error?.message === "BANK_ACCOUNT_SELECTION_REQUIRED",
      );
      const bankCollection = await recordCreditCollectionService({
        creditTransactionId: bankRequest._id,
        amount: 50,
        paymentMethodCode: "BANK_TRANSFER",
        bankAccountId: bankAccount._id,
        idempotencyKey: "bank-collection-1",
        adminUserId: bankUser._id,
      });
      assert.equal(bankCollection.collection.methodCode, "BANK_TRANSFER");
      assert.equal(
        bankCollection.collection.status,
        PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
      );
      assert.equal(bankCollection.collection.transferReference, "");
      assert.equal(
        String(bankCollection.collection.bankAccount),
        String(bankAccount._id),
      );
      assert.equal(
        bankCollection.collection.bankAccountSnapshot.iban,
        bankAccount.iban,
      );
      assert.equal(bankCollection.pendingVerification, true);
      assert.equal(
        (await PaymentTransaction.findById(bankRequest._id)).credit.reservation
          .amount,
        100,
      );
      assert.equal(
        (await User.findById(bankUser._id)).creditAccount.usedAmount,
        100,
      );
      assert.equal(
        (
          await recordCreditCollectionService({
            creditTransactionId: bankRequest._id,
            amount: 50,
            paymentMethodCode: "BANK_TRANSFER",
            bankAccountId: bankAccount._id,
            idempotencyKey: "bank-collection-1",
            adminUserId: bankUser._id,
          })
        ).alreadyProcessed,
        true,
      );
      const originalBankSnapshot =
        bankCollection.collection.bankAccountSnapshot.toObject();
      await assert.rejects(
        recordCreditCollectionService({
          creditTransactionId: bankRequest._id,
          amount: 50,
          paymentMethodCode: "BANK_TRANSFER",
          bankAccountId: alternateBankAccount._id,
          idempotencyKey: "bank-collection-1",
          adminUserId: bankUser._id,
        }),
        (error) => error?.message === "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT",
      );
      const idempotencyRace = await Promise.allSettled([
        recordCreditCollectionService({
          creditTransactionId: bankRequest._id,
          amount: 50,
          paymentMethodCode: "BANK_TRANSFER",
          bankAccountId: bankAccount._id,
          idempotencyKey: "bank-collection-1",
          adminUserId: bankUser._id,
        }),
        recordCreditCollectionService({
          creditTransactionId: bankRequest._id,
          amount: 50,
          paymentMethodCode: "BANK_TRANSFER",
          bankAccountId: alternateBankAccount._id,
          idempotencyKey: "bank-collection-1",
          adminUserId: bankUser._id,
        }),
      ]);
      assert.equal(
        idempotencyRace.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      assert.equal(
        idempotencyRace.filter(({ status }) => status === "rejected").length,
        1,
      );
      const unchangedBankCollection = await PaymentTransaction.findById(
        bankCollection.collection._id,
      );
      assert.equal(
        String(unchangedBankCollection.bankAccount),
        String(bankAccount._id),
      );
      assert.deepEqual(
        unchangedBankCollection.bankAccountSnapshot.toObject(),
        originalBankSnapshot,
      );
      assert.equal(
        await PaymentTransaction.countDocuments({
          creditCollectionOf: bankRequest._id,
        }),
        1,
      );
      assert.equal(
        (await PaymentTransaction.findById(bankRequest._id)).credit.reservation
          .amount,
        100,
      );
      assert.equal(
        (await User.findById(bankUser._id)).creditAccount.usedAmount,
        100,
      );
      const publicBankCollection =
        await getPublicPaymentTransactionStatusService({
          transactionId: bankCollection.collection._id,
          userId: bankUser._id,
        });
      assert.equal(publicBankCollection.requiresReference, true);
      assert.equal(publicBankCollection.requiresAttachment, true);
      assert.equal(publicBankCollection.bankAccount.iban, bankAccount.iban);
      assert.equal(publicBankCollection.instructionsEn, bankAccount.notesEn);
      const pendingProofDebt = await getPublicBookingCreditDebtService({
        bookingId: bankApproval.booking._id,
        userId: bankUser._id,
      });
      assert.equal(pendingProofDebt.remainingAmount, 100);
      assert.equal(
        String(pendingProofDebt.collection?.transactionId),
        String(bankCollection.collection._id),
      );
      assert.equal(
        pendingProofDebt.collection?.status,
        PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
      );
      await assert.rejects(
        approveBankTransferService({
          transactionId: bankCollection.collection._id,
          adminUserId: bankUser._id,
        }),
        (error) => error?.message === "PAYMENT_APPROVAL_NOT_ALLOWED",
      );
      const otherUser = await createUser();
      await assert.rejects(
        getPublicPaymentTransactionStatusService({
          transactionId: bankCollection.collection._id,
          userId: otherUser._id,
        }),
        (error) => error?.message === "PAYMENT_TRANSACTION_NOT_FOUND",
      );
      await assert.rejects(
        attachBankTransferProofService({
          transactionId: bankCollection.collection._id,
          transferReference: "BANK-COLLECTION-001",
          proofAttachments: [
            {
              name: "other.pdf",
              url: "/proofs/other.pdf",
              publicId: "other.pdf",
              mimeType: "application/pdf",
              size: 100,
            },
          ],
          submittedBy: otherUser._id,
        }),
        (error) => error?.message === "PAYMENT_PROOF_NOT_ALLOWED",
      );
      await attachBankTransferProofService({
        transactionId: bankCollection.collection._id,
        transferReference: "BANK-COLLECTION-001",
        proofAttachments: [
          {
            name: "proof.pdf",
            url: "/api/private-files/payment-proofs/proof.pdf",
            publicId: "proof.pdf",
            mimeType: "application/pdf",
            size: 100,
          },
        ],
        submittedBy: bankUser._id,
      });
      const awaitingReviewDebt = await getPublicBookingCreditDebtService({
        bookingId: bankApproval.booking._id,
        userId: bankUser._id,
      });
      assert.equal(
        awaitingReviewDebt.collection?.status,
        PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
      );
      const bankCapture = await approveBankTransferService({
        transactionId: bankCollection.collection._id,
        adminUserId: bankUser._id,
      });
      assert.equal(
        bankCapture.collection.status,
        PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      );
      assert.equal(
        (await PaymentTransaction.findById(bankRequest._id)).credit.reservation
          .amount,
        50,
      );
      assert.equal(
        (await User.findById(bankUser._id)).creditAccount.usedAmount,
        50,
      );
      const partiallySettledDebt = await getPublicBookingCreditDebtService({
        bookingId: bankApproval.booking._id,
        userId: bankUser._id,
      });
      assert.equal(partiallySettledDebt.remainingAmount, 50);
      assert.ok(
        partiallySettledDebt.collections.some(
          (collection) =>
            String(collection.transactionId) ===
              String(bankCapture.collection._id) &&
            collection.amount === 50 &&
            collection.paymentMethodCode === "BANK_TRANSFER" &&
            collection.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED &&
            collection.transferReference === "BANK-COLLECTION-001",
        ),
      );

      // Admin-submitted bank evidence is stored on the immutable collection
      // transaction, remains private, and still requires the existing review.
      const adminProofCollection = await recordCreditCollectionService({
        creditTransactionId: bankRequest._id,
        amount: 10,
        paymentMethodCode: "BANK_TRANSFER",
        bankAccountId: bankAccount._id,
        transferReference: "ADMIN-BANK-PROOF-001",
        uploadedFiles: [
          {
            originalname: "admin-proof.pdf",
            filename: "admin-proof-storage.pdf",
            mimetype: "application/pdf",
            size: 100,
          },
        ],
        idempotencyKey: "admin-bank-proof-collection",
        adminUserId: bankUser._id,
      });
      assert.equal(
        adminProofCollection.collection.status,
        PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
      );
      assert.equal(adminProofCollection.collection.proofAttachments.length, 1);
      assert.match(
        adminProofCollection.collection.proofAttachments[0].url,
        new RegExp(
          `/payment-proofs/${adminProofCollection.collection._id}/admin-proof-storage\\.pdf$`,
        ),
      );
      await rejectBankTransferService({
        transactionId: adminProofCollection.collection._id,
        reason: "Administrative proof rejected",
        adminUserId: bankUser._id,
      });
      assert.equal(
        (await PaymentTransaction.findById(bankRequest._id)).credit.reservation
          .amount,
        50,
      );

      const rejectedBankCollection = await recordCreditCollectionService({
        creditTransactionId: bankRequest._id,
        amount: 10,
        paymentMethodCode: "BANK_TRANSFER",
        bankAccountId: bankAccount._id,
        idempotencyKey: "bank-collection-reject",
        adminUserId: bankUser._id,
      });
      const bankRejection = await rejectBankTransferService({
        transactionId: rejectedBankCollection.collection._id,
        reason: "Bank proof was rejected",
        adminUserId: bankUser._id,
      });
      assert.equal(bankRejection.status, PAYMENT_TRANSACTION_STATUSES.REJECTED);
      assert.equal(
        (await PaymentTransaction.findById(bankRequest._id)).credit.reservation
          .amount,
        50,
      );
      assert.equal(
        (await User.findById(bankUser._id)).creditAccount.usedAmount,
        50,
      );
      const bankDetails = await getPaymentTransactionDetailsAdminService({
        transactionId: bankRequest._id,
      });
      assert.equal(bankDetails.creditCollections.items.length, 3);
      assert.deepEqual(
        bankDetails.creditCollections.items.map((item) => item.status).sort(),
        ["CAPTURED", "REJECTED", "REJECTED"],
      );
      assert.equal(bankDetails.creditCollections.hasMore, false);

      const bankRaceUser = await createUser();
      const bankRaceDraft = await createDraft({ user: bankRaceUser });
      const bankRaceRequest = await createCreditRequest({
        user: bankRaceUser,
        draft: bankRaceDraft,
      });
      await approveCreditService({
        transactionId: bankRaceRequest._id,
        adminUserId: bankRaceUser._id,
      });
      const pendingBankCollections = await Promise.all(
        ["A", "B"].map(async (suffix) => {
          const result = await recordCreditCollectionService({
            creditTransactionId: bankRaceRequest._id,
            amount: 60,
            paymentMethodCode: "BANK_TRANSFER",
            bankAccountId: bankAccount._id,
            idempotencyKey: `bank-race-${suffix}`,
            adminUserId: bankRaceUser._id,
          });
          await attachBankTransferProofService({
            transactionId: result.collection._id,
            transferReference: `BANK-RACE-${suffix}`,
            proofAttachments: [
              {
                name: `${suffix}.pdf`,
                url: `/proofs/${suffix}.pdf`,
                publicId: `${suffix}.pdf`,
                mimeType: "application/pdf",
                size: 100,
              },
            ],
            submittedBy: bankRaceUser._id,
          });
          return result.collection;
        }),
      );
      const approvalRace = await Promise.allSettled(
        pendingBankCollections.map((collection) =>
          approveBankTransferService({
            transactionId: collection._id,
            adminUserId: bankRaceUser._id,
          }),
        ),
      );
      assert.equal(
        approvalRace.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      assert.equal(
        approvalRace.filter(({ status }) => status === "rejected").length,
        1,
      );
      const bankRaceParent = await PaymentTransaction.findById(
        bankRaceRequest._id,
      );
      assert.equal(bankRaceParent.credit.reservation.amount, 40);
      assert.equal(
        (await User.findById(bankRaceUser._id)).creditAccount.usedAmount,
        40,
      );

      const decisionRace = await recordCreditCollectionService({
        creditTransactionId: bankRaceRequest._id,
        amount: 10,
        paymentMethodCode: "BANK_TRANSFER",
        bankAccountId: bankAccount._id,
        idempotencyKey: "bank-decision-race",
        adminUserId: bankRaceUser._id,
      });
      await attachBankTransferProofService({
        transactionId: decisionRace.collection._id,
        transferReference: "BANK-DECISION-RACE",
        proofAttachments: [
          {
            name: "decision.pdf",
            url: "/proofs/decision.pdf",
            publicId: "decision.pdf",
            mimeType: "application/pdf",
            size: 100,
          },
        ],
        submittedBy: bankRaceUser._id,
      });
      const approveRejectRace = await Promise.allSettled([
        approveBankTransferService({
          transactionId: decisionRace.collection._id,
          adminUserId: bankRaceUser._id,
        }),
        rejectBankTransferService({
          transactionId: decisionRace.collection._id,
          adminUserId: bankRaceUser._id,
          reason: "Concurrent review rejection",
        }),
      ]);
      assert.equal(
        approveRejectRace.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      assert.equal(
        approveRejectRace.filter(({ status }) => status === "rejected").length,
        1,
      );
      const decisionRaceCollection = await PaymentTransaction.findById(
        decisionRace.collection._id,
      );
      const decisionRaceParent = await PaymentTransaction.findById(
        bankRaceRequest._id,
      );
      assert.ok(
        [
          PAYMENT_TRANSACTION_STATUSES.CAPTURED,
          PAYMENT_TRANSACTION_STATUSES.REJECTED,
        ].includes(decisionRaceCollection.status),
      );
      assert.equal(
        decisionRaceParent.credit.reservation.amount,
        decisionRaceCollection.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED
          ? 30
          : 40,
      );

      await PaymentMethod.updateOne(
        { code: "CASH" },
        { $set: { isActive: false } },
      );
      const rollbackUser = await createUser();
      const rollbackCollectionDraft = await createDraft({ user: rollbackUser });
      const rollbackCollectionRequest = await createCreditRequest({
        user: rollbackUser,
        draft: rollbackCollectionDraft,
      });
      await approveCreditService({
        transactionId: rollbackCollectionRequest._id,
        adminUserId: rollbackUser._id,
      });
      await assert.rejects(
        recordCreditCollectionService({
          creditTransactionId: rollbackCollectionRequest._id,
          amount: 25,
          paymentMethodCode: "CASH",
          idempotencyKey: "rollback-unavailable-method",
          adminUserId: rollbackUser._id,
        }),
        (error) => error?.message === "PAYMENT_METHOD_UNAVAILABLE",
      );
      const rollbackCollectionParent = await PaymentTransaction.findById(
        rollbackCollectionRequest._id,
      );
      assert.equal(rollbackCollectionParent.credit.reservation.amount, 100);
      assert.equal(
        (await User.findById(rollbackUser._id)).creditAccount.usedAmount,
        100,
      );
      assert.equal(
        await PaymentTransaction.countDocuments({
          creditCollectionOf: rollbackCollectionRequest._id,
        }),
        0,
      );
      await PaymentMethod.updateOne(
        { code: "CASH" },
        { $set: { isActive: true } },
      );

      const rejectUser = await createUser();
      const rejectDraft = await createDraft({ user: rejectUser });
      const rejectedRequest = await createCreditRequest({
        user: rejectUser,
        draft: rejectDraft,
      });
      await reserveCreditForTransactionService({
        transactionId: rejectedRequest._id,
      });
      const rejection = await rejectCreditService({
        transactionId: rejectedRequest._id,
        adminUserId: rejectUser._id,
        reason: "Credit review declined",
      });
      assert.equal(
        rejection.transaction.status,
        PAYMENT_TRANSACTION_STATUSES.REJECTED,
      );
      assert.equal(
        rejection.transaction.credit.approvalStatus,
        CREDIT_APPROVAL_STATUSES.REJECTED,
      );
      assert.equal(
        rejection.transaction.credit.reservation.status,
        CREDIT_RESERVATION_STATUSES.RELEASED,
      );
      assert.equal(
        (await User.findById(rejectUser._id)).creditAccount.usedAmount,
        0,
      );
      assert.equal(
        await Booking.countDocuments({ sourceDraft: rejectDraft._id }),
        0,
      );

      const raceUser = await createUser();
      const raceDraft = await createDraft({ user: raceUser });
      const raceRequest = await createCreditRequest({
        user: raceUser,
        draft: raceDraft,
      });
      const raceResults = await Promise.allSettled([
        approveCreditService({
          transactionId: raceRequest._id,
          adminUserId: raceUser._id,
        }),
        rejectCreditService({
          transactionId: raceRequest._id,
          adminUserId: raceUser._id,
          reason: "Concurrent rejection",
        }),
      ]);
      assert.equal(
        raceResults.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      const raced = await PaymentTransaction.findById(raceRequest._id);
      assert.ok(
        [
          PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
          PAYMENT_TRANSACTION_STATUSES.REJECTED,
        ].includes(raced.status),
      );
      assert.equal(
        await Booking.countDocuments({ sourceDraft: raceDraft._id }),
        raced.status ===
          PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION
          ? 1
          : 0,
      );

      const expiredUser = await createUser();
      const expiredDraft = await createDraft({ user: expiredUser });
      const expiredRequest = await createCreditRequest({
        user: expiredUser,
        draft: expiredDraft,
        expired: true,
      });
      await assert.rejects(
        approveCreditService({
          transactionId: expiredRequest._id,
          adminUserId: expiredUser._id,
        }),
        (error) => error?.message === "CREDIT_REQUEST_EXPIRED",
      );

      const expiryRaceUser = await createUser();
      const expiryRaceDraft = await createDraft({ user: expiryRaceUser });
      const expiryRaceRequest = await createCreditRequest({
        user: expiryRaceUser,
        draft: expiryRaceDraft,
      });
      const expiryAt = new Date("2026-11-07T12:00:00.000Z");
      await PaymentTransaction.findByIdAndUpdate(expiryRaceRequest._id, {
        $set: { "credit.approvalExpiresAt": expiryAt },
      });
      await Promise.allSettled([
        approveCreditService({
          transactionId: expiryRaceRequest._id,
          adminUserId: expiryRaceUser._id,
          now: new Date("2026-11-07T11:59:59.000Z"),
        }),
        expireCreditRequestsService({
          now: new Date("2026-11-07T12:00:01.000Z"),
        }),
      ]);
      const expiryRaced = await PaymentTransaction.findById(
        expiryRaceRequest._id,
      );
      const expiryRaceBookingCount = await Booking.countDocuments({
        sourceDraft: expiryRaceDraft._id,
      });
      if (
        expiryRaced.status ===
        PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION
      ) {
        assert.equal(
          expiryRaced.credit.reservation.status,
          CREDIT_RESERVATION_STATUSES.RESERVED,
        );
        assert.equal(
          (await User.findById(expiryRaceUser._id)).creditAccount.usedAmount,
          100,
        );
        assert.equal(expiryRaceBookingCount, 1);
      } else {
        assert.equal(expiryRaced.status, PAYMENT_TRANSACTION_STATUSES.EXPIRED);
        assert.equal(
          expiryRaced.credit.reservation.status,
          CREDIT_RESERVATION_STATUSES.NONE,
        );
        assert.equal(
          (await User.findById(expiryRaceUser._id)).creditAccount.usedAmount,
          0,
        );
        assert.equal(expiryRaceBookingCount, 0);
      }

      const conversionRollbackUser = await createUser();
      const rollbackDraft = await createDraft({
        user: conversionRollbackUser,
        serviceType: "VISA",
      });
      const rollbackRequest = await createCreditRequest({
        user: conversionRollbackUser,
        draft: rollbackDraft,
      });
      await assert.rejects(
        approveCreditService({
          transactionId: rollbackRequest._id,
          adminUserId: conversionRollbackUser._id,
        }),
      );
      assert.equal(
        (await User.findById(conversionRollbackUser._id)).creditAccount
          .usedAmount,
        0,
      );
      assert.equal(
        (await PaymentTransaction.findById(rollbackRequest._id)).credit
          .reservation.status,
        CREDIT_RESERVATION_STATUSES.NONE,
      );
      assert.equal(
        await Booking.countDocuments({ sourceDraft: rollbackDraft._id }),
        0,
      );
    } finally {
      if (connected) await mongoose.disconnect();
      connected = false;
    }
  },
);

test(
  "a 5,000 CREDIT debt records a 2,500 partial collection and the exact remaining balance",
  { timeout: 60_000 },
  async (t) => {
    if (!mongoUrl)
      return t.skip(
        "CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set",
      );
    await mongoose.connect(mongoUrl, {
      dbName: `${databaseName}_partial_5000`,
    });
    connected = true;
    try {
      await mongoose.connection.dropDatabase();
      await Promise.all([
        AuditLog.init(),
        Booking.init(),
        BookingLog.init(),
        DraftBooking.init(),
        PaymentTransaction.init(),
        PaymentMethod.init(),
        PaymentConfiguration.init(),
        PaymentProvider.init(),
        BankAccount.init(),
        User.init(),
      ]);
      await PaymentMethod.create({
        code: "CASH",
        nameAr: "نقدي",
        nameEn: "Cash",
        type: "cash",
        isActive: true,
      });
      const user = await createUser({ creditLimit: 5_000 });
      const draft = await createDraft({ user, amount: 5_000 });
      const request = await createCreditRequest({ user, draft, amount: 5_000 });
      const approval = await approveCreditService({
        transactionId: request._id,
        adminUserId: user._id,
      });

      await recordCreditCollectionService({
        creditTransactionId: request._id,
        amount: 2_500,
        paymentMethodCode: "CASH",
        idempotencyKey: "credit-5000-partial-2500",
        adminUserId: user._id,
      });

      const [creditTransaction, booking] = await Promise.all([
        PaymentTransaction.findById(request._id),
        Booking.findById(approval.booking._id),
      ]);
      assert.equal(creditTransaction.credit.reservation.amount, 2_500);
      assert.equal(booking.paidAmount, 2_500);
      assert.equal(booking.remainingAmount, 2_500);
      assert.equal(booking.paymentStatus, "partial");
    } finally {
      if (connected) await mongoose.disconnect();
      connected = false;
    }
  },
);

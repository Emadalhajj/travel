import fs from "fs";
import path from "path";

import {
  canCapturePaymentTransaction,
  canDecideCreditPaymentTransaction,
  canRecordCreditCashCollection,
} from "./AdminPaymentTransactionDetailsPage";
import {
  buildCreditBookingDetailFields,
  getCreditDebtStatusOptionLabel,
  getPaymentMethodLabel,
  getPaymentStatusOptionLabel,
  mapPaymentLookupOptions,
  resolvePaymentTransactionFilterUpdate,
} from "./AdminPaymentTransactionsPage";

const readSource = (fileName) =>
  fs.readFileSync(path.join(__dirname, fileName), "utf8");

test("payment transaction filters resolve EntityFilter functional updates", () => {
  const currentFilters = { search: "", status: "", page: 3, limit: 20 };

  expect(
    resolvePaymentTransactionFilterUpdate(currentFilters, (current) => ({
      ...current,
      status: "CAPTURED",
    })),
  ).toEqual({ ...currentFilters, status: "CAPTURED" });
  expect(
    resolvePaymentTransactionFilterUpdate(currentFilters, { search: "PAY-1" }),
  ).toEqual({ search: "PAY-1" });
});

test("financial-center scopes reset filters before fetching and expose a real loading boundary", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");

  expect(listSource).toContain('financialScope = ""');
  expect(listSource).toContain("scopeResetPending");
  expect(listSource).toContain("appliedScopeRef");
  expect(listSource).toContain("if (scopeResetPending) return;");
  expect(listSource).toContain("collectionOnly:");
  expect(listSource).toContain("show={listLoading || scopeResetPending}");
  expect(listSource).toMatch(/\.\.\.\(debtReportActive\s*\?\s*\{/);
});

test("booking details include customer, booking totals, travelers, services, and payments", () => {
  const fields = buildCreditBookingDetailFields(
    {
      booking: {
        bookingNumber: "BK-000123",
        bookingStatus: "confirmed",
        paymentStatus: "partial",
        customer: {
          name: "Customer",
          email: "customer@example.com",
          phone: "0500000000",
        },
        pricing: { total: 500, currency: "SAR" },
        paidAmount: 200,
        remainingAmount: 300,
        pilgrims: [{ firstNameAr: "محمد", lastNameAr: "أحمد" }],
        bookedServices: [{ type: "hotel", nameAr: "فندق مكة", quantity: 1 }],
        fulfillment: {
          status: "in_progress",
          currentStep: "BOOKING_CONFIRMED",
        },
      },
      payments: [
        {
          methodCode: "CREDIT",
          paymentReference: "PAY-123",
          status: "approved_pending_collection",
          amount: 500,
          currency: "SAR",
        },
      ],
    },
    true,
  );

  expect(fields.find(({ label }) => label === "رقم الحجز").value).toBe(
    "BK-000123",
  );
  expect(fields.find(({ label }) => label === "العميل").value).toBe("Customer");
  expect(
    fields.find(({ label }) => label === "المبلغ المتبقي").value,
  ).toContain("300");
  expect(fields.find(({ label }) => label === "عدد المسافرين").value).toContain(
    "محمد أحمد",
  );
  expect(
    fields.find(({ label }) => label === "الخدمات المحجوزة").value,
  ).toContain("فندق مكة");
  expect(fields.find(({ label }) => label === "مدفوعات الحجز").value).toContain(
    "PAY-123",
  );
});

test("debt report replaces the customer-account navigation with booking details", () => {
  const source = readSource("AdminPaymentTransactionsPage.jsx");

  expect(source).toContain(
    'tooltip={isArabic ? "تفاصيل الحجز" : "Booking details"}',
  );
  expect(source).toContain("apiGetBookingOperationsDetails(item.bookingId)");
  expect(source).not.toContain("openUserId=");
});

test("payment and credit debt status filters show localized labels while retaining backend values", () => {
  expect(getPaymentStatusOptionLabel("PENDING_VERIFICATION", true)).toBe(
    "بانتظار التحقق",
  );
  expect(getPaymentStatusOptionLabel("PENDING_VERIFICATION", false)).toBe(
    "Pending verification",
  );
  expect(getCreditDebtStatusOptionLabel("OVERDUE", true)).toBe("متأخرة السداد");
  expect(getCreditDebtStatusOptionLabel("OVERDUE", false)).toBe("Overdue");
});

test("transaction method labels are localized without changing backend payment codes", () => {
  expect(
    getPaymentMethodLabel({ paymentMethodCode: "BANK_TRANSFER" }, true),
  ).toBe("تحويل بنكي");
  expect(getPaymentMethodLabel({ paymentMethodCode: "CREDIT" }, false)).toBe(
    "Credit",
  );
  expect(getPaymentMethodLabel({ paymentMethodCode: "UNKNOWN" }, false)).toBe(
    "UNKNOWN",
  );
});

test("payment method and provider filters use lookup codes with localized labels", () => {
  expect(
    mapPaymentLookupOptions(
      [{ code: "CASH", nameAr: "نقدي", nameEn: "Cash" }],
      true,
    ),
  ).toEqual([{ value: "CASH", label: "نقدي" }]);
  expect(
    mapPaymentLookupOptions(
      [{ code: "STRIPE", nameAr: "سترايب", nameEn: "Stripe" }],
      false,
    ),
  ).toEqual([{ value: "STRIPE", label: "Stripe" }]);
  const source = readSource("AdminPaymentTransactionsPage.jsx");
  expect(source).toContain('type: "select"');
  expect(source).toContain(
    'placeholder: isArabic ? "رقم الحجز" : "Booking number"',
  );
});

test("long references use the existing copy control and a two-line safe wrap", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");
  const copySource = readSource("../../../Components/common/CopyableValue.jsx");

  expect(listSource).toContain("<CopyableValue");
  expect(listSource).toContain("compact");
  expect(listSource).toContain('dir="ltr"');
  expect(copySource).toContain("[-webkit-line-clamp:2]");
  expect(copySource).toContain("break-words");
});

test("transaction list places the exact time below the date", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");

  expect(listSource).toContain("formatTime(item.createdAt, { isArabic })");
  expect(listSource).toContain('className="d-flex flex-column"');
});

test("payment transactions use page-scoped filter layout without changing the shared filter", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");
  const stylesSource = readSource("../../../index.css");

  expect(listSource).toContain(
    'className="payment-transaction-filter rounded-full"',
  );
  expect(stylesSource).toContain(".payment-transaction-filter > div");
  expect(stylesSource).toContain(
    "grid-template-columns: repeat(7, minmax(0, 1fr)) auto",
  );
});

test("transaction details show full timestamps for creation and timeline events", () => {
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(detailsSource).toContain(
    "formatTime(transaction.createdAt, { isArabic })",
  );
  expect(detailsSource).toContain("formatTime(event.createdAt, { isArabic })");
  expect(detailsSource).toContain('className="d-flex flex-column text-muted"');
});

test("refund pending is listed and cannot offer another refund", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(listSource).toContain('"REFUND_PENDING"');
  expect(detailsSource).toContain(
    '"CAPTURED", "SUCCESS", "PAID_PENDING_BOOKING"',
  );
  expect(detailsSource).not.toMatch(/refund:[^\n]*REFUND_PENDING/);
});

test("ambiguous and active provider operations suppress financial actions", () => {
  const source = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(source).toContain('"CLAIMED"');
  expect(source).toContain('"PROVIDER_PENDING"');
  expect(source).toContain('"UNKNOWN"');
  expect(source).toContain("operationBlocked");
  expect(source).toContain("Automatic retry is blocked until reconciliation.");
});

test("cash awaiting approval can be confirmed, while credit cannot be captured as cash", () => {
  expect(
    canCapturePaymentTransaction({
      paymentMethodCode: "CASH",
      status: "PENDING_APPROVAL",
    }),
  ).toBe(true);
  expect(
    canCapturePaymentTransaction({
      paymentMethodCode: "CREDIT",
      status: "PENDING_APPROVAL",
    }),
  ).toBe(false);
  expect(
    canCapturePaymentTransaction({
      paymentMethodCode: "CASH",
      status: "CAPTURED",
      draftBooking: "draft-1",
    }),
  ).toBe(true);
  expect(
    canCapturePaymentTransaction({
      paymentMethodCode: "CASH",
      status: "CAPTURED",
      draftBooking: "draft-1",
      booking: "booking-1",
    }),
  ).toBe(false);
});

test("only an unexpired pending credit request exposes credit approval actions", () => {
  const now = new Date("2026-11-07T10:00:00.000Z").getTime();
  const pendingCredit = {
    paymentMethodCode: "CREDIT",
    status: "PENDING_APPROVAL",
    credit: {
      approvalStatus: "PENDING",
      approvalExpiresAt: "2026-11-08T10:00:00.000Z",
    },
  };

  expect(
    canDecideCreditPaymentTransaction({
      transaction: pendingCredit,
      canManageCredit: true,
      now,
    }),
  ).toBe(true);
  expect(
    canDecideCreditPaymentTransaction({
      transaction: {
        ...pendingCredit,
        credit: { ...pendingCredit.credit, approvalStatus: "APPROVED" },
      },
      canManageCredit: true,
      now,
    }),
  ).toBe(false);
  expect(
    canDecideCreditPaymentTransaction({
      transaction: {
        ...pendingCredit,
        credit: {
          ...pendingCredit.credit,
          approvalExpiresAt: "2026-11-06T10:00:00.000Z",
        },
      },
      canManageCredit: true,
      now,
    }),
  ).toBe(false);
  expect(
    canDecideCreditPaymentTransaction({
      transaction: pendingCredit,
      canManageCredit: false,
      now,
    }),
  ).toBe(false);
});

test("only an approved credit debt with a remaining balance permits a cash collection", () => {
  const approvedCredit = {
    paymentMethodCode: "CREDIT",
    status: "APPROVED_PENDING_COLLECTION",
    credit: { approvalStatus: "APPROVED" },
    booking: { remainingAmount: 275 },
  };

  expect(
    canRecordCreditCashCollection({
      transaction: approvedCredit,
      canManageCredit: true,
    }),
  ).toBe(true);
  expect(
    canRecordCreditCashCollection({
      transaction: { ...approvedCredit, booking: { remainingAmount: 0 } },
      canManageCredit: true,
    }),
  ).toBe(false);
  expect(
    canRecordCreditCashCollection({
      transaction: { ...approvedCredit, credit: { approvalStatus: "PENDING" } },
      canManageCredit: true,
    }),
  ).toBe(false);
  expect(
    canRecordCreditCashCollection({
      transaction: approvedCredit,
      canManageCredit: false,
    }),
  ).toBe(false);
  expect(
    canRecordCreditCashCollection({
      transaction: approvedCredit,
      operationBlocked: true,
      canManageCredit: true,
    }),
  ).toBe(false);
});

test("credit collection UI uses the protected endpoint, supports safe bank proof requests, and states its history limit", () => {
  const apiSource = readSource(
    "../../../services/api/admin/paymentTransactions.js",
  );
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(apiSource).toContain("/credit/collections");
  expect(apiSource).toContain("new FormData()");
  expect(apiSource).toContain("proofAttachments");
  expect(apiSource).toContain("creditDebtReport");
  expect(listSource).toContain("creditDebtSummary");
  expect(listSource).toContain("totalRemainingAmount");
  expect(listSource).toContain("totalRemainingByCurrency");
  expect(listSource).toContain("requestedPaymentMethod");
  expect(detailsSource).toContain('paymentMethodCode: "CASH"');
  expect(detailsSource).toContain('value: "BANK_TRANSFER"');
  expect(detailsSource).toContain("bankAccountId");
  expect(detailsSource).toContain("PENDING_PROOF");
  expect(detailsSource).toContain("Receipt or transfer proof (optional)");
  expect(detailsSource).toContain("idempotencyKey");
  expect(detailsSource).toContain("creditCollections?.hasMore");
  expect(detailsSource).toContain("latest 20 entries only");
  expect(detailsSource).toContain("PENDING_PROOF");
});

test("credit cancellation refunds expose an idempotent admin confirmation with an approved destination", () => {
  const apiSource = readSource(
    "../../../services/api/admin/paymentTransactions.js",
  );
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(apiSource).toContain("/credit/cancellation-refund/confirm");
  expect(detailsSource).toContain("Confirm cancellation refund");
  expect(detailsSource).toContain("Approved refund destination");
  expect(detailsSource).toContain("idempotencyKey");
  expect(detailsSource).toContain("Outgoing transfer reference");
});

test("credit decisions use the protected endpoints and preserve the confirmation and reason flows", () => {
  const apiSource = readSource(
    "../../../services/api/admin/paymentTransactions.js",
  );
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(apiSource).toContain("/credit/approve");
  expect(apiSource).toContain("/credit/reject");
  expect(detailsSource).toContain("<ConfirmDialog");
  expect(detailsSource).toContain("ACTIONS.APPROVE_CREDIT");
  expect(detailsSource).toContain("ACTIONS.REJECT_CREDIT");
  expect(detailsSource).toContain("creditTransactionReference");
  expect(detailsSource).toContain(
    "required: REQUIRED_REASON_ACTIONS.has(dialog)",
  );
  expect(detailsSource).toContain(
    "dispatch(fetchPaymentTransactions(filters)).unwrap()",
  );
});

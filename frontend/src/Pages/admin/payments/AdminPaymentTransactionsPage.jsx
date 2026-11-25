import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import ActionButton from "../../../Components/common/buttons/ActionButton";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import EntityFilter from "../../../Components/common/EntityFilter";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import PageHeader from "../../../Components/layout/PageHeader";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import CurrencyAmounts from "../../../Components/admin/reports/CurrencyAmounts";
import CopyableValue from "../../../Components/common/CopyableValue";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import {
  fetchPaymentTransactions,
  setPaymentTransactionFilters,
} from "../../../redux/payments/paymentTransactionSlice";
import { formatDate, formatTime } from "../../../Utils/dateUtils";
import { formatPrice } from "../../../Utils/roundPrice";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import { apiGetBookingOperationsDetails } from "../../../services/api/admin/operations";

export const resolvePaymentTransactionFilterUpdate = (
  currentFilters,
  update,
) => (typeof update === "function" ? update(currentFilters) : update);

const STATUS_VALUES = [
  "INITIATED",
  "PENDING",
  "PENDING_PROOF",
  "PENDING_APPROVAL",
  "PENDING_VERIFICATION",
  "PENDING_REVIEW",
  "PROCESSING",
  "AUTHORIZED",
  "CAPTURED",
  "SUCCESS",
  "PAID_PENDING_BOOKING",
  "APPROVED_PENDING_COLLECTION",
  "REFUND_PENDING",
  "FAILED",
  "REJECTED",
  "CANCELED",
  "EXPIRED",
  "REFUNDED",
  "PARTIALLY_REFUNDED",
];
const CREDIT_DEBT_STATUS_VALUES = [
  "CURRENT",
  "DUE_SOON",
  "GRACE",
  "OVERDUE",
  "SETTLED",
  "NO_DUE_DATE",
];

const PAYMENT_STATUS_LABELS = {
  INITIATED: ["بدأت العملية", "Initiated"],
  PENDING: ["بانتظار الدفع", "Pending"],
  PENDING_PROOF: ["بانتظار إثبات الدفع", "Pending proof"],
  PENDING_APPROVAL: ["بانتظار الموافقة", "Pending approval"],
  PENDING_VERIFICATION: ["بانتظار التحقق", "Pending verification"],
  PENDING_REVIEW: ["بانتظار المراجعة", "Pending review"],
  PROCESSING: ["قيد المعالجة", "Processing"],
  AUTHORIZED: ["مصرح بها", "Authorized"],
  CAPTURED: ["تم التحصيل", "Captured"],
  SUCCESS: ["ناجحة", "Success"],
  PAID_PENDING_BOOKING: ["مدفوع بانتظار الحجز", "Paid, pending booking"],
  APPROVED_PENDING_COLLECTION: [
    "معتمد بانتظار التحصيل",
    "Approved, pending collection",
  ],
  REFUND_PENDING: ["الاسترداد قيد المعالجة", "Refund pending"],
  FAILED: ["فشل الدفع", "Payment failed"],
  REJECTED: ["مرفوضة", "Rejected"],
  CANCELED: ["ملغاة", "Canceled"],
  EXPIRED: ["منتهية", "Expired"],
  REFUNDED: ["مسترد", "Refunded"],
  PARTIALLY_REFUNDED: ["مسترد جزئيًا", "Partially refunded"],
};

const CREDIT_DEBT_STATUS_LABELS = {
  CURRENT: ["سارية", "Current"],
  DUE_SOON: ["قريبة الاستحقاق", "Due soon"],
  GRACE: ["فترة سماح", "Grace period"],
  OVERDUE: ["متأخرة السداد", "Overdue"],
  SETTLED: ["مسددة", "Settled"],
  NO_DUE_DATE: ["بلا تاريخ استحقاق", "No due date"],
};

const PAYMENT_METHOD_LABELS = {
  CASH: ["نقدي", "Cash"],
  BANK_TRANSFER: ["تحويل بنكي", "Bank transfer"],
  CREDIT: ["دفع آجل", "Credit"],
  ADVANCE_BALANCE: ["رصيد مقدم", "Advance balance"],
};
const EMPTY_LOOKUP = [];

export const getPaymentStatusOptionLabel = (status, isArabic) =>
  PAYMENT_STATUS_LABELS[status]?.[isArabic ? 0 : 1] || status;

export const getCreditDebtStatusOptionLabel = (status, isArabic) =>
  CREDIT_DEBT_STATUS_LABELS[status]?.[isArabic ? 0 : 1] || status;

export const mapPaymentLookupOptions = (items, isArabic) =>
  items.map((item) => ({
    value: item.code,
    label: (isArabic ? item.nameAr : item.nameEn) || item.code,
  }));

export const getPaymentMethodLabel = (item, isArabic) => {
  const code = String(item?.paymentMethodCode || "").toUpperCase();
  return (
    (isArabic ? item?.paymentMethodNameAr : item?.paymentMethodNameEn) ||
    PAYMENT_METHOD_LABELS[code]?.[isArabic ? 0 : 1] ||
    code ||
    "—"
  );
};

export const buildCreditBookingDetailFields = (
  { booking = {}, payments = [] },
  isArabic,
) => {
  const currency = booking.pricing?.currency || "SAR";
  const customerName =
    booking.customer?.name ||
    [booking.customer?.firstName, booking.customer?.lastName]
      .filter(Boolean)
      .join(" ") ||
    "—";
  const travelers = (booking.pilgrims || [])
    .map((traveler) =>
      isArabic
        ? [traveler.firstNameAr, traveler.secondNameAr, traveler.lastNameAr]
            .filter(Boolean)
            .join(" ")
        : [traveler.firstNameEn, traveler.secondNameEn, traveler.lastNameEn]
            .filter(Boolean)
            .join(" "),
    )
    .filter(Boolean);
  const services = (booking.bookedServices || []).map((service) => {
    const name = isArabic
      ? service.nameAr || service.nameEn
      : service.nameEn || service.nameAr;
    return [
      name || service.type,
      service.quantity ? `× ${service.quantity}` : "",
      service.status,
    ]
      .filter(Boolean)
      .join(" · ");
  });
  const paymentDetails = payments.map((payment) =>
    [
      payment.paymentMethodNameAr || payment.methodNameAr || payment.methodCode,
      payment.paymentReference ||
        payment.transferReference ||
        payment.providerReference,
      payment.status,
      formatPrice(payment.amount, payment.currency || currency),
    ]
      .filter(Boolean)
      .join(" · "),
  );

  return [
    {
      label: isArabic ? "رقم الحجز" : "Booking number",
      value: booking.bookingNumber || "—",
    },
    { label: isArabic ? "العميل" : "Customer", value: customerName },
    {
      label: isArabic ? "البريد الإلكتروني" : "Email",
      value: booking.customer?.email || "—",
    },
    {
      label: isArabic ? "رقم الهاتف" : "Phone",
      value: booking.customer?.phone || "—",
    },
    {
      label: isArabic ? "الجنسية" : "Nationality",
      value: booking.customer?.nationality || "—",
    },
    {
      label: isArabic ? "حالة الحجز" : "Booking status",
      value: booking.bookingStatus || "—",
    },
    {
      label: isArabic ? "حالة الدفع" : "Payment status",
      value: booking.paymentStatus || "—",
    },
    {
      label: isArabic ? "طريقة الدفع" : "Payment method",
      value: booking.paymentMethod || "—",
    },
    {
      label: isArabic ? "البرنامج" : "Program",
      value: isArabic
        ? booking.program?.nameAr || booking.program?.nameEn || "—"
        : booking.program?.nameEn || booking.program?.nameAr || "—",
    },
    {
      label: isArabic ? "الإجمالي" : "Total",
      value: formatPrice(
        booking.pricing?.totalPrice ?? booking.pricing?.total ?? 0,
        currency,
      ),
    },
    {
      label: isArabic ? "المبلغ المدفوع" : "Paid amount",
      value: formatPrice(booking.paidAmount || 0, currency),
    },
    {
      label: isArabic ? "المبلغ المتبقي" : "Remaining amount",
      value: formatPrice(booking.remainingAmount || 0, currency),
    },
    {
      label: isArabic ? "عدد المسافرين" : "Travelers",
      value: travelers.length
        ? `${travelers.length} · ${travelers.join("، ")}`
        : "—",
    },
    {
      label: isArabic ? "الخدمات المحجوزة" : "Booked services",
      value: services.length ? services.join("\n") : "—",
    },
    {
      label: isArabic ? "حالة تنفيذ الخدمة" : "Fulfillment status",
      value: booking.fulfillment?.status || "—",
    },
    {
      label: isArabic ? "خطوة التنفيذ الحالية" : "Current fulfillment step",
      value: booking.fulfillment?.currentStep || "—",
    },
    {
      label: isArabic ? "مدفوعات الحجز" : "Booking payments",
      value: paymentDetails.length ? paymentDetails.join("\n") : "—",
    },
  ];
};

export default function AdminPaymentTransactionsPage({ financialScope = "" }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const { items, pagination, filters, creditDebtSummary, listLoading, error } =
    useSelector((state) => state.paymentTransactions);
  const [bookingDetails, setBookingDetails] = useState(null);
  const { lookups, loadLookup } = useAdminLookups();

  useEffect(() => {
    void loadLookup("paymentMethod").catch(() => {});
    void loadLookup("paymentProvider").catch(() => {});
  }, [loadLookup]);

  const debtReportRequested = searchParams.get("creditDebtReport") === "1";
  const requestedStatus = String(searchParams.get("status") || "")
    .trim()
    .toUpperCase();
  const requestedPaymentMethod = String(
    searchParams.get("paymentMethodCode") || "",
  )
    .trim()
    .toUpperCase();
  const requestedDebtStatus = String(searchParams.get("creditDebtStatus") || "")
    .trim()
    .toUpperCase();
  const requestedCollectionOnly = searchParams.get("collectionOnly") === "1";
  const financialCenterTab = String(searchParams.get("tab") || "").trim();
  const scopeKey = [
    financialScope,
    requestedStatus,
    requestedPaymentMethod,
    requestedDebtStatus,
    requestedCollectionOnly ? "1" : "0",
  ].join(":");
  const appliedScopeRef = useRef("");
  const scopeResetPending = Boolean(
    financialScope && appliedScopeRef.current !== scopeKey,
  );
  const debtReportActive = Boolean(
    financialScope === "debts" ||
    filters.creditDebtReport ||
    filters.creditDebtStatus,
  );

  useEffect(() => {
    if (financialScope) {
      if (appliedScopeRef.current === scopeKey) return;
      appliedScopeRef.current = scopeKey;
      dispatch(
        setPaymentTransactionFilters({
          page: 1,
          limit: 20,
          search: "",
          bookingNumber: "",
          status: financialScope !== "debts" ? requestedStatus : "",
          paymentMethodCode:
            financialScope !== "debts" ? requestedPaymentMethod : "",
          providerCode: "",
          dateFrom: "",
          dateTo: "",
          creditDebtStatus:
            financialScope === "debts" ? requestedDebtStatus : "",
          creditDebtReport: financialScope === "debts",
          collectionOnly:
            financialScope === "collections" && requestedCollectionOnly,
        }),
      );
      return;
    }
    if (financialCenterTab) {
      dispatch(
        setPaymentTransactionFilters({
          creditDebtReport: debtReportRequested,
          creditDebtStatus: "",
          bookingNumber: "",
          status: requestedStatus,
          paymentMethodCode: requestedPaymentMethod,
          page: 1,
        }),
      );
      return;
    }
    if (debtReportRequested) {
      dispatch(
        setPaymentTransactionFilters({ creditDebtReport: true, page: 1 }),
      );
    }
    if (requestedStatus) {
      dispatch(
        setPaymentTransactionFilters({ status: requestedStatus, page: 1 }),
      );
    }
    if (requestedPaymentMethod) {
      dispatch(
        setPaymentTransactionFilters({
          paymentMethodCode: requestedPaymentMethod,
          page: 1,
        }),
      );
    }
  }, [
    debtReportRequested,
    dispatch,
    financialCenterTab,
    financialScope,
    requestedCollectionOnly,
    requestedDebtStatus,
    requestedPaymentMethod,
    requestedStatus,
    scopeKey,
  ]);

  useEffect(() => {
    if (scopeResetPending) return;
    dispatch(fetchPaymentTransactions(filters));
  }, [dispatch, filters, scopeResetPending]);

  const updateFilters = (nextFilters) => {
    const resolvedFilters = resolvePaymentTransactionFilterUpdate(
      filters,
      nextFilters,
    );
    dispatch(
      setPaymentTransactionFilters({
        ...resolvedFilters,
        creditDebtReport:
          filters.creditDebtReport || Boolean(resolvedFilters.creditDebtStatus),
        page: 1,
        limit: filters.limit,
      }),
    );
  };

  const setPage = (page) => {
    dispatch(setPaymentTransactionFilters({ page }));
  };

  const setLimit = (limit) => {
    dispatch(setPaymentTransactionFilters({ page: 1, limit }));
  };

  const openBookingDetails = useCallback(
    async (item) => {
      setBookingDetails({
        bookingNumber: item.bookingNumber || "",
        loading: true,
        booking: null,
        payments: [],
        error: "",
      });
      try {
        const response = await apiGetBookingOperationsDetails(item.bookingId);
        const data = response.data?.data || {};
        setBookingDetails({
          bookingNumber:
            data.booking?.bookingNumber || item.bookingNumber || "",
          loading: false,
          booking: data.booking || null,
          payments: data.payments || [],
          error: "",
        });
      } catch (requestError) {
        setBookingDetails({
          bookingNumber: item.bookingNumber || "",
          loading: false,
          booking: null,
          payments: [],
          error:
            requestError.response?.data?.message ||
            requestError.message ||
            (isArabic
              ? "تعذر تحميل تفاصيل الحجز"
              : "Unable to load booking details"),
        });
      }
    },
    [isArabic],
  );

  const bookingDetailFields = bookingDetails?.loading
    ? [
        {
          label: isArabic ? "التفاصيل" : "Details",
          value: isArabic
            ? "جارٍ تحميل تفاصيل الحجز..."
            : "Loading booking details...",
        },
      ]
    : bookingDetails?.error
      ? [
          {
            label: isArabic ? "تعذر تحميل التفاصيل" : "Unable to load details",
            value: bookingDetails.error,
          },
        ]
      : bookingDetails?.booking
        ? buildCreditBookingDetailFields(bookingDetails, isArabic)
        : [];

  const filterConfig = useMemo(() => {
    return {
      search: {
        col: 3,
        placeholder: isArabic
          ? "مرجع الدفع أو التحويل"
          : "Payment or transfer reference",
      },
      bookingNumber: {
        col: 2,
        placeholder: isArabic ? "رقم الحجز" : "Booking number",
      },
      status: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "الحالة" : "Status",
        options: STATUS_VALUES.map((status) => ({
          value: status,
          label: getPaymentStatusOptionLabel(status, isArabic),
        })),
      },
      paymentMethodCode: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "طريقة الدفع" : "Payment method",
        options: mapPaymentLookupOptions(
          lookups.paymentMethod || EMPTY_LOOKUP,
          isArabic,
        ),
      },
      providerCode: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "المزود" : "Provider",
        options: mapPaymentLookupOptions(
          lookups.paymentProvider || EMPTY_LOOKUP,
          isArabic,
        ),
      },
      dateFrom: {
        type: "date",
        col: 2,
        placeholder: isArabic ? "من تاريخ" : "From date",
      },
      dateTo: {
        type: "date",
        col: 2,
        placeholder: isArabic ? "إلى تاريخ" : "To date",
      },
      ...(debtReportActive
        ? {
            creditDebtStatus: {
              type: "select",
              col: 2,
              placeholder: isArabic
                ? "حالة مديونية CREDIT"
                : "Credit debt status",
              options: CREDIT_DEBT_STATUS_VALUES.map((status) => ({
                value: status,
                label: getCreditDebtStatusOptionLabel(status, isArabic),
              })),
            },
          }
        : {}),
    };
  }, [
    debtReportActive,
    isArabic,
    lookups.paymentMethod,
    lookups.paymentProvider,
  ]);

  const columns = useMemo(
    () => [
      {
        header: isArabic ? "المرجع" : "Reference",
        wrap: true,
        width: "16rem",
        render: (item) => {
          const reference =
            item.displayReference ||
            item.paymentReference ||
            item.providerReference ||
            item.transferReference ||
            "";
          return reference ? (
            <CopyableValue
              compact
              label={isArabic ? "نسخ المرجع" : "Copy reference"}
              value={reference}
              isArabic={isArabic}
              dir="ltr"
            />
          ) : (
            "—"
          );
        },
        excelValue: (item) =>
          item.displayReference ||
          item.paymentReference ||
          item.providerReference ||
          item.transferReference ||
          "",
        pdfValue: (item) =>
          item.displayReference ||
          item.paymentReference ||
          item.providerReference ||
          item.transferReference ||
          "—",
        pdfRepeat: true,
      },
      {
        header: isArabic ? "الحجز" : "Booking",
        render: (item) => item.bookingNumber || "—",
      },
      ...(debtReportActive
        ? [
            {
              header: isArabic ? "العميل" : "Customer",
              render: (item) => item.customerName || item.customerEmail || "—",
            },
          ]
        : []),
      {
        header: isArabic ? "الطريقة" : "Method",
        render: (item) => getPaymentMethodLabel(item, isArabic),
      },
      {
        header: isArabic ? "الغرض" : "Purpose",
        render: (item) => {
          const purpose = String(
            item.purpose || "BOOKING_PAYMENT",
          ).toUpperCase();
          if (purpose === "ADVANCE_TOP_UP")
            return isArabic ? "شحن رصيد مقدم" : "Advance top-up";
          if (purpose === "ADVANCE_WITHDRAWAL")
            return isArabic ? "سحب/استرداد رصيد" : "Advance withdrawal/refund";
          return isArabic ? "دفع حجز" : "Booking payment";
        },
      },
      {
        header: isArabic ? "المزود" : "Provider",
        render: (item) => item.providerCode || "—",
      },
      {
        header: isArabic ? "المبلغ" : "Amount",
        render: (item) => formatPrice(item.amount, item.currency || "SAR"),
        excelValue: (item) => item.amount ?? 0,
        pdfValue: (item) => item.amount ?? 0,
        excelType: "number",
      },
      {
        header: isArabic ? "العملة" : "Currency",
        accessor: "currency",
      },
      {
        header: isArabic ? "الحالة" : "Status",
        render: (item) => (
          <StatusBadge
            value={String(item.status || "").toLowerCase()}
            type="payment"
            isArabic={isArabic}
          />
        ),
        pdfValue: (item) => item.status || "—",
        excelValue: (item) => item.status || "—",
      },
      {
        header: isArabic ? "التاريخ" : "Date",
        render: (item) => (
          <time dateTime={item.createdAt} className="d-flex flex-column">
            <span>{formatDate(item.createdAt, { isArabic })}</span>
            <small className="text-muted">
              {formatTime(item.createdAt, { isArabic })}
            </small>
          </time>
        ),
        excelAccessor: "createdAt",
        excelType: "date",
      },
      ...(debtReportActive
        ? [
            {
              header: isArabic ? "الاستحقاق" : "Due date",
              render: (item) =>
                item.creditDebt?.dueDate
                  ? formatDate(item.creditDebt.dueDate, { isArabic })
                  : "—",
            },
            {
              header: isArabic ? "المتبقي" : "Outstanding",
              render: (item) =>
                formatPrice(
                  item.creditDebt?.remainingAmount || 0,
                  item.currency || "SAR",
                ),
            },
            {
              header: isArabic ? "حالة المديونية" : "Debt status",
              render: (item) => (
                <StatusBadge
                  value={String(item.creditDebt?.status || "").toLowerCase()}
                  type="payment"
                  isArabic={isArabic}
                />
              ),
            },
          ]
        : []),
      {
        header: isArabic ? "الإجراءات" : "Actions",
        exportable: false,
        render: (item) => (
          <div className="d-flex flex-wrap gap-1">
            <ActionButton
              action="view"
              label={isArabic ? "المعاملة" : "Transaction"}
              tooltip={isArabic ? "فتح المعاملة" : "Open transaction"}
              onClick={() =>
                navigate(
                  `/admin/payments/payment-transactions/${item.transactionId}`,
                )
              }
            />
            {debtReportActive && item.bookingId && (
              <ActionButton
                action="view"
                label={isArabic ? "الحجز" : "Booking"}
                tooltip={isArabic ? "فتح الحجز" : "Open booking"}
                onClick={() =>
                  navigate(`/admin/operations/bookings/${item.bookingId}`)
                }
              />
            )}
            {debtReportActive && item.bookingId && (
              <ActionButton
                action="view"
                tooltip={isArabic ? "تفاصيل الحجز" : "Booking details"}
                onClick={() => openBookingDetails(item)}
              />
            )}
          </div>
        ),
      },
    ],
    [debtReportActive, isArabic, navigate, openBookingDetails],
  );

  return (
    <div
      className="container-fluid position-relative py-4"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <PageHeader
        titleAr={
          debtReportActive ? "تقرير مديونيات الدفع الآجل" : "معاملات الدفع"
        }
        titleEn={
          debtReportActive ? "Pay-Later Debt Report" : "Payment Transactions"
        }
        subtitleAr={
          debtReportActive
            ? "إجماليات المستحقات والتحصيلات والمتبقي محسوبة من كامل نتائج البحث قبل التقسيم إلى صفحات."
            : "متابعة معاملات الدفع وحالاتها ومراجعها دون عرض بيانات المزود الحساسة."
        }
        subtitleEn={
          debtReportActive
            ? "Debt, collection, and outstanding totals are calculated from the full filtered result before pagination."
            : "Review payment transactions, statuses, and references without exposing provider-sensitive data."
        }
        actions={
          <AdminPageActions>
            {debtReportActive && (
              <ActionButton
                action="back"
                label={isArabic ? "كل المعاملات" : "All transactions"}
                onClick={() => {
                  dispatch(
                    setPaymentTransactionFilters({
                      creditDebtReport: false,
                      creditDebtStatus: "",
                      page: 1,
                    }),
                  );
                  navigate("/admin/payments/payment-transactions");
                }}
              />
            )}
            <ActionButton
              action="apply"
              label={isArabic ? "تحديث" : "Refresh"}
              onClick={() => dispatch(fetchPaymentTransactions(filters))}
            />
            <ExportTableButtons
              data={items}
              columns={columns}
              fileName="payment-transactions"
              lang={lang}
              title={isArabic ? "معاملات الدفع" : "Payment Transactions"}
            />
          </AdminPageActions>
        }
      />

      <EntityFilter
        filters={filters}
        setFilters={updateFilters}
        config={filterConfig}
        className="payment-transaction-filter rounded-full"
      />

      {debtReportActive && creditDebtSummary && (
        <section
          className="row g-3 mb-4"
          aria-label={isArabic ? "ملخص المديونيات" : "Debt summary"}
        >
          {[
            [
              isArabic ? "إجمالي المديونيات" : "Total debt",
              creditDebtSummary.totalDebtAmount,
              false,
              creditDebtSummary.totalDebtByCurrency,
            ],
            [
              isArabic ? "المبالغ المحصلة" : "Collected",
              creditDebtSummary.totalCollectedAmount,
              false,
              creditDebtSummary.totalCollectedByCurrency,
            ],
            [
              isArabic ? "المبلغ المتبقي" : "Outstanding",
              creditDebtSummary.totalRemainingAmount,
              false,
              creditDebtSummary.totalRemainingByCurrency,
            ],
            [
              isArabic ? "المتأخرات" : "Overdue",
              creditDebtSummary.statusCounts?.OVERDUE || 0,
              true,
            ],
          ].map(([label, value, isCount, currencyValues]) => (
            <div className="col-12 col-sm-6 col-xl-3" key={label}>
              <div className="h-100 rounded-3 border bg-white p-3 shadow-sm">
                <p className="mb-1 small text-muted">{label}</p>
                <p className="mb-0 h5 fw-bold">
                  {isCount ? (
                    value
                  ) : (
                    <CurrencyAmounts values={currencyValues} />
                  )}
                </p>
              </div>
            </div>
          ))}
        </section>
      )}

      <LoadingOverlay
        show={listLoading || scopeResetPending}
        text={isArabic ? "جاري تحميل المعاملات..." : "Loading transactions..."}
      />
      <ErrorOverlay
        show={!scopeResetPending && !listLoading && Boolean(error)}
        message={error}
      />

      {!scopeResetPending && !listLoading && !error && (
        <UniversalTable
          columns={columns}
          data={items}
          lang={lang}
          emptyMessage={
            isArabic ? "لا توجد معاملات دفع" : "No payment transactions"
          }
        />
      )}

      {!scopeResetPending && !listLoading && !error && pagination && (
        <div className="mt-4">
          <PaginationComponent
            total={pagination.total || 0}
            page={pagination.page || filters.page || 1}
            limit={pagination.limit || filters.limit || 20}
            totalPages={pagination.totalPages || 0}
            onPageChange={setPage}
            onLimitChange={setLimit}
          />
        </div>
      )}

      <EntityDetailsModal
        show={Boolean(bookingDetails)}
        onHide={() => setBookingDetails(null)}
        title={
          bookingDetails?.bookingNumber
            ? `${isArabic ? "تفاصيل الحجز" : "Booking details"} · ${bookingDetails.bookingNumber}`
            : isArabic
              ? "تفاصيل الحجز"
              : "Booking details"
        }
        fields={bookingDetailFields}
      />
    </div>
  );
}

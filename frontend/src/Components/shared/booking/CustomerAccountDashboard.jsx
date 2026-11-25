import { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import {
  CalendarDays,
  ChartNoAxesCombined,
  CircleDollarSign,
  CreditCard,
  FileClock,
  WalletCards,
} from "lucide-react";

import ActionButton from "../../common/buttons/ActionButton";
import EntityDetailsModal from "../../common/cards/EntityDetailsModal";
import UniversalCardsContainer from "../../common/cards/UniversalCardsContainer";
import UniversalTable from "../../common/tables/UniversalTable";
import ReportKpiCard from "../../admin/reports/ReportKpiCard";
import CurrencyAmounts from "../../admin/reports/CurrencyAmounts";
import StatusBadge from "../common/StatusBadge";
import { formatDate } from "../../../Utils/dateUtils";
import { apiGetCustomerDashboard } from "../../../services/api/public/customerDashboard";
import { apiGetPaymentStatus } from "../../../services/api/public/paymentApi";

const dashboardResponseCache = new Map();
const dashboardInFlightRequests = new Map();
const DASHBOARD_CACHE_TTL_MS = 30_000;

const createDefaultFilters = () => {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 89);
  return {
    fromDate: toDateInput(start),
    toDate: toDateInput(end),
    status: "",
    serviceType: "",
    operationType: "",
  };
};

const toDateInput = (date) => {
  const localDate = new Date(
    date.getTime() - date.getTimezoneOffset() * 60_000,
  );
  return localDate.toISOString().slice(0, 10);
};

const statusLabels = {
  pending: { ar: "قيد الانتظار", en: "Pending" },
  confirmed: { ar: "مؤكد", en: "Confirmed" },
  completed: { ar: "مكتمل", en: "Completed" },
  cancelled: { ar: "ملغي", en: "Cancelled" },
  draft: { ar: "مسودة", en: "Draft" },
  pending_review: { ar: "قيد المراجعة", en: "In review" },
  captured: { ar: "تم الدفع", en: "Paid" },
  success: { ar: "ناجح", en: "Successful" },
  pending_proof: { ar: "بانتظار الإثبات", en: "Proof required" },
  pending_verification: { ar: "قيد التحقق", en: "Under review" },
  approved_pending_collection: { ar: "مديونية قائمة", en: "Outstanding debt" },
  posted: { ar: "مسجلة", en: "Posted" },
};

const serviceLabels = {
  FLIGHT: { ar: "رحلة جوية", en: "Flight" },
  TRIP: { ar: "رحلة", en: "Trip" },
  HOTEL: { ar: "فندق", en: "Hotel" },
  ACCOMMODATION: { ar: "إقامة", en: "Accommodation" },
  TRANSPORT: { ar: "نقل", en: "Transport" },
  VISA: { ar: "تأشيرة", en: "Visa" },
  ZIYARAT: { ar: "زيارة", en: "Visit" },
  EXTRA_SERVICE: { ar: "خدمة إضافية", en: "Extra service" },
};

const productTypeLabels = {
  umrah_package: { ar: "برنامج عمرة كامل", en: "Umrah package" },
  hotel_only: { ar: "حجز فندق", en: "Hotel only" },
  visa_only: { ar: "تأشيرة فقط", en: "Visa only" },
  transport_only: { ar: "نقل فقط", en: "Transport only" },
  custom: { ar: "حجز مخصص", en: "Custom booking" },
  ready_package: { ar: "برنامج جاهز", en: "Ready package" },
  custom_package: { ar: "باقة مخصصة", en: "Custom package" },
  service: { ar: "خدمة", en: "Service" },
  other: { ar: "أخرى", en: "Other" },
};

const operationLabels = {
  payment: { ar: "دفعة حجز", en: "Booking payment" },
  collection: { ar: "تحصيل مديونية", en: "Debt collection" },
  refund: { ar: "استرداد", en: "Refund" },
  top_up: { ar: "شحن رصيد", en: "Balance top-up" },
  credit: { ar: "ائتمان", en: "Credit" },
  advance: { ar: "حركة رصيد مقدم", en: "Advance-balance movement" },
};

const toneByStatus = {
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  pending_review: "border-amber-200 bg-amber-50 text-amber-800",
  pending_proof: "border-amber-200 bg-amber-50 text-amber-800",
  pending_verification: "border-amber-200 bg-amber-50 text-amber-800",
  confirmed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  captured: "border-emerald-200 bg-emerald-50 text-emerald-800",
  success: "border-emerald-200 bg-emerald-50 text-emerald-800",
  cancelled: "border-rose-200 bg-rose-50 text-rose-800",
  refunded: "border-blue-200 bg-blue-50 text-blue-800",
};

const labelFor = (value, labels, isArabic) =>
  labels[String(value || "").toLowerCase()]?.[isArabic ? "ar" : "en"] ||
  labels[String(value || "").toUpperCase()]?.[isArabic ? "ar" : "en"] ||
  value ||
  "—";

const toAmountValues = (rows = [], key) =>
  rows.map((row) => ({
    currency: row.currency,
    amount: Number(row[key]) || 0,
  }));

export default function CustomerAccountDashboard({
  view = "bookings",
  onNavigate,
}) {
  const { i18n } = useTranslation();
  const isArabic = i18n.language?.startsWith("ar");
  const accountId = useSelector((state) => {
    const currentUser =
      state.auth?.currentUser?.user || state.auth?.currentUser;
    return String(currentUser?._id || currentUser?.id || "");
  });
  const [filters, setFilters] = useState(createDefaultFilters);
  const [appliedFilters, setAppliedFilters] = useState(createDefaultFilters);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedOperation, setSelectedOperation] = useState(null);
  const [operationDetails, setOperationDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const detailRequests = useRef(new Map());

  useEffect(() => {
    let active = true;
    const requestKey = JSON.stringify([accountId, appliedFilters]);
    const cached = dashboardResponseCache.get(requestKey);
    if (cached && Date.now() - cached.createdAt < DASHBOARD_CACHE_TTL_MS) {
      setDashboard(cached.data);
      setLoading(false);
      setError("");
      return () => {
        active = false;
      };
    }
    setLoading(true);
    setError("");
    let request = dashboardInFlightRequests.get(requestKey);
    if (!request) {
      request = apiGetCustomerDashboard(appliedFilters);
      dashboardInFlightRequests.set(requestKey, request);
      request.then(
        () => dashboardInFlightRequests.delete(requestKey),
        () => dashboardInFlightRequests.delete(requestKey),
      );
    }
    request
      .then((response) => {
        const data = response?.data || null;
        dashboardResponseCache.set(requestKey, { data, createdAt: Date.now() });
        if (active) setDashboard(data);
      })
      .catch((requestError) => {
        if (active)
          setError(
            requestError?.response?.data?.message ||
              requestError?.message ||
              (isArabic
                ? "تعذر تحميل لوحة الحساب"
                : "Unable to load account dashboard"),
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, appliedFilters, isArabic]);

  const bookingAmountRows = dashboard?.bookings?.amountsByCurrency || [];
  const financeRows = dashboard?.finance?.byCurrency || [];
  const advanceRows = dashboard?.advanceBalances || [];
  const debtRows = dashboard?.credit?.debtsByCurrency || [];
  const creditAccount = dashboard?.credit?.account;
  const currencyRows = financeRows;

  const handleApply = () => setAppliedFilters({ ...filters });
  const handleReset = () => {
    const defaults = createDefaultFilters();
    setFilters(defaults);
    setAppliedFilters(defaults);
  };

  const openOperation = async (operation) => {
    setSelectedOperation(operation);
    setOperationDetails(null);
    if (!operation.transactionId) {
      setOperationDetails(operation);
      return;
    }
    const transactionId = String(operation.transactionId);
    if (detailRequests.current.has(transactionId)) {
      setDetailsLoading(true);
      try {
        setOperationDetails(await detailRequests.current.get(transactionId));
      } finally {
        setDetailsLoading(false);
      }
      return;
    }
    const request = apiGetPaymentStatus(transactionId)
      .then((response) => response?.data || response)
      .then((details) => {
        detailRequests.current.set(transactionId, Promise.resolve(details));
        return details;
      })
      .catch((requestError) => ({
        ...operation,
        detailError:
          requestError?.response?.data?.message || requestError?.message,
      }));
    detailRequests.current.set(transactionId, request);
    setDetailsLoading(true);
    try {
      setOperationDetails(await request);
    } finally {
      setDetailsLoading(false);
    }
  };

  const activityColumns = [
    {
      header: isArabic ? "العملية" : "Operation",
      render: (row) => labelFor(row.type, operationLabels, isArabic),
    },
    {
      header: isArabic ? "الحالة" : "Status",
      render: (row) => (
        <StatusBadge
          value={row.status || "pending"}
          type="payment"
          isArabic={isArabic}
        />
      ),
    },
    {
      header: isArabic ? "المبلغ" : "Amount",
      render: (row) => (
        <span dir="ltr">
          {formatAmount(row.amount, row.currency, isArabic)}
        </span>
      ),
    },
    {
      header: isArabic ? "التاريخ" : "Date",
      render: (row) => formatDate(row.updatedAt || row.createdAt, { isArabic }),
    },
    {
      header: isArabic ? "الإجراءات" : "Actions",
      exportable: false,
      render: (row) => (
        <div className="flex justify-center gap-1">
          <ActionButton
            action="view"
            size="sm"
            tooltip={isArabic ? "تفاصيل العملية" : "Operation details"}
            onClick={() => openOperation(row)}
          />
          {row.transactionId && (
            <ActionButton
              action="open"
              size="sm"
              tooltip={isArabic ? "فتح المعاملة" : "Open transaction"}
              onClick={() => {
                const targetId =
                  row.draftBookingId || row.bookingId || row.transactionId;
                onNavigate?.(
                  `/booking/payment/${encodeURIComponent(targetId)}/result?transactionId=${encodeURIComponent(row.transactionId)}&existingPayment=true`,
                );
              }}
            />
          )}
          {row.bookingId && (
            <ActionButton
              action="manage"
              size="sm"
              tooltip={isArabic ? "فتح الحجز" : "Open booking"}
              onClick={() => onNavigate?.(`/booking/${row.bookingId}`)}
            />
          )}
        </div>
      ),
    },
  ];

  const recentItems =
    view === "drafts"
      ? dashboard?.drafts?.recent || []
      : dashboard?.bookings?.recent || [];
  const operationFields = selectedOperation
    ? [
        {
          label: isArabic ? "نوع العملية" : "Operation type",
          value: labelFor(
            operationDetails?.type || selectedOperation.type,
            operationLabels,
            isArabic,
          ),
        },
        {
          label: isArabic ? "الحالة" : "Status",
          value: labelFor(
            operationDetails?.status || selectedOperation.status,
            statusLabels,
            isArabic,
          ),
        },
        {
          label: isArabic ? "المبلغ" : "Amount",
          value: formatAmount(
            operationDetails?.amount ?? selectedOperation.amount,
            operationDetails?.currency || selectedOperation.currency,
            isArabic,
          ),
        },
        {
          label: isArabic ? "طريقة الدفع" : "Payment method",
          value:
            operationDetails?.paymentMethodCode ||
            selectedOperation.paymentMethodCode,
        },
        {
          label: isArabic ? "المرجع" : "Reference",
          value:
            operationDetails?.transferReference ||
            operationDetails?.paymentReference ||
            selectedOperation.paymentReference,
        },
        {
          label: isArabic ? "تاريخ التحديث" : "Updated",
          value: formatDate(
            operationDetails?.updatedAt ||
              selectedOperation.updatedAt ||
              selectedOperation.createdAt,
            { isArabic },
          ),
        },
        ...(operationDetails?.detailError
          ? [
              {
                label: isArabic ? "ملاحظة" : "Notice",
                value: operationDetails.detailError,
              },
            ]
          : []),
        ...(operationDetails?.bookingId || selectedOperation.bookingId
          ? [
              {
                label: isArabic ? "رقم الحجز" : "Booking",
                value:
                  operationDetails?.bookingId || selectedOperation.bookingId,
              },
            ]
          : []),
        ...(detailsLoading
          ? [
              {
                label: isArabic ? "التفاصيل" : "Details",
                value: isArabic ? "جارٍ التحميل..." : "Loading...",
              },
            ]
          : []),
      ]
    : [];

  return (
    <section
      className="mb-6 space-y-4"
      dir={isArabic ? "rtl" : "ltr"}
      aria-label={isArabic ? "لوحة الحساب" : "Account dashboard"}
    >
      <section
        aria-labelledby="customer-account-overview-title"
        className="space-y-4"
      >
        <div className="border-b border-slate-200 pb-3">
          <h2
            id="customer-account-overview-title"
            className="text-base font-bold text-slate-900"
          >
            {isArabic ? "ملخص الحساب" : "Account overview"}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {isArabic
              ? "الحجوزات والحركات المالية المرتبطة بحسابك"
              : "Bookings and financial activity for your account"}
          </p>
        </div>
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <DateFilter
            label={isArabic ? "من تاريخ" : "From date"}
            value={filters.fromDate}
            onChange={(fromDate) =>
              setFilters((current) => ({ ...current, fromDate }))
            }
          />
          <DateFilter
            label={isArabic ? "إلى تاريخ" : "To date"}
            value={filters.toDate}
            onChange={(toDate) =>
              setFilters((current) => ({ ...current, toDate }))
            }
          />
          <SelectFilter
            label={isArabic ? "حالة الحجز" : "Booking status"}
            value={filters.status}
            onChange={(status) =>
              setFilters((current) => ({ ...current, status }))
            }
            options={[
              ["pending", isArabic ? "قيد الانتظار" : "Pending"],
              ["confirmed", isArabic ? "مؤكد" : "Confirmed"],
              ["completed", isArabic ? "مكتمل" : "Completed"],
              ["cancelled", isArabic ? "ملغي" : "Cancelled"],
              ["draft", isArabic ? "مسودة" : "Draft"],
              ["pending_review", isArabic ? "قيد المراجعة" : "In review"],
            ]}
          />
          <SelectFilter
            label={isArabic ? "نوع الخدمة" : "Service type"}
            value={filters.serviceType}
            onChange={(serviceType) =>
              setFilters((current) => ({ ...current, serviceType }))
            }
            options={Object.entries(serviceLabels).map(([key, value]) => [
              key,
              value[isArabic ? "ar" : "en"],
            ])}
          />
          <SelectFilter
            label={isArabic ? "نوع العملية المالية" : "Financial operation"}
            value={filters.operationType}
            onChange={(operationType) =>
              setFilters((current) => ({ ...current, operationType }))
            }
            options={Object.entries(operationLabels)
              .filter(([key]) => key !== "advance")
              .map(([key, value]) => [key, value[isArabic ? "ar" : "en"]])}
          />
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          <ActionButton action="apply" showLabel onClick={handleApply} />
          <button
            type="button"
            className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
            onClick={handleReset}
          >
            {isArabic ? "إعادة ضبط" : "Reset"}
          </button>
          {dashboard?.filters && (
            <span className="self-center text-xs text-slate-500">
              {isArabic ? "الفترة المعروضة:" : "Period:"}{" "}
              {dashboard.filters.fromDate} – {dashboard.filters.toDate}
            </span>
          )}
        </div>

        {loading && (
          <div role="status" className="py-4 text-sm text-slate-500">
            {isArabic ? "جارٍ تحميل الملخص..." : "Loading account summary..."}
          </div>
        )}
        {!loading && error && (
          <div
            role="alert"
            className="rounded-app border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
          >
            {error}
          </div>
        )}
        {!loading && !error && dashboard && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              <ReportKpiCard
                compact
                tone="blue"
                icon={CalendarDays}
                label={isArabic ? "إجمالي الحجوزات" : "Bookings"}
                value={dashboard.bookings.count}
                hint={
                  <DistributionHint
                    statusRows={dashboard.bookings.byStatus}
                    typeRows={dashboard.bookings.byType}
                    labels={statusLabels}
                    isArabic={isArabic}
                  />
                }
              />
              <ReportKpiCard
                compact
                tone="slate"
                icon={FileClock}
                label={isArabic ? "المسودات" : "Drafts"}
                value={dashboard.drafts.count}
                hint={
                  <DistributionHint
                    statusRows={dashboard.drafts.byStatus}
                    typeRows={dashboard.drafts.byType}
                    labels={statusLabels}
                    isArabic={isArabic}
                  />
                }
              />
              <ReportKpiCard
                compact
                tone="emerald"
                icon={ChartNoAxesCombined}
                label={isArabic ? "قيمة الحجوزات" : "Booking value"}
                value={
                  <CurrencyAmounts
                    values={toAmountValues(bookingAmountRows, "total")}
                  />
                }
              />
              <ReportKpiCard
                compact
                tone="blue"
                icon={CircleDollarSign}
                label={isArabic ? "المدفوع" : "Paid"}
                value={
                  <CurrencyAmounts
                    values={toAmountValues(bookingAmountRows, "paid")}
                  />
                }
              />
              <ReportKpiCard
                compact
                tone="amber"
                icon={CreditCard}
                label={
                  isArabic ? "المتبقي على الحجوزات" : "Booking balance due"
                }
                value={
                  <CurrencyAmounts
                    values={toAmountValues(bookingAmountRows, "remaining")}
                  />
                }
              />
              {(debtRows.length > 0 || creditAccount) && (
                <ReportKpiCard
                  compact
                  tone="rose"
                  icon={CreditCard}
                  label={isArabic ? "المديونيات القائمة" : "Outstanding debts"}
                  value={
                    <CurrencyAmounts
                      values={debtRows.map((row) => ({
                        currency: row.currency,
                        amount: row.amount,
                      }))}
                    />
                  }
                  hint={
                    creditAccount
                      ? `${isArabic ? "المستخدم" : "Used"}: ${formatAmount(creditAccount.usedAmount, creditAccount.currency, isArabic)} · ${creditAccount.limitMode === "UNLIMITED" ? (isArabic ? "حد غير محدود" : "Unlimited limit") : `${isArabic ? "الحد" : "Limit"}: ${formatAmount(creditAccount.creditLimit, creditAccount.currency, isArabic)}`}`
                      : null
                  }
                />
              )}
              {advanceRows.length > 0 && (
                <ReportKpiCard
                  compact
                  tone="violet"
                  icon={WalletCards}
                  label={
                    isArabic
                      ? "الرصيد المقدم المتاح"
                      : "Available advance balance"
                  }
                  value={
                    <CurrencyAmounts
                      values={advanceRows.map((row) => ({
                        currency: row.currency,
                        amount: row.availableAmount,
                      }))}
                    />
                  }
                  hint={
                    <div>
                      <span className="mb-1 block">
                        {isArabic ? "محجوز" : "Reserved"}
                      </span>
                      <CurrencyAmounts
                        values={advanceRows.map((row) => ({
                          currency: row.currency,
                          amount: row.reservedAmount,
                        }))}
                        className="text-[11px]"
                      />
                    </div>
                  }
                />
              )}
            </div>

            {currencyRows.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2 text-sm font-bold text-slate-800">
                  {isArabic
                    ? "ملخص الدفع والتحصيل والاسترداد"
                    : "Payments, collections and refunds"}
                </h3>
                <UniversalTable
                  lang={isArabic ? "ar" : "en"}
                  data={currencyRows}
                  emptyMessage={
                    isArabic
                      ? "لا توجد حركات مالية في الفترة المحددة"
                      : "No financial operations in this period"
                  }
                  columns={[
                    {
                      header: isArabic ? "العملة" : "Currency",
                      accessor: "currency",
                    },
                    {
                      header: isArabic ? "دفعات الحجوزات" : "Booking payments",
                      render: (row) =>
                        formatAmount(row.payments, row.currency, isArabic),
                    },
                    {
                      header: isArabic
                        ? "تحصيلات المديونية"
                        : "Debt collections",
                      render: (row) =>
                        formatAmount(row.collections, row.currency, isArabic),
                    },
                    {
                      header: isArabic ? "الاستردادات" : "Refunds",
                      render: (row) =>
                        formatAmount(row.refunds, row.currency, isArabic),
                    },
                    {
                      header: isArabic ? "شحن الرصيد" : "Balance top-ups",
                      render: (row) =>
                        formatAmount(row.topUps, row.currency, isArabic),
                    },
                  ]}
                />
              </div>
            )}
          </>
        )}
      </section>

      {!loading && !error && recentItems.length > 0 && (
        <section
          className="space-y-3"
          aria-label={
            view === "drafts"
              ? isArabic
                ? "أحدث المسودات"
                : "Recent drafts"
              : isArabic
                ? "أحدث الحجوزات"
                : "Recent bookings"
          }
        >
          <h2 className="text-base font-bold text-slate-900">
            {view === "drafts"
              ? isArabic
                ? "أحدث المسودات"
                : "Recent drafts"
              : isArabic
                ? "أحدث الحجوزات"
                : "Recent bookings"}
          </h2>
          <UniversalCardsContainer
            items={recentItems}
            lang={isArabic ? "ar" : "en"}
            compact
            showStatus={false}
            className="sm:grid-cols-2 2xl:grid-cols-3"
            emptyMessageAr={isArabic ? "لا توجد عناصر" : "No items"}
            getKey={(item) => item._id}
            getIcon={() => <CalendarDays size={21} aria-hidden="true" />}
            getTitle={(item) => item.bookingNumber || item._id}
            getSubtitle={(item) =>
              isArabic
                ? item.program?.nameAr ||
                  item.program?.nameEn ||
                  labelFor(item.serviceType, serviceLabels, true)
                : item.program?.nameEn ||
                  item.program?.nameAr ||
                  labelFor(item.serviceType, serviceLabels, false)
            }
            getMeta={(item) => [
              {
                key: "status",
                label: `${isArabic ? "الحالة" : "Status"}: ${labelFor(item.bookingStatus || item.status, statusLabels, isArabic)}`,
              },
              {
                key: "created",
                label: `${isArabic ? "التاريخ" : "Date"}: ${formatDate(item.createdAt, { isArabic })}`,
              },
              {
                key: "type",
                label: `${isArabic ? "النوع" : "Type"}: ${labelFor(item.serviceType, serviceLabels, isArabic)}`,
              },
            ]}
            getPrice={(item) => Number(item.pricing?.total) || 0}
            getCurrency={(item) => item.pricing?.currency || "SAR"}
            onView={(item) =>
              onNavigate?.(
                view === "drafts"
                  ? `/draft-booking/${item._id}`
                  : `/booking/${item._id}`,
              )
            }
          />
        </section>
      )}

      {!loading &&
        !error &&
        dashboard?.finance?.recentOperations?.length > 0 && (
          <section
            className="space-y-3"
            aria-label={
              isArabic ? "أحدث الحركات المالية" : "Recent financial activity"
            }
          >
            <h2 className="text-base font-bold text-slate-900">
              {isArabic ? "أحدث الحركات المالية" : "Recent financial activity"}
            </h2>
            <UniversalTable
              lang={isArabic ? "ar" : "en"}
              data={dashboard.finance.recentOperations}
              emptyMessage={
                isArabic ? "لا توجد حركات مالية" : "No financial activity"
              }
              columns={activityColumns}
            />
          </section>
        )}

      <EntityDetailsModal
        show={Boolean(selectedOperation)}
        onHide={() => {
          setSelectedOperation(null);
          setOperationDetails(null);
        }}
        title={
          isArabic ? "تفاصيل العملية المالية" : "Financial operation details"
        }
        fields={operationFields}
      />
    </section>
  );
}

function DateFilter({ label, value, onChange }) {
  return (
    <label className="block min-w-0 text-xs font-semibold text-slate-600">
      <span className="mb-1 block">{label}</span>
      <input
        type="date"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-app border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function SelectFilter({ label, value, onChange, options }) {
  return (
    <label className="block min-w-0 text-xs font-semibold text-slate-600">
      <span className="mb-1 block">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-app border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
      >
        <option value="">{label}</option>
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

function DistributionHint({ statusRows, typeRows, labels, isArabic }) {
  return (
    <div className="space-y-1">
      <div>
        <span className="mb-1 block">
          {isArabic ? "حسب الحالة" : "By status"}
        </span>
        <Breakdown rows={statusRows} labels={labels} isArabic={isArabic} />
      </div>
      <div>
        <span className="mb-1 block">{isArabic ? "حسب النوع" : "By type"}</span>
        <Breakdown
          rows={typeRows}
          labels={{ ...productTypeLabels, ...serviceLabels }}
          isArabic={isArabic}
        />
      </div>
    </div>
  );
}

function Breakdown({ rows = [], labels, isArabic }) {
  if (!rows.length)
    return <span>{isArabic ? "لا توجد بيانات" : "No data"}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {rows.map((row) => {
        const status = String(row._id || "").toLowerCase();
        return (
          <span
            key={row._id}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${toneByStatus[status] || "border-slate-200 bg-slate-50 text-slate-700"}`}
          >
            {labelFor(status, labels, isArabic)} <b>{row.count}</b>
          </span>
        );
      })}
    </span>
  );
}

function formatAmount(amount, currency, isArabic) {
  return new Intl.NumberFormat(isArabic ? "ar-SA" : "en", {
    style: "currency",
    currency: currency || "SAR",
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

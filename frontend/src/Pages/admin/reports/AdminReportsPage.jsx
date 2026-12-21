import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Banknote,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Landmark,
  Users,
  WalletCards,
} from "lucide-react";

import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import UniversalTabs from "../../../Components/common/UniversalTabs";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import EmptyState from "../../../Components/shared/common/EmptyState";
import ReportKpiCard from "../../../Components/admin/reports/ReportKpiCard";
import SimpleBarChart from "../../../Components/admin/reports/SimpleBarChart";
import CurrencyAmounts, {
  formatCurrencyAmountsText,
} from "../../../Components/admin/reports/CurrencyAmounts";
import FinancialDataQualityNotice from "../../../Components/admin/reports/FinancialDataQualityNotice";
import CalendarField from "../../../Components/common/CalendarField";
import { CURRENCY_OPTIONS } from "../../../constants/currencies";
import { getAdminDisplayLabel } from "../../../Utils/adminDisplayLabels";
import {
  apiGetCoreAnalytics,
  apiGetExtendedAnalytics,
  apiGetReportsOverview,
  apiGetPaymentsReport,
  apiGetSalesAttributionDetails,
} from "../../../services/api/admin/reports";

const initialFilters = {
  dateFrom: "",
  dateTo: "",
  currency: "",
  bookingStatus: "",
  paymentStatus: "",
  paymentMethod: "",
  programId: "",
  bookingSource: "",
  serviceType: "",
  fulfillmentStatus: "",
};

const sourceLabels = {
  READY_PACKAGE: ["باقة جاهزة", "Ready package"],
  CUSTOM_PACKAGE: ["باقة مخصصة", "Custom package"],
  SERVICE: ["حجز خدمة مباشر", "Direct service"],
  UNKNOWN: ["مصدر قديم/غير معروف", "Legacy/unknown source"],
};
const serviceLabels = {
  ACCOMMODATION: ["الإقامة", "Accommodation"],
  TRIP: ["الرحلات", "Trip"],
  FLIGHT: ["الطيران", "Flight"],
  TRANSPORT: ["النقل", "Transport"],
  VISA: ["التأشيرات", "Visa"],
  ZIYARAT: ["الزيارات", "Ziyarat"],
  EXTRA_SERVICE: ["الخدمات الإضافية", "Extra service"],
  VEHICLE_RENTAL: ["تأجير المركبات", "Vehicle rental"],
};
const fulfillmentLabels = {
  pending: ["معلق", "Pending"],
  in_progress: ["قيد التنفيذ", "In progress"],
  action_required: ["يتطلب إجراء", "Action required"],
  ready: ["جاهز", "Ready"],
  completed: ["مكتمل", "Completed"],
  failed: ["فشل", "Failed"],
  cancelled: ["ملغي", "Cancelled"],
};

const metricChart = (rows, labels, isArabic) => (rows || []).map(({ code, count }) => ({
  label: labels[code]?.[isArabic ? 0 : 1] || code,
  value: count,
}));
export default function AdminReportsPage() {
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const [searchParams] = useSearchParams();
  const requestedSalesAgentId = searchParams.get("salesAgentId") || "";
  const requestedSalesChannel = searchParams.get("salesChannel") || "";
  const requestedSalesCurrency = searchParams.get("currency") || "";
  const initialReportFilters = useMemo(() => ({
    ...initialFilters,
    currency: requestedSalesCurrency,
  }), [requestedSalesCurrency]);
  const [filters, setFilters] = useState(initialReportFilters);
  const [draftFilters, setDraftFilters] = useState(initialReportFilters);
  const [data, setData] = useState({
    overview: null,
    bookings: null,
    payments: null,
    programs: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reconciliationId, setReconciliationId] = useState("");
  const [reconciliation, setReconciliation] = useState(null);
  const [reconciliationLoading, setReconciliationLoading] = useState(false);
  const [reconciliationError, setReconciliationError] = useState("");
  const loadReconciliation = async (event) => {
    event.preventDefault();
    if (!reconciliationId.trim()) { setReconciliation(null); setReconciliationError(isArabic ? "أدخل معرّف الحجز" : "Enter a booking ID"); return; }
    setReconciliationLoading(true); setReconciliationError(""); setReconciliation(null);
    try {
      const response = await apiGetPaymentsReport({ reconciliationBookingId: reconciliationId.trim() });
      setReconciliation(response.data?.data || null);
    } catch (requestError) {
      setReconciliationError(requestError.response?.data?.message || (isArabic ? "تعذر تحميل المطابقة" : "Unable to load reconciliation"));
    } finally { setReconciliationLoading(false); }
  };
  const [activeTab, setActiveTab] = useState(
    requestedSalesAgentId || requestedSalesChannel ? "SALES" : "OVERVIEW",
  );
  const [comparePeriods, setComparePeriods] = useState(false);
  const [analytics, setAnalytics] = useState({});
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState("");
  const [salesCurrency, setSalesCurrency] = useState("");
  const [salesDetails, setSalesDetails] = useState(null);
  const [salesDetailsLoading, setSalesDetailsLoading] = useState(false);
  const [salesDetailsError, setSalesDetailsError] = useState("");
  const latestSalesDetailsRequest = useRef(0);
  const appliedSalesDrill = useRef("");
  const latestOverviewRequest = useRef(0);

  const loadReports = useCallback(async () => {
    const requestId = latestOverviewRequest.current + 1;
    latestOverviewRequest.current = requestId;
    setLoading(true);
    setError("");
    try {
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value),
      );
      const response = await apiGetReportsOverview(params);
      if (requestId !== latestOverviewRequest.current) return;
      const overview = response.data?.data || null;
      const reports = overview?.reports || {};
      setData({
        overview,
        bookings: reports.bookings || null,
        payments: reports.payments || null,
        programs: reports.programs || [],
      });
    } catch (requestError) {
      if (requestId !== latestOverviewRequest.current) return;
      setError(
        requestError.response?.data?.message ||
          requestError.message ||
          (isArabic ? "تعذر تحميل التقارير" : "Unable to load reports"),
      );
    } finally {
      if (requestId === latestOverviewRequest.current) setLoading(false);
    }
  }, [filters, isArabic]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useEffect(() => {
    if (activeTab === "OVERVIEW" || analytics[activeTab]) return undefined;
    const controller = new AbortController();
    let active = true;
    const params = {
      ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
      granularity: "DAILY",
      ...(comparePeriods ? { comparePrevious: "true" } : {}),
    };
    const domain = {
      ADVANCE: "ADVANCE_BALANCES",
      PRODUCTS: "PRODUCTS",
      PARTIES: "PARTIES",
      OPERATIONS: "OPERATIONS",
      SALES: "SALES_ATTRIBUTION",
    }[activeTab];
    const loadAnalytics = async () => {
      setAnalyticsLoading(true);
      setAnalyticsError("");
      try {
        const response = activeTab === "FINANCIAL"
          ? await apiGetCoreAnalytics(params, { signal: controller.signal })
          : await apiGetExtendedAnalytics(domain, params, { signal: controller.signal });
        if (active) setAnalytics((current) => ({ ...current, [activeTab]: response.data?.data || response.data || null }));
      } catch (requestError) {
        if (active && requestError?.code !== "ERR_CANCELED") {
          setAnalyticsError(requestError.response?.data?.message || requestError.message || (isArabic ? "تعذر تحميل التحليلات" : "Unable to load analytics"));
        }
      } finally {
        if (active) setAnalyticsLoading(false);
      }
    };
    loadAnalytics();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeTab, analytics, comparePeriods, filters, isArabic]);

  const bookingChart = useMemo(
    () =>
      Object.entries(data.bookings?.byStatus || {}).map(([key, value]) => ({
        label: getAdminDisplayLabel(key, isArabic),
        value,
      })),
    [data.bookings, isArabic],
  );
  const paymentStatusChart = useMemo(
    () =>
      Object.entries(data.payments?.transactions || {})
        .filter(([key]) => ["successful", "failed", "pending"].includes(key))
        .map(([key, value]) => ({
          label: getAdminDisplayLabel(key, isArabic),
          value,
        })),
    [data.payments, isArabic],
  );
  const programBookingChart = useMemo(
    () =>
      data.programs.map((item) => ({
        label: isArabic
          ? item.programNameAr || item.programNameEn
          : item.programNameEn || item.programNameAr,
        value: item.bookingsCount,
      })),
    [data.programs, isArabic],
  );
  const programTravelerChart = useMemo(
    () =>
      data.programs.map((item) => ({
        label: isArabic
          ? item.programNameAr || item.programNameEn
          : item.programNameEn || item.programNameAr,
        value: item.travelersCount,
      })),
    [data.programs, isArabic],
  );

  const programColumns = useMemo(
    () => [
      {
        header: isArabic ? "البرنامج" : "Program",
        accessor: isArabic ? "programNameAr" : "programNameEn",
      },
      { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount", excelType: "number" },
      {
        header: isArabic ? "المعتمرون" : "Travelers",
        accessor: "travelersCount",
        excelType: "number",
      },
      {
        header: isArabic ? "قيمة الحجوزات" : "Gross value",
        render: (row) => <CurrencyAmounts values={row.bookingValue} />,
        excelValue: (row) => formatCurrencyAmountsText(row.bookingValue),
      },
      {
        header: isArabic ? "المدفوع" : "Paid",
        render: (row) => <CurrencyAmounts values={row.paidBalance} />,
        excelValue: (row) => formatCurrencyAmountsText(row.paidBalance),
      },
    ],
    [isArabic],
  );
  const bookingSourceChart = useMemo(
    () => metricChart(data.bookings?.bookingMetrics?.bySource, sourceLabels, isArabic),
    [data.bookings, isArabic],
  );
  const serviceTypeChart = useMemo(
    () => metricChart(data.bookings?.serviceMetrics?.byServiceType, serviceLabels, isArabic),
    [data.bookings, isArabic],
  );
  const fulfillmentChart = useMemo(
    () => metricChart(data.bookings?.fulfillmentMetrics?.byStatus, fulfillmentLabels, isArabic),
    [data.bookings, isArabic],
  );
  const sales = analytics.SALES?.data;
  const salesCurrencies = useMemo(() => [...new Set([
    ...(sales?.bookings?.byChannel || []),
    ...(sales?.cashFlow?.byChannel || []),
  ].map((row) => row.currency).filter(Boolean))].sort(), [sales]);
  const visibleSalesCurrency = filters.currency || salesCurrency || (salesCurrencies.length === 1 ? salesCurrencies[0] : "");
  const salesChannelRows = useMemo(() => !visibleSalesCurrency ? [] : (sales?.bookings?.byChannel || [])
    .filter((row) => row.currency === visibleSalesCurrency), [sales, visibleSalesCurrency]);
  const salesAgentRows = useMemo(() => {
    if (!visibleSalesCurrency) return [];
    const rows = new Map();
    (sales?.bookings?.byAgent || []).filter((row) => row.currency === visibleSalesCurrency).forEach((row) => {
      const key = `${row.salesAgent?.userId || ""}:${row.currency}`;
      rows.set(key, {
        ...rows.get(key),
        ...row,
        agentName: row.salesAgent?.displayName || row.salesAgent?.email || row.salesAgent?.userId || "—",
        bookingsCount: row.bookingsCount,
        bookingValue: row.bookingValue,
      });
    });
    (sales?.cashFlow?.byAgent || []).filter((row) => row.currency === visibleSalesCurrency).forEach((row) => {
      const key = `${row.salesAgent?.userId || ""}:${row.currency}`;
      rows.set(key, {
        ...rows.get(key),
        ...row,
        agentName: row.salesAgent?.displayName || row.salesAgent?.email || row.salesAgent?.userId || "—",
        grossCaptured: row.grossCaptured,
        confirmedRefunded: row.confirmedRefunded,
        netCollected: row.netCollected,
      });
    });
    return [...rows.values()];
  }, [sales, visibleSalesCurrency]);
  const loadSalesDetails = useCallback(async (selection = {}, page = 1) => {
    const requestId = latestSalesDetailsRequest.current + 1;
    latestSalesDetailsRequest.current = requestId;
    setSalesDetailsLoading(true);
    setSalesDetailsError("");
    try {
      const response = await apiGetSalesAttributionDetails({
        ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
        ...selection,
        currency: visibleSalesCurrency || filters.currency || "",
        page,
        limit: 20,
      });
      if (requestId === latestSalesDetailsRequest.current) {
        setSalesDetails({ ...(response.data?.data || response.data || {}), selection });
      }
    } catch (requestError) {
      if (requestId === latestSalesDetailsRequest.current) setSalesDetailsError(requestError.response?.data?.message || requestError.message || (isArabic ? "تعذر تحميل التفاصيل" : "Unable to load details"));
    } finally {
      if (requestId === latestSalesDetailsRequest.current) setSalesDetailsLoading(false);
    }
  }, [filters, isArabic, visibleSalesCurrency]);
  useEffect(() => {
    setSalesDetails(null);
    setSalesDetailsError("");
  }, [filters]);
  useEffect(() => {
    const selection = {
      ...(requestedSalesAgentId ? { salesAgentId: requestedSalesAgentId } : {}),
      ...(requestedSalesChannel ? { salesChannel: requestedSalesChannel } : {}),
    };
    const drillKey = `${requestedSalesAgentId}:${requestedSalesChannel}:${filters.currency}`;
    if (activeTab !== "SALES" || !Object.keys(selection).length || appliedSalesDrill.current === drillKey) return;
    appliedSalesDrill.current = drillKey;
    loadSalesDetails(selection);
  }, [activeTab, filters.currency, loadSalesDetails, requestedSalesAgentId, requestedSalesChannel]);
  const salesAgentColumns = useMemo(() => [
    { header: isArabic ? "الوكيل" : "Agent", accessor: "agentName", wrap: true },
    { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
    { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount", excelType: "number" },
    { header: isArabic ? "قيمة المبيعات" : "Sales value", render: (row) => Number.isFinite(Number(row.bookingValue)) ? <CurrencyAmounts values={[{ currency: row.currency, amount: row.bookingValue }]} /> : "—", excelValue: (row) => Number.isFinite(Number(row.bookingValue)) ? formatCurrencyAmountsText([{ currency: row.currency, amount: row.bookingValue }]) : "" },
    { header: getAdminDisplayLabel("capture", isArabic), render: (row) => Number.isFinite(Number(row.grossCaptured)) ? <CurrencyAmounts values={[{ currency: row.currency, amount: row.grossCaptured }]} /> : "—", excelValue: (row) => Number.isFinite(Number(row.grossCaptured)) ? formatCurrencyAmountsText([{ currency: row.currency, amount: row.grossCaptured }]) : "" },
    { header: getAdminDisplayLabel("refund", isArabic), render: (row) => Number.isFinite(Number(row.confirmedRefunded)) ? <CurrencyAmounts values={[{ currency: row.currency, amount: row.confirmedRefunded }]} /> : "—", excelValue: (row) => Number.isFinite(Number(row.confirmedRefunded)) ? formatCurrencyAmountsText([{ currency: row.currency, amount: row.confirmedRefunded }]) : "" },
    { header: isArabic ? "صافي التحصيل" : "Net collected", render: (row) => Number.isFinite(Number(row.netCollected)) ? <CurrencyAmounts values={[{ currency: row.currency, amount: row.netCollected }]} /> : "—", excelValue: (row) => Number.isFinite(Number(row.netCollected)) ? formatCurrencyAmountsText([{ currency: row.currency, amount: row.netCollected }]) : "" },
    { header: isArabic ? "التفاصيل" : "Details", render: (row) => <ActionButton action="view" showLabel label={isArabic ? "الحجوزات" : "Bookings"} onClick={() => loadSalesDetails({ salesAgentId: row.salesAgent?.userId })} /> },
  ], [isArabic, loadSalesDetails]);

  const overview = data.overview || {};
  const bookingMetrics = overview.payments?.bookingMetrics || {};
  const cashFlowMetrics = overview.payments?.cashFlowMetrics || {};
  const dataQuality = overview.payments?.dataQuality;
  const tabs = [
    { value: "OVERVIEW", label: isArabic ? "نظرة عامة" : "Overview" },
    { value: "FINANCIAL", label: isArabic ? "المالية والائتمان" : "Financial & credit" },
    { value: "ADVANCE", label: isArabic ? "الأرصدة المقدمة" : "Advance balances" },
    { value: "PRODUCTS", label: isArabic ? "المنتجات والخدمات" : "Products & services" },
    { value: "PARTIES", label: isArabic ? "العملاء والوكلاء" : "Customers & agents" },
    { value: "SALES", label: isArabic ? "تحليل المبيعات والوكلاء" : "Sales & agents analysis" },
    { value: "OPERATIONS", label: isArabic ? "العمليات" : "Operations" },
  ];
  const hasReportData = Boolean(
    Number(overview.bookings?.total) > 0 ||
      Number(data.bookings?.serviceMetrics?.totalBookedServices) > 0 ||
      Number(data.payments?.transactions?.total) > 0 ||
      (data.payments?.byMethod || []).length > 0 ||
      (cashFlowMetrics.grossCaptured || []).length > 0 ||
      data.programs.length > 0,
  );
  const fieldClassName =
    "!rounded-xl !border-slate-200 !bg-white/80 !px-3 !py-2.5 !text-sm !shadow-none transition focus:!border-blue-400 focus:!ring-4 focus:!ring-blue-100";
  const filterLabelClassName = "mb-2 block text-xs font-bold text-slate-600";
  return (
    <div
      data-testid="reports-page"
      className="relative isolate overflow-hidden rounded-[2rem] bg-gradient-to-br from-slate-50 via-blue-50/60 to-emerald-50/50 p-3 sm:p-5 lg:p-8"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <div
        className="pointer-events-none absolute -start-24 top-24 -z-10 h-72 w-72 rounded-full bg-blue-300/25 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -end-24 top-1/3 -z-10 h-80 w-80 rounded-full bg-emerald-300/20 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute bottom-20 start-1/3 -z-10 h-56 w-56 rounded-full bg-violet-300/15 blur-3xl"
        aria-hidden="true"
      />
      <div className="space-y-8">
        <PageHeader
          eyebrowAr="التقارير الإدارية"
          eyebrowEn="Admin reports"
          titleAr="التقارير المالية والتشغيلية"
          titleEn="Financial & Operational Reports"
          subtitleAr="مؤشرات مجمعة من الحجوزات ومعاملات الدفع مباشرة."
          subtitleEn="Aggregated indicators sourced directly from bookings and payment transactions."
        />
        <LoadingOverlay
          show={loading}
          text={isArabic ? "جاري تحميل التقارير..." : "Loading reports..."}
        />
        <ErrorOverlay show={Boolean(error)} message={error} />

        <PublicSectionCard>
          <h2 className="text-lg font-bold">{isArabic ? "مطابقة مالية للحجز" : "Booking financial reconciliation"}</h2>
          <form onSubmit={loadReconciliation} className="mt-3 flex flex-wrap gap-3">
            <Form.Control aria-label={isArabic ? "معرّف الحجز" : "Booking ID"} value={reconciliationId} onChange={(event) => setReconciliationId(event.target.value)} required />
            <ActionButton action="view" type="submit" loading={reconciliationLoading} label={isArabic ? "فحص المطابقة" : "Check reconciliation"} />
          </form>
          {reconciliationError && <p role="alert">{reconciliationError}</p>}
          {reconciliation && <div className="mt-4 space-y-2" aria-live="polite">
            <p>{isArabic ? "الحالة" : "Status"}: {reconciliation.status === "MATCHED" ? (isArabic ? "متطابق" : "Matched") : (isArabic ? "يتطلب مراجعة" : "Review required")}</p>
            <p>{isArabic ? "عملات الخدمات" : "Service currencies"}: {(reconciliation.serviceCurrencies || []).join(", ") || "—"}</p>
            <p>{isArabic ? "عملة التحصيل" : "Payment currency"}: {reconciliation.paymentCurrency || "—"} — {isArabic ? "المحصّل" : "Captured"}: {reconciliation.captured} — {isArabic ? "المسترجع" : "Refunded"}: {reconciliation.refunded} — {isArabic ? "المعلق" : "Pending"}: {reconciliation.pendingRefund}</p>
            <p>{isArabic ? "عملة تسوية المزود" : "Provider settlement currency"}: {isArabic ? "غير متاحة من دليل موثق" : "Unavailable from authenticated evidence"}</p>
            {(reconciliation.serviceAllocations || []).map((item) => <p key={`${item.sourceType}-${item.sourceId}`}>
              {item.sourceType} — {item.sourceId}: {item.serviceAmount} {item.serviceCurrency} / {item.paymentAllocation == null ? (isArabic ? "تخصيص التحصيل غير موثق" : "Payment allocation unavailable") : `${item.paymentAllocation} ${item.paymentCurrency}`}
            </p>)}
            {(reconciliation.payments || []).flatMap((payment) => (payment.refundAllocations || []).map((refund) => <p key={`${payment.transactionId}-${refund.operationKey}`}>
              {isArabic ? "استرجاع مؤكد" : "Confirmed refund"}: {refund.amount} {refund.currency} — {refund.components.map((item) => `${item.sourceType}:${item.sourceId} ${item.amount} ${item.currency}`).join(", ")}
            </p>))}
            {(reconciliation.findings || []).map((item, index) => <p key={`${item.code}-${item.transactionId || index}`}>{item.code}{item.transactionId ? ` — ${item.transactionId}` : ""}</p>)}
          </div>}
        </PublicSectionCard>

        <section className="rounded-3xl border border-white/70 bg-white/65 p-5 shadow-xl shadow-slate-200/40 backdrop-blur-xl sm:p-6">
          <div className="mb-5 flex items-center gap-3 border-b border-slate-200/70 pb-4">
            <span className="rounded-2xl bg-blue-100 p-2.5 text-blue-700">
              <CalendarDays size={21} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-black text-slate-900">
                {isArabic ? "تصفية بيانات التقارير" : "Filter report data"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {isArabic
                  ? "حدّد الفترة والحالات المطلوبة للحصول على مؤشرات أدق."
                  : "Choose a period and statuses for more focused indicators."}
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "من تاريخ" : "From date"}
              </span>
              <CalendarField
                id="reports-date-from"
                value={draftFilters.dateFrom}
                onChange={(value) =>
                  setDraftFilters((old) => ({
                    ...old,
                    dateFrom: value,
                  }))
                }
                isArabic={isArabic}
              />
            </label>
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "إلى تاريخ" : "To date"}
              </span>
              <CalendarField
                id="reports-date-to"
                value={draftFilters.dateTo}
                onChange={(value) =>
                  setDraftFilters((old) => ({
                    ...old,
                    dateTo: value,
                  }))
                }
                isArabic={isArabic}
              />
            </label>
            <label>
              <span className={filterLabelClassName}>{isArabic ? "العملة" : "Currency"}</span>
              <Form.Select
                className={fieldClassName}
                aria-label="currency"
                value={draftFilters.currency}
                onChange={(event) => setDraftFilters((old) => ({ ...old, currency: event.target.value }))}
              >
                <option value="">{isArabic ? "كل العملات" : "All currencies"}</option>
                {CURRENCY_OPTIONS.map((currency) => (
                  <option key={currency.value} value={currency.value}>
                    {currency.value} — {isArabic ? currency.labelAr : currency.labelEn}
                  </option>
                ))}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "حالة الحجز" : "Booking status"}
              </span>
              <Form.Select
                className={fieldClassName}
                aria-label="bookingStatus"
                value={draftFilters.bookingStatus}
                onChange={(event) =>
                  setDraftFilters((old) => ({
                    ...old,
                    bookingStatus: event.target.value,
                  }))
                }
              >
                <option value="">
                  {isArabic ? "كل حالات الحجز" : "All booking statuses"}
                </option>
                {[
                  "draft",
                  "pending",
                  "confirmed",
                  "completed",
                  "cancelled",
                ].map((value) => (
                  <option key={value} value={value}>
                    {getAdminDisplayLabel(value, isArabic)}
                  </option>
                ))}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "حالة الدفع" : "Payment status"}
              </span>
              <Form.Select
                className={fieldClassName}
                aria-label="paymentStatus"
                value={draftFilters.paymentStatus}
                onChange={(event) =>
                  setDraftFilters((old) => ({
                    ...old,
                    paymentStatus: event.target.value,
                  }))
                }
              >
                <option value="">
                  {isArabic ? "كل حالات الدفع" : "All payment statuses"}
                </option>
                {["pending", "partial", "paid", "failed", "refunded"].map(
                  (value) => (
                    <option key={value} value={value}>
                      {getAdminDisplayLabel(value, isArabic)}
                    </option>
                  ),
                )}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "طريقة الدفع" : "Payment method"}
              </span>
              <Form.Select
                className={fieldClassName}
                aria-label="paymentMethod"
                value={draftFilters.paymentMethod}
                onChange={(event) =>
                  setDraftFilters((old) => ({
                    ...old,
                    paymentMethod: event.target.value,
                  }))
                }
              >
                <option value="">
                  {isArabic ? "كل طرق الدفع" : "All payment methods"}
                </option>
                {[
                  "BANK_TRANSFER",
                  "CARD",
                  "MADA",
                  "VISA",
                  "MASTERCARD",
                  "APPLE_PAY",
                  "STC_PAY",
                  "CASH",
                ].map((value) => (
                  <option key={value} value={value}>
                    {getAdminDisplayLabel(value, isArabic)}
                  </option>
                ))}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>
                {isArabic ? "معرّف البرنامج" : "Program ID"}
              </span>
              <Form.Control
                className={fieldClassName}
                aria-label="programId"
                placeholder={isArabic ? "مثال: 64..." : "Example: 64..."}
                value={draftFilters.programId}
                onChange={(event) =>
                  setDraftFilters((old) => ({
                    ...old,
                    programId: event.target.value,
                  }))
                }
              />
            </label>
            <label>
              <span className={filterLabelClassName}>{isArabic ? "مصدر الحجز" : "Booking source"}</span>
              <Form.Select
                className={fieldClassName}
                aria-label="bookingSource"
                value={draftFilters.bookingSource}
                onChange={(event) => setDraftFilters((old) => ({ ...old, bookingSource: event.target.value }))}
              >
                <option value="">{isArabic ? "كل مصادر الحجز" : "All booking sources"}</option>
                {Object.entries(sourceLabels).map(([value, labels]) => (
                  <option key={value} value={value}>{labels[isArabic ? 0 : 1]}</option>
                ))}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>{isArabic ? "نوع الخدمة" : "Service type"}</span>
              <Form.Select
                className={fieldClassName}
                aria-label="serviceType"
                value={draftFilters.serviceType}
                onChange={(event) => setDraftFilters((old) => ({ ...old, serviceType: event.target.value }))}
              >
                <option value="">{isArabic ? "كل أنواع الخدمات" : "All service types"}</option>
                {Object.entries(serviceLabels).map(([value, labels]) => (
                  <option key={value} value={value}>{labels[isArabic ? 0 : 1]}</option>
                ))}
              </Form.Select>
            </label>
            <label>
              <span className={filterLabelClassName}>{isArabic ? "حالة التنفيذ" : "Fulfillment status"}</span>
              <Form.Select
                className={fieldClassName}
                aria-label="fulfillmentStatus"
                value={draftFilters.fulfillmentStatus}
                onChange={(event) => setDraftFilters((old) => ({ ...old, fulfillmentStatus: event.target.value }))}
              >
                <option value="">{isArabic ? "كل حالات التنفيذ" : "All fulfillment statuses"}</option>
                {Object.entries(fulfillmentLabels).map(([value, labels]) => (
                  <option key={value} value={value}>{labels[isArabic ? 0 : 1]}</option>
                ))}
              </Form.Select>
            </label>
          </div>
          <label className="mt-4 inline-flex items-center gap-2 text-sm text-slate-700">
            <Form.Check
              type="checkbox"
              checked={comparePeriods}
              onChange={(event) => {
                setComparePeriods(event.target.checked);
                setAnalytics({});
              }}
              aria-label="comparePrevious"
            />
            {isArabic ? "مقارنة الفترة السابقة (للتحليلات المالية)" : "Compare previous period (financial analytics)"}
          </label>
          <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <ActionButton
              action="reset"
              showLabel
              className="!rounded-xl !px-4 !py-2.5"
              onClick={() => {
                setDraftFilters({ ...initialFilters });
                setFilters({ ...initialFilters });
                setAnalytics({});
              }}
            />
            <ActionButton
              action="apply"
              showLabel
              className="!rounded-xl !px-4 !py-2.5"
              onClick={() => {
                setFilters(draftFilters);
                setAnalytics({});
              }}
            />
          </div>
        </section>

        <UniversalTabs
          items={tabs}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel={isArabic ? "أقسام التقارير" : "Report sections"}
          dir={isArabic ? "rtl" : "ltr"}
        />

        {activeTab !== "OVERVIEW" && <LoadingOverlay show={analyticsLoading} text={isArabic ? "جاري تحميل القسم..." : "Loading section..."} />}
        {activeTab !== "OVERVIEW" && <ErrorOverlay show={Boolean(analyticsError)} message={analyticsError} />}

        {!loading && !error && activeTab === "OVERVIEW" && !hasReportData && (
          <EmptyState
            title={isArabic ? "لا توجد بيانات للتقرير" : "No report data"}
            description={
              isArabic
                ? "لا توجد نتائج تطابق الفلاتر المحددة. جرّب إعادة تعيين الفلاتر أو اختيار فترة أخرى."
                : "No results match the selected filters. Reset the filters or choose another period."
            }
          />
        )}

        {!loading && !error && activeTab === "OVERVIEW" && hasReportData && (
          <>
            <section data-testid="operational-summary" className="space-y-4">
              <div>
                <h2 className="text-xl font-black text-slate-900">
                  {isArabic ? "ملخص الحجز والخدمات والتنفيذ" : "Booking, services & fulfillment"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {isArabic
                    ? "مؤشرات تشغيلية منفصلة عن التدفقات المالية."
                    : "Operational indicators kept separate from financial flows."}
                </p>
              </div>
              <div className="grid gap-5 lg:grid-cols-3">
                <div className="space-y-3 rounded-3xl border border-violet-100 bg-violet-50/40 p-4">
                  <h3 className="font-black text-violet-900">{isArabic ? "الحجوزات" : "Booking"}</h3>
                  <ReportKpiCard
                    icon={CalendarDays}
                    label={isArabic ? "إجمالي الحجوزات" : "Total bookings"}
                    value={overview.bookings?.total || 0}
                    tone="violet"
                  />
                  <ReportKpiCard
                    icon={Users}
                    label={isArabic ? "إجمالي المعتمرين" : "Total travelers"}
                    value={overview.travelers?.total || 0}
                    tone="blue"
                  />
                </div>
                <div className="space-y-3 rounded-3xl border border-blue-100 bg-blue-50/40 p-4">
                  <h3 className="font-black text-blue-900">{isArabic ? "الخدمات" : "Services"}</h3>
                  <ReportKpiCard
                    icon={CalendarDays}
                    label={isArabic ? "إجمالي الخدمات المحجوزة" : "Total booked services"}
                    value={data.bookings?.serviceMetrics?.totalBookedServices || 0}
                    tone="blue"
                  />
                </div>
                <div className="space-y-3 rounded-3xl border border-amber-100 bg-amber-50/40 p-4">
                  <h3 className="font-black text-amber-900">{isArabic ? "التنفيذ" : "Fulfillment"}</h3>
                  <ReportKpiCard
                    icon={AlertTriangle}
                    label={isArabic ? "تحتاج تدخلًا" : "Attention required"}
                    value={overview.bookings?.attentionRequired || 0}
                    tone="rose"
                  />
                  <ReportKpiCard
                    icon={Landmark}
                    label={isArabic ? "تحويلات قيد المراجعة" : "Transfers under review"}
                    value={overview.bankTransfers?.pendingReview || 0}
                    tone="amber"
                  />
                  <ReportKpiCard
                    icon={Clock3}
                    label={isArabic ? "مدفوع بانتظار الحجز" : "Paid pending booking"}
                    value={overview.payments?.paidPendingBooking || 0}
                    tone="rose"
                  />
                </div>
              </div>
            </section>

            <section data-testid="financial-summary" className="space-y-4">
              <div>
                <h2 className="text-xl font-black text-slate-900">
                  {isArabic ? "المؤشرات المالية وجودة البيانات" : "Financial indicators & data quality"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {isArabic
                    ? "القيم المؤكدة حسب العملة، مع فصل الاسترداد المؤكد عن المعلّق."
                    : "Confirmed values by currency, with confirmed and pending refunds kept distinct."}
                </p>
              </div>
              <FinancialDataQualityNotice dataQuality={dataQuality} isArabic={isArabic} />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <ReportKpiCard
                  icon={CircleDollarSign}
                  label={isArabic ? "إجمالي قيمة الحجوزات" : "Gross booking value"}
                  value={<CurrencyAmounts values={bookingMetrics.bookingValue} />}
                  tone="slate"
                />
                <ReportKpiCard
                  icon={Banknote}
                  label={isArabic ? "المدفوع" : "Paid"}
                  value={<CurrencyAmounts values={bookingMetrics.paidBalance} />}
                  tone="emerald"
                />
                <ReportKpiCard
                  icon={CreditCard}
                  label={isArabic ? "المتبقي" : "Remaining"}
                  value={<CurrencyAmounts values={bookingMetrics.outstandingBalance} />}
                  tone="amber"
                />
                <ReportKpiCard
                  icon={CircleDollarSign}
                  label={isArabic ? "إجمالي التحصيل المؤكد" : "Gross captured"}
                  value={<CurrencyAmounts values={cashFlowMetrics.grossCaptured} />}
                  tone="emerald"
                />
                <ReportKpiCard
                  icon={Banknote}
                  label={isArabic ? "الاسترداد المؤكد" : "Confirmed refunded"}
                  value={<CurrencyAmounts values={cashFlowMetrics.confirmedRefunded} />}
                  tone="rose"
                />
                <ReportKpiCard
                  icon={Landmark}
                  label={isArabic ? "صافي التحصيل" : "Net collected"}
                  value={<CurrencyAmounts values={cashFlowMetrics.netCollected} />}
                  tone="blue"
                />
                <ReportKpiCard
                  icon={Clock3}
                  label={isArabic ? "استرداد قيد المعالجة" : "Refund pending"}
                  value={<CurrencyAmounts values={cashFlowMetrics.refundPending} />}
                  tone="amber"
                />
              </div>
            </section>

            <section data-testid="report-breakdowns" className="space-y-4">
              <h2 className="text-xl font-black text-slate-900">
                {isArabic ? "تفاصيل المؤشرات" : "Report breakdowns"}
              </h2>
              <div className="grid gap-5 xl:grid-cols-2">
              <PublicSectionCard
                title={isArabic ? "الحجوزات حسب الحالة" : "Bookings by status"}
                subtitle={
                  isArabic
                    ? "توزيع الحجوزات المسجلة حسب حالتها الحالية"
                    : "Current distribution of recorded bookings"
                }
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart
                  data={bookingChart}
                  variant="donut"
                  emptyLabel={isArabic ? "لا توجد بيانات" : "No data"}
                />
              </PublicSectionCard>
              <PublicSectionCard
                title={
                  isArabic ? "معاملات الدفع حسب الحالة" : "Payments by status"
                }
                subtitle={
                  isArabic
                    ? "مقارنة المعاملات الناجحة والفاشلة والمعلقة"
                    : "Successful, failed and pending transactions"
                }
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart
                  data={paymentStatusChart}
                  variant="donut"
                  emptyLabel={isArabic ? "لا توجد بيانات" : "No data"}
                />
              </PublicSectionCard>
              <PublicSectionCard
                title={
                  isArabic ? "المدفوعات حسب الطريقة" : "Payments by method"
                }
                subtitle={
                  isArabic
                    ? "القيمة المحصلة عبر كل وسيلة دفع"
                    : "Settled value across each payment method"
                }
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  {(data.payments?.byMethod || []).map((item) => (
                    <div key={item.code} className="rounded-2xl border border-slate-200 bg-white p-4">
                      <p className="mb-3 text-sm font-bold text-slate-700">{getAdminDisplayLabel(item.code, isArabic)}</p>
                      <CurrencyAmounts values={item.netCollected} />
                    </div>
                  ))}
                  {(data.payments?.byMethod || []).length === 0 && (
                    <p className="text-sm text-slate-500">
                      {isArabic ? "لا توجد بيانات" : "No data"}
                    </p>
                  )}
                </div>
              </PublicSectionCard>
              <PublicSectionCard
                title={isArabic ? "الحجوزات حسب المصدر" : "Bookings by source"}
                subtitle={isArabic ? "طريقة إنشاء الحجز دون خلطها بمحتوى الخدمات" : "How bookings were created, separate from their service contents"}
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart data={bookingSourceChart} emptyLabel={isArabic ? "لا توجد بيانات" : "No data"} />
              </PublicSectionCard>
              <PublicSectionCard
                title={isArabic ? "الخدمات المحجوزة حسب النوع" : "Booked services by type"}
                subtitle={isArabic ? "عدد الخدمات الفعلية وقد يحتوي الحجز على أكثر من خدمة" : "Actual services; one booking may contain multiple services"}
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart data={serviceTypeChart} emptyLabel={isArabic ? "لا توجد بيانات" : "No data"} />
              </PublicSectionCard>
              <PublicSectionCard
                title={isArabic ? "حالات تنفيذ الخدمات" : "Fulfillment status"}
                subtitle={isArabic ? "حالة التنفيذ مستقلة عن حالة الحجز" : "Fulfillment remains separate from booking status"}
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart data={fulfillmentChart} emptyLabel={isArabic ? "لا توجد بيانات" : "No data"} />
              </PublicSectionCard>
              <PublicSectionCard
                title={
                  isArabic ? "البرامج حسب الحجوزات" : "Programs by bookings"
                }
                subtitle={
                  isArabic
                    ? "البرامج الأعلى من حيث عدد الحجوزات"
                    : "Programs ranked by booking volume"
                }
                className="border-white/80 shadow-lg shadow-slate-200/40"
              >
                <SimpleBarChart
                  data={programBookingChart}
                  emptyLabel={isArabic ? "لا توجد بيانات" : "No data"}
                />
              </PublicSectionCard>
              <PublicSectionCard
                title={
                  isArabic ? "البرامج حسب المعتمرين" : "Programs by travelers"
                }
                subtitle={
                  isArabic
                    ? "مقارنة أعداد المعتمرين بين البرامج"
                    : "Traveler volume across programs"
                }
                className="border-white/80 shadow-lg shadow-slate-200/40 xl:col-span-2"
              >
                <SimpleBarChart
                  data={programTravelerChart}
                  emptyLabel={isArabic ? "لا توجد بيانات" : "No data"}
                />
              </PublicSectionCard>
              </div>
            </section>

            <PublicSectionCard
              title={isArabic ? "تفاصيل البرامج" : "Program details"}
              subtitle={
                isArabic
                  ? "عرض تفصيلي قابل للتصدير للبرامج ضمن الفلاتر المحددة."
                  : "Exportable program details for the selected filters."
              }
              className="overflow-hidden border-white/80 shadow-lg shadow-slate-200/40"
            >
              <div className="mb-4">
                <ExportTableButtons
                  data={data.programs}
                  columns={programColumns}
                  fileName="program-report"
                  lang={lang} 
                  title={isArabic ? "تقرير البرامج" : "Program report"}
                />
              </div>
              <UniversalTable
                columns={programColumns}
                data={data.programs}
                lang={lang}
                emptyMessage={
                  isArabic
                    ? "لا توجد برامج ضمن الفلاتر"
                    : "No programs match the filters"
                }
              />
            </PublicSectionCard>
          </>
        )}

        {activeTab === "FINANCIAL" && !analyticsLoading && !analyticsError && analytics.FINANCIAL && (
          <section className="space-y-5" data-testid="financial-analytics">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <ReportKpiCard icon={CircleDollarSign} label={isArabic ? "قيمة الحجوزات" : "Booking value"} value={<CurrencyAmounts values={analytics.FINANCIAL.bookings?.bookingValue} />} tone="violet" />
              <ReportKpiCard icon={Banknote} label={isArabic ? "المدفوع للحجوزات" : "Booking paid"} value={<CurrencyAmounts values={analytics.FINANCIAL.bookings?.paidBalance} />} tone="emerald" />
              <ReportKpiCard icon={CreditCard} label={isArabic ? "المتبقي للحجوزات" : "Booking outstanding"} value={<CurrencyAmounts values={analytics.FINANCIAL.bookings?.outstandingBalance} />} tone="amber" />
              <ReportKpiCard icon={Landmark} label={isArabic ? "مديونيات الدفع الآجل المتبقية" : "Credit debt remaining"} value={<CurrencyAmounts values={analytics.FINANCIAL.debts?.totalRemainingByCurrency} />} tone="rose" />
            </div>
            <div className="grid gap-5 xl:grid-cols-2">
              <PublicSectionCard title={isArabic ? "التدفق النقدي المؤكد" : "Confirmed cash flow"} subtitle={isArabic ? "التقاط واسترداد مؤكد حسب العملة؛ منفصل عن قيمة الحجز." : "Confirmed captures and refunds by currency, separate from booking value."}>
                <UniversalTable
                  lang={lang}
                  data={analytics.FINANCIAL.payments?.cashFlow?.totals || []}
                  columns={[
                    { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                    { header: isArabic ? "المحصل الإجمالي" : "Gross captured", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.grossCaptured }]} /> },
                    { header: isArabic ? "المسترد" : "Refunded", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.confirmedRefunded }]} /> },
                    { header: isArabic ? "صافي التحصيل" : "Net collected", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.netCollected }]} /> },
                  ]}
                  emptyMessage={isArabic ? "لا توجد تدفقات نقدية مؤكدة" : "No confirmed cash flow"}
                />
              </PublicSectionCard>
              <PublicSectionCard title={isArabic ? "اتجاه الحجوزات والمبيعات" : "Booking & sales trend"} subtitle={isArabic ? "عدد الحجوزات حسب تاريخ الإنشاء؛ القيم النقدية تبقى مفصولة حسب العملة في الجداول." : "Booking counts by creation date; monetary values remain separated by currency in tables."}>
                <SimpleBarChart variant="line" data={(analytics.FINANCIAL.bookings?.timeSeries || []).map((row) => ({ label: row.period, value: row.bookingsCount || 0 }))} emptyLabel={isArabic ? "لا توجد بيانات" : "No data"} />
              </PublicSectionCard>
            </div>
            {comparePeriods && analytics.FINANCIAL.comparison?.status !== "NOT_REQUESTED" && (
              <PublicSectionCard title={isArabic ? "مقارنة الفترة السابقة" : "Previous-period comparison"} subtitle={isArabic ? "القيم مصدرها عقد التحليلات ولا تُدمج العملات." : "Values come from the analytics contract; currencies are never combined."}>
                <UniversalTable
                  lang={lang}
                  data={analytics.FINANCIAL.comparison?.netCollected || []}
                  columns={[
                    { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                    { header: isArabic ? "الحالي" : "Current", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.current }]} /> },
                    { header: isArabic ? "السابق" : "Previous", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.previous }]} /> },
                    { header: isArabic ? "الفرق" : "Difference", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.difference }]} /> },
                    { header: isArabic ? "التغير" : "Change", render: (row) => row.percentChange == null ? "—" : `${row.percentChange}%` },
                  ]}
                  emptyMessage={isArabic ? "لا توجد مقارنة متاحة" : "No comparison available"}
                />
              </PublicSectionCard>
            )}
          </section>
        )}

        {activeTab === "ADVANCE" && !analyticsLoading && !analyticsError && analytics.ADVANCE && (
          <section className="space-y-5" data-testid="advance-analytics">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <ReportKpiCard icon={WalletCards} label={isArabic ? "الرصيد المتاح الحالي" : "Current available balance"} value={<CurrencyAmounts values={(analytics.ADVANCE.data?.currentBalances || []).map((row) => ({ currency: row.currency, amount: row.availableAmount }))} />} tone="emerald" hint={isArabic ? "الرصيد الحالي" : "Current snapshot"} />
              <ReportKpiCard icon={Clock3} label={isArabic ? "الرصيد المحجوز الحالي" : "Current reserved balance"} value={<CurrencyAmounts values={(analytics.ADVANCE.data?.currentBalances || []).map((row) => ({ currency: row.currency, amount: row.reservedAmount }))} />} tone="amber" hint={isArabic ? "الرصيد الحالي" : "Current snapshot"} />
              <ReportKpiCard icon={Banknote} label={isArabic ? "الشحن خلال الفترة" : "Top-ups in period"} value={<CurrencyAmounts values={analytics.ADVANCE.data?.topUps} />} tone="blue" hint={isArabic ? "حركة Ledger، وليست مبيعات" : "Ledger flow, not sales"} />
            </div>
            <PublicSectionCard title={isArabic ? "حركات الرصيد المقدم" : "Advance balance movements"} subtitle={isArabic ? "الحركات غير القابلة للتعديل حسب النوع والاتجاه." : "Immutable movements by type and direction."}>
              <UniversalTable
                lang={lang}
                data={analytics.ADVANCE.data?.ledgerMovements || []}
                columns={[
                  { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                  { header: isArabic ? "النوع" : "Type", render: (row) => getAdminDisplayLabel(row.entryType, isArabic) },
                  { header: isArabic ? "الاتجاه" : "Direction", render: (row) => getAdminDisplayLabel(row.direction, isArabic, "—", "direction") },
                  { header: isArabic ? "الحركات" : "Movements", accessor: "movementsCount" },
                  { header: isArabic ? "المبلغ" : "Amount", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.amount }]} /> },
                ]}
                emptyMessage={isArabic ? "لا توجد حركات ضمن الفترة" : "No movements in this period"}
              />
            </PublicSectionCard>
          </section>
        )}

        {activeTab === "PRODUCTS" && !analyticsLoading && !analyticsError && analytics.PRODUCTS && (
          <section className="space-y-5" data-testid="product-analytics">
            <div className="grid gap-5 xl:grid-cols-2">
              <PublicSectionCard title={isArabic ? "الخدمات حسب عدد الحجوزات" : "Services by bookings"} subtitle={isArabic ? "من لقطة التسعير وقت الحجز، دون تكرار إجمالي الحجز." : "From booking-time pricing snapshots without copying the booking total."}>
                <SimpleBarChart data={(analytics.PRODUCTS.data?.rankings || []).slice(0, 10).map((row) => ({ label: `${getAdminDisplayLabel(row.sourceType, isArabic)} · ${String(row.sourceId).slice(-6)}`, value: row.bookingsCount || 0 }))} emptyLabel={isArabic ? "لا توجد لقطات خدمة مؤهلة" : "No eligible service snapshots"} />
              </PublicSectionCard>
              <ReportKpiCard icon={AlertTriangle} label={isArabic ? "أسطر بدون قيمة مبيعات" : "Lines without sales value"} value={analytics.PRODUCTS.dataQuality?.missingValueLines ?? "—"} tone="amber" hint={isArabic ? "تنبيه جودة بيانات، وليس قيمة مالية." : "Data-quality alert, not a financial value."} />
            </div>
            <UniversalTable
              lang={lang}
              data={analytics.PRODUCTS.data?.rankings || []}
              columns={[
                { header: isArabic ? "النوع" : "Type", render: (row) => getAdminDisplayLabel(row.sourceType, isArabic) },
                { header: isArabic ? "معرّف اللقطة" : "Snapshot ID", accessor: "sourceId" },
                { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount" },
                { header: isArabic ? "الوحدات" : "Units", accessor: "units" },
                { header: isArabic ? "المستفيدون" : "Travelers", accessor: "travelers" },
                { header: isArabic ? "قيمة اللقطة" : "Snapshot value", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.salesValue }]} /> },
              ]}
              emptyMessage={isArabic ? "لا توجد منتجات مطابقة" : "No matching products"}
            />
          </section>
        )}

        {activeTab === "SALES" && !analyticsLoading && !analyticsError && analytics.SALES && (
          <section className="space-y-5" data-testid="sales-attribution-analytics">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-black text-slate-900">{isArabic ? "تحليل المبيعات والوكلاء" : "Sales & agents analysis"}</h2>
                <p className="mt-1 text-sm text-slate-500">{isArabic ? "المبيعات حسب تاريخ الحجز، والتحصيل حسب تاريخ الحدث المالي المؤكد." : "Sales use booking date; collections use confirmed financial-event date."}</p>
              </div>
              {!filters.currency && salesCurrencies.length > 1 && (
                <Form.Select aria-label="salesAnalyticsCurrency" className="w-auto" value={salesCurrency} onChange={(event) => setSalesCurrency(event.target.value)}>
                  <option value="">{isArabic ? "اختر العملة" : "Choose currency"}</option>
                  {salesCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
                </Form.Select>
              )}
            </div>
            {!visibleSalesCurrency ? (
              <EmptyState title={isArabic ? "اختر عملة لعرض تحليل الوكلاء" : "Choose a currency to view agent analytics"} description={isArabic ? "لا تُدمج العملات في الرسوم أو ترتيب الوكلاء." : "Currencies are not combined in charts or agent rankings."} />
            ) : <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <ReportKpiCard icon={Users} label={isArabic ? "وكلاء بمبيعات منسوبة" : "Agents with attributed sales"} value={new Set(salesAgentRows.map((row) => row.salesAgent?.userId).filter(Boolean)).size} tone="violet" hint={isArabic ? "ضمن العملة المحددة فقط." : "For the selected currency only."} />
                {salesChannelRows.map((row) => (
                  <ReportKpiCard key={row.channel} icon={CircleDollarSign} label={getAdminDisplayLabel(row.channel, isArabic)} value={<CurrencyAmounts values={[{ currency: row.currency, amount: row.bookingValue }]} />} tone={row.channel === "AGENT" ? "violet" : row.channel === "ADMIN" ? "blue" : "emerald"} hint={`${row.bookingsCount || 0} ${isArabic ? "حجز" : "bookings"}`} />
                ))}
              </div>
              <div className="grid gap-5 xl:grid-cols-2">
                <PublicSectionCard title={isArabic ? "توزيع قيمة المبيعات حسب القناة" : "Sales value by channel"} subtitle={`${visibleSalesCurrency} · ${isArabic ? "لا تُجمع العملات" : "currencies are not combined"}`}>
                  <SimpleBarChart variant="donut" data={salesChannelRows.map((row) => ({ label: getAdminDisplayLabel(row.channel, isArabic), value: row.bookingValue || 0 }))} valueFormatter={(value) => `${value} ${visibleSalesCurrency}`} emptyLabel={isArabic ? "لا توجد مبيعات منسوبة لهذه العملة" : "No attributed sales for this currency"} />
                </PublicSectionCard>
                <PublicSectionCard title={isArabic ? "أفضل الوكلاء حسب قيمة المبيعات" : "Top agents by sales value"} subtitle={isArabic ? "أفضل 10 ضمن العملة المحددة." : "Top 10 within the selected currency."}>
                  <SimpleBarChart data={[...salesAgentRows].filter((row) => row.bookingValue != null).sort((left, right) => right.bookingValue - left.bookingValue || right.bookingsCount - left.bookingsCount).slice(0, 10).map((row) => ({ label: row.agentName, value: row.bookingValue }))} valueFormatter={(value) => `${value} ${visibleSalesCurrency}`} emptyLabel={isArabic ? "لا توجد مبيعات وكلاء منسوبة" : "No attributed agent sales"} />
                </PublicSectionCard>
                <PublicSectionCard title={isArabic ? "أفضل الوكلاء حسب عدد الحجوزات" : "Top agents by booking count"} subtitle={isArabic ? "الترتيب لا يستنتج أي وكيل من صاحب الحجز." : "No agent is inferred from booking ownership."}>
                  <SimpleBarChart data={[...salesAgentRows].filter((row) => row.bookingsCount != null).sort((left, right) => right.bookingsCount - left.bookingsCount || right.bookingValue - left.bookingValue).slice(0, 10).map((row) => ({ label: row.agentName, value: row.bookingsCount }))} emptyLabel={isArabic ? "لا توجد حجوزات وكلاء منسوبة" : "No attributed agent bookings"} />
                </PublicSectionCard>
                <PublicSectionCard title={isArabic ? "أفضل الوكلاء حسب صافي التحصيل" : "Top agents by net collection"} subtitle={isArabic ? "التحصيل المؤكد ناقص الاسترداد المؤكد؛ لا يشمل الدفع الآجل أو الرصيد المقدم." : "Confirmed CAPTURE less REFUND; excludes CREDIT and advance balance."}>
                  <SimpleBarChart data={[...salesAgentRows].filter((row) => row.netCollected != null).sort((left, right) => right.netCollected - left.netCollected || right.grossCaptured - left.grossCaptured).slice(0, 10).map((row) => ({ label: row.agentName, value: row.netCollected }))} valueFormatter={(value) => `${value} ${visibleSalesCurrency}`} emptyLabel={isArabic ? "لا يوجد تحصيل وكلاء مؤكد" : "No confirmed agent collections"} />
                </PublicSectionCard>
              </div>
              <PublicSectionCard title={isArabic ? "تفاصيل المبيعات حسب قناة البيع" : "Sales-channel detail"} subtitle={isArabic ? "الحجوزات المؤكدة والملغاة منفصلة؛ قيمة الحجز لا تُخلط مع التحصيل." : "Confirmed and cancelled bookings are separate; booking value is not mixed with collection."}>
                <UniversalTable lang={lang} data={salesChannelRows} columns={[
                  { header: isArabic ? "القناة" : "Channel", render: (row) => getAdminDisplayLabel(row.channel, isArabic) },
                  { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount" },
                  { header: isArabic ? "قيمة الحجوزات" : "Booking value", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.bookingValue }]} /> },
                  { header: isArabic ? "المؤكدة" : "Confirmed", accessor: "confirmedBookingsCount" },
                  { header: isArabic ? "المبيعات المؤكدة" : "Confirmed sales", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.confirmedSales }]} /> },
                  { header: isArabic ? "الملغاة" : "Cancelled", accessor: "cancelledBookingsCount" },
                  { header: isArabic ? "قيمة الملغى" : "Cancelled value", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.cancelledBookingValue }]} /> },
                  { header: isArabic ? "التفاصيل" : "Details", render: (row) => <ActionButton action="view" showLabel label={isArabic ? "الحجوزات" : "Bookings"} onClick={() => loadSalesDetails({ salesChannel: row.channel })} /> },
                ]} emptyMessage={isArabic ? "لا توجد قنوات مبيعات منسوبة لهذه العملة" : "No attributed sales channels for this currency"} />
              </PublicSectionCard>
              <PublicSectionCard title={isArabic ? "تفاصيل ترتيب الوكلاء" : "Agent ranking detail"} subtitle={isArabic ? "التصدير يطابق العملة والفلاتر الحالية، وزر الحجوزات يفتح نطاق الوكيل الموثوق." : "Export matches the current currency and filters; Bookings opens the trusted agent scope."}>
                <div className="mb-4"><ExportTableButtons data={salesAgentRows} columns={salesAgentColumns} fileName="sales-attribution-report" lang={lang} title={isArabic ? "تحليل المبيعات والوكلاء" : "Sales and agents analysis"} /></div>
                <UniversalTable lang={lang} data={salesAgentRows} columns={salesAgentColumns} getRowKey={(row) => `${row.salesAgent?.userId || row.agentName}:${row.currency}`} emptyMessage={isArabic ? "لا توجد بيانات وكلاء منسوبة ضمن الفلاتر" : "No attributed agent data for these filters"} />
              </PublicSectionCard>
              {(salesDetailsLoading || salesDetailsError || salesDetails) && (
                <PublicSectionCard title={isArabic ? "الحجوزات والمعاملات المرتبطة" : "Related bookings & transactions"} subtitle={isArabic ? "الحجوزات حسب تاريخ إنشائها؛ المعاملات حسب أحداث التحصيل والاسترداد المؤكدة فقط." : "Bookings use creation date; transactions use confirmed CAPTURE and REFUND events only."}>
                  <LoadingOverlay show={salesDetailsLoading} text={isArabic ? "جاري تحميل التفاصيل..." : "Loading details..."} />
                  <ErrorOverlay show={Boolean(salesDetailsError)} message={salesDetailsError} />
                  {!salesDetailsLoading && !salesDetailsError && salesDetails && <div className="space-y-5" data-testid="sales-attribution-drilldown">
                    <UniversalTable lang={lang} data={salesDetails.items || []} columns={[
                      { header: isArabic ? "رقم الحجز" : "Booking number", accessor: "bookingNumber" },
                      { header: isArabic ? "الحالة" : "Status", render: (row) => getAdminDisplayLabel(row.bookingStatus, isArabic) },
                      { header: isArabic ? "حالة الدفع" : "Payment status", render: (row) => getAdminDisplayLabel(row.paymentStatus, isArabic) },
                      { header: isArabic ? "العميل" : "Customer", render: (row) => row.customer?.name || row.customer?.email || "—", wrap: true },
                      { header: isArabic ? "قيمة الحجز" : "Booking value", render: (row) => <CurrencyAmounts values={[{ currency: row.pricing?.currency || visibleSalesCurrency, amount: row.pricing?.total ?? row.pricing?.totalPrice }]} /> },
                      { header: isArabic ? "تاريخ الحجز" : "Booking date", render: (row) => row.createdAt ? new Date(row.createdAt).toLocaleDateString(lang) : "—" },
                    ]} emptyMessage={isArabic ? "لا توجد حجوزات مطابقة لهذا النطاق" : "No bookings match this scope"} />
                    <UniversalTable lang={lang} data={salesDetails.transactions || []} columns={[
                      { header: isArabic ? "طريقة الدفع" : "Payment method", render: (row) => getAdminDisplayLabel(row.methodCode, isArabic) },
                      { header: isArabic ? "المزوّد" : "Provider", accessor: "providerCode" },
                      { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                      { header: isArabic ? "الأحداث المالية" : "Financial events", render: (row) => (row.financialEvents || []).map((event) => `${getAdminDisplayLabel(event.type, isArabic)}: ${event.amount} ${event.currency || row.currency}`).join(" · ") || "—", wrap: true },
                    ]} emptyMessage={isArabic ? "لا توجد معاملات نقدية مؤكدة ضمن نطاق التحصيل" : "No confirmed cash transactions in the collection scope"} />
                    {(salesDetails.pagination?.pages || 1) > 1 && <div className="flex flex-wrap items-center justify-between gap-3" aria-label={isArabic ? "ترقيم صفحات الحجوزات" : "Booking pagination"}>
                      <ActionButton action="back" showLabel label={isArabic ? "السابق" : "Previous"} disabled={salesDetails.pagination.page <= 1} onClick={() => loadSalesDetails(salesDetails.selection, salesDetails.pagination.page - 1)} />
                      <span className="text-sm text-slate-600" aria-live="polite">{isArabic ? `صفحة ${salesDetails.pagination.page} من ${salesDetails.pagination.pages} · ${salesDetails.pagination.total} حجز` : `Page ${salesDetails.pagination.page} of ${salesDetails.pagination.pages} · ${salesDetails.pagination.total} bookings`}</span>
                      <ActionButton action="view" showLabel label={isArabic ? "التالي" : "Next"} disabled={salesDetails.pagination.page >= salesDetails.pagination.pages} onClick={() => loadSalesDetails(salesDetails.selection, salesDetails.pagination.page + 1)} />
                    </div>}
                  </div>}
                </PublicSectionCard>
              )}
              <div className="grid gap-5 xl:grid-cols-2">
                <PublicSectionCard title={isArabic ? "الحجوزات التاريخية غير المنسوبة" : "Unattributed historical bookings"} subtitle={isArabic ? "تبقى منفصلة ولا تُنسب إلى وكيل بالتخمين." : "Kept separate; no agent is inferred."}>
                  <UniversalTable lang={lang} data={(sales?.bookings?.unattributed || []).filter((row) => row.currency === visibleSalesCurrency)} columns={[
                    { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                    { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount" },
                    { header: isArabic ? "القيمة" : "Value", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.bookingValue }]} /> },
                    { header: isArabic ? "مؤكدة" : "Confirmed", accessor: "confirmedBookingsCount" },
                    { header: isArabic ? "ملغاة" : "Cancelled", accessor: "cancelledBookingsCount" },
                  ]} emptyMessage={isArabic ? "لا توجد حجوزات غير منسوبة لهذه العملة" : "No unattributed bookings for this currency"} />
                </PublicSectionCard>
                <PublicSectionCard title={isArabic ? "المعاملات غير المنسوبة" : "Unattributed transactions"} subtitle={isArabic ? "دفعات لا يمكن إثبات ربطها بحجز منسوب." : "Payments that cannot be proven linked to an attributed booking."}>
                  <UniversalTable lang={lang} data={(sales?.cashFlow?.unattributed || []).filter((row) => row.currency === visibleSalesCurrency)} columns={[
                    { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
                    { header: getAdminDisplayLabel("capture", isArabic), render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.grossCaptured }]} /> },
                    { header: getAdminDisplayLabel("refund", isArabic), render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.confirmedRefunded }]} /> },
                    { header: isArabic ? "صافي التحصيل" : "Net collected", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.netCollected }]} /> },
                  ]} emptyMessage={isArabic ? "لا توجد معاملات غير منسوبة لهذه العملة" : "No unattributed transactions for this currency"} />
                </PublicSectionCard>
              </div>
            </>}
          </section>
        )}

        {activeTab === "PARTIES" && !analyticsLoading && !analyticsError && analytics.PARTIES && (
          <section className="space-y-5" data-testid="party-analytics">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <ReportKpiCard icon={Users} label={isArabic ? "إجمالي العملاء" : "Total customers"} value={analytics.PARTIES.data?.CUSTOMER?.total ?? "—"} tone="blue" />
              <ReportKpiCard icon={Users} label={isArabic ? "إجمالي الوكلاء" : "Total agents"} value={analytics.PARTIES.data?.AGENT?.total ?? "—"} tone="violet" />
              <ReportKpiCard icon={CheckCircle2} label={isArabic ? "عملاء جدد خلال الفترة" : "New customers in period"} value={analytics.PARTIES.customerAnalytics?.newDuringPeriod ?? "—"} tone="emerald" />
              <ReportKpiCard icon={CreditCard} label={isArabic ? "وكلاء مفعّل لهم CREDIT" : "Agents with CREDIT enabled"} value={analytics.PARTIES.data?.AGENT?.creditEnabled ?? "—"} tone="amber" />
            </div>
            <PublicSectionCard title={isArabic ? "العملاء الأعلى قيمة للحجوزات" : "Customers by booking value"} subtitle={isArabic ? "يرتبط الترتيب بصاحب الحجز فقط، ولا ينسب مبيعات إلى وكيل." : "Ranking is tied only to the booking owner; no sales are attributed to agents."}>
              <UniversalTable
                lang={lang}
                data={analytics.PARTIES.customerAnalytics?.rankings?.byBookingValue || []}
                columns={[
                  { header: isArabic ? "معرّف العميل" : "Customer ID", accessor: "customerId" },
                  { header: isArabic ? "الحجوزات" : "Bookings", accessor: "bookingsCount" },
                  { header: isArabic ? "القيمة" : "Value", render: (row) => <CurrencyAmounts values={[{ currency: row.currency, amount: row.bookingValue }]} /> },
                ]}
                emptyMessage={isArabic ? "لا توجد حجوزات عملاء مطابقة" : "No matching customer bookings"}
              />
            </PublicSectionCard>
            <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">{isArabic ? "ترتيب مبيعات الوكلاء غير معروض لغياب إسناد مبيعات تاريخي موثوق." : "Agent sales ranking is intentionally unavailable because historical sales attribution is not reliable."}</p>
          </section>
        )}

        {activeTab === "OPERATIONS" && !analyticsLoading && !analyticsError && analytics.OPERATIONS && (
          <section className="grid gap-5 xl:grid-cols-2" data-testid="operations-analytics">
            <PublicSectionCard title={isArabic ? "حالات تنفيذ الخدمات" : "Fulfillment status"} subtitle={isArabic ? "مستمد من حالة التنفيذ، مستقلة عن الحالة المالية." : "Derived from fulfillment state and separate from financial state."}>
              <SimpleBarChart data={metricChart(analytics.OPERATIONS.data?.fulfillment?.byStatus, fulfillmentLabels, isArabic)} emptyLabel={isArabic ? "لا توجد بيانات تشغيلية" : "No operational data"} />
            </PublicSectionCard>
            <PublicSectionCard title={isArabic ? "التنبيهات التشغيلية" : "Operational alerts"} subtitle={isArabic ? "تابع التفاصيل والإجراءات من مركز العمليات." : "Follow detail and actions in the Operations Center."}>
              <div className="grid gap-3 sm:grid-cols-2">
                <ReportKpiCard label={isArabic ? "تحتاج إلى تدخل" : "Attention required"} value={analytics.OPERATIONS.data?.attentionRequired || 0} tone="rose" icon={AlertTriangle} />
                <ReportKpiCard label={isArabic ? "حالات التنفيذ" : "Fulfillment states"} value={Object.values(analytics.OPERATIONS.data?.fulfillment?.byStatus || {}).reduce((total, value) => total + (Number(value) || 0), 0)} tone="blue" icon={CalendarDays} />
              </div>
              <div className="mt-4"><ActionButton action="view" showLabel label={isArabic ? "فتح مركز العمليات" : "Open Operations Center"} onClick={() => { window.location.assign("/admin/operations"); }} /></div>
            </PublicSectionCard>
          </section>
        )}
      </div>
    </div>
  );
}

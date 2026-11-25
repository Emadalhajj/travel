import { useEffect, useMemo, useState } from "react";
import { Form } from "react-bootstrap";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  BarChart3,
  CheckCircle2,
  CreditCard,
  TriangleAlert,
  Users,
  WalletCards,
} from "lucide-react";

import ReportKpiCard from "../../Components/admin/reports/ReportKpiCard";
import CurrencyAmounts from "../../Components/admin/reports/CurrencyAmounts";
import FinancialDataQualityNotice from "../../Components/admin/reports/FinancialDataQualityNotice";
import SimpleBarChart from "../../Components/admin/reports/SimpleBarChart";
import ActionButton from "../../Components/common/buttons/ActionButton";
import UniversalTabs from "../../Components/common/UniversalTabs";
import EmptyState from "../../Components/shared/common/EmptyState";
import ErrorOverlay from "../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../Components/common/feedback/LoadingOverlay";
import PageHeader from "../../Components/layout/PageHeader";
import {
  apiGetCoreAnalytics,
  apiGetExtendedAnalytics,
  apiGetReportsOverview,
} from "../../services/api/admin/reports";
import { getAdminDisplayLabel } from "../../Utils/adminDisplayLabels";

const payload = (response) => response?.data?.data || response?.data || null;

export default function DashboardOverview() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const isArabic = (i18n.language || "ar") === "ar";
  const [overview, setOverview] = useState(null);
  const [core, setCore] = useState(null);
  const [extended, setExtended] = useState({});
  const [activeTab, setActiveTab] = useState("OVERVIEW");
  const [extendedLoading, setExtendedLoading] = useState(false);
  const [trendCurrency, setTrendCurrency] = useState("");
  const [salesCurrency, setSalesCurrency] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [analyticsError, setAnalyticsError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const loadDashboard = async () => {
      setLoading(true);
      setError("");
      setAnalyticsError("");
      const requestConfig = { signal: controller.signal };
      const results = await Promise.allSettled([
        apiGetReportsOverview({}, requestConfig),
        apiGetCoreAnalytics({}, requestConfig),
      ]);
      if (!active) return;

      const [overviewResult, coreResult] = results;
      if (overviewResult.status === "rejected") {
        setError(
          overviewResult.reason?.response?.data?.message ||
            overviewResult.reason?.message ||
            (isArabic
              ? "تعذر تحميل ملخص لوحة الإدارة"
              : "Unable to load the admin overview"),
        );
      } else {
        setOverview(payload(overviewResult.value));
      }
      setCore(
        coreResult.status === "fulfilled" ? payload(coreResult.value) : null,
      );
      if (
        coreResult.status === "rejected" &&
        coreResult.reason?.code !== "ERR_CANCELED"
      ) {
        setAnalyticsError(
          isArabic
            ? "تعذر تحميل التحليلات الأساسية. يظل ملخص المعاملات متاحًا."
            : "Core analytics could not be loaded. The transaction overview remains available.",
        );
      }
      setLoading(false);
    };

    loadDashboard().catch((requestError) => {
      if (!active || requestError?.code === "ERR_CANCELED") return;
      setError(
        requestError.message ||
          (isArabic ? "تعذر تحميل لوحة الإدارة" : "Unable to load dashboard"),
      );
      setLoading(false);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [isArabic]);

  useEffect(() => {
    const domain = {
      ADVANCE: "ADVANCE_BALANCES",
      PARTIES: "PARTIES",
      PRODUCTS: "PRODUCTS",
      OPERATIONS: "OPERATIONS",
      SALES: "SALES_ATTRIBUTION",
    }[activeTab];
    if (!domain || extended[activeTab]) return undefined;
    const controller = new AbortController();
    let active = true;
    setExtendedLoading(true);
    setAnalyticsError("");
    apiGetExtendedAnalytics(domain, {}, { signal: controller.signal })
      .then((response) => {
        if (active)
          setExtended((current) => ({
            ...current,
            [activeTab]: payload(response),
          }));
      })
      .catch((requestError) => {
        if (active && requestError?.code !== "ERR_CANCELED")
          setAnalyticsError(
            requestError.response?.data?.message ||
              requestError.message ||
              (isArabic
                ? "تعذر تحميل هذا القسم التحليلي"
                : "Unable to load this analytics section"),
          );
      })
      .finally(() => {
        if (active) setExtendedLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeTab, extended, isArabic]);

  const quickActions = [
    {
      path: "/admin/operations",
      label: isArabic ? "مركز العمليات" : "Operations",
    },
    {
      path: "/admin/reports",
      label: isArabic ? "التقارير والتحليلات" : "Reports & analytics",
    },
    {
      path: "/admin/payments",
      label: isArabic ? "المركز المالي" : "Financial center",
    },
    {
      path: "/admin/inventory",
      label: isArabic ? "إدارة المخزون" : "Inventory",
    },
  ];
  const operationalBookings = overview?.reports?.bookings;
  const advance = extended.ADVANCE?.data;
  const parties = extended.PARTIES?.data;
  const productRankings = extended.PRODUCTS?.data?.rankings || [];
  const sales = extended.SALES?.data;
  const bookingTrend = useMemo(
    () =>
      (core?.bookings?.timeSeries || []).map((row) => ({
        label: row.period,
        value: row.bookingsCount || 0,
      })),
    [core],
  );
  const cashCurrencies = useMemo(
    () =>
      [
        ...new Set(
          (core?.payments?.cashFlow?.timeSeries || []).flatMap((row) =>
            (row.amounts || []).map((amount) => amount.currency),
          ),
        ),
      ].sort(),
    [core],
  );
  const visibleTrendCurrency =
    trendCurrency || (cashCurrencies.length === 1 ? cashCurrencies[0] : "");
  const collectionTrend = useMemo(
    () =>
      !visibleTrendCurrency
        ? []
        : (core?.payments?.cashFlow?.timeSeries || []).map((row) => {
            const amount = (row.amounts || []).find(
              (item) => item.currency === visibleTrendCurrency,
            );
            return { label: row.period, value: amount?.netCollected ?? 0 };
          }),
    [core, visibleTrendCurrency],
  );
  const paymentStatus = Object.entries(
    overview?.reports?.payments?.transactions || {},
  )
    .filter(([key]) => ["successful", "failed", "pending"].includes(key))
    .map(([key, value]) => ({
      label: getAdminDisplayLabel(key, isArabic),
      value,
    }));
  const productChart = productRankings.slice(0, 6).map((row) => ({
    label: `${getAdminDisplayLabel(row.sourceType, isArabic)} · ${String(row.sourceId).slice(-6)}`,
    value: row.bookingsCount || 0,
  }));
  const salesCurrencies = useMemo(
    () =>
      [
        ...new Set(
          [
            ...(sales?.bookings?.byChannel || []),
            ...(sales?.cashFlow?.byChannel || []),
          ]
            .map((row) => row.currency)
            .filter(Boolean),
        ),
      ].sort(),
    [sales],
  );
  const visibleSalesCurrency =
    salesCurrency || (salesCurrencies.length === 1 ? salesCurrencies[0] : "");
  const salesByChannel = useMemo(
    () =>
      !visibleSalesCurrency
        ? []
        : (sales?.bookings?.byChannel || []).filter(
            (row) => row.currency === visibleSalesCurrency,
          ),
    [sales, visibleSalesCurrency],
  );
  const topSalesAgents = useMemo(
    () =>
      !visibleSalesCurrency
        ? []
        : (sales?.bookings?.byAgent || [])
            .filter((row) => row.currency === visibleSalesCurrency)
            .sort(
              (left, right) =>
                right.bookingValue - left.bookingValue ||
                right.bookingsCount - left.bookingsCount,
            )
            .slice(0, 5),
    [sales, visibleSalesCurrency],
  );
  const attributedAgentsCount = useMemo(
    () =>
      new Set(
        (sales?.bookings?.byAgent || [])
          .map((row) => row.salesAgent?.userId)
          .filter(Boolean),
      ).size,
    [sales],
  );
  const tabs = [
    { value: "OVERVIEW", label: isArabic ? "نظرة عامة" : "Overview" },
    {
      value: "PRODUCTS",
      label: isArabic ? "البرامج والخدمات" : "Programs & services",
    },
    {
      value: "PARTIES",
      label: isArabic ? "العملاء والوكلاء" : "Customers & agents",
    },
    {
      value: "SALES",
      label: isArabic ? "المبيعات والوكلاء" : "Sales & agents",
    },
    {
      value: "ADVANCE",
      label: isArabic ? "الرصيد المقدم" : "Advance balances",
    },
    { value: "OPERATIONS", label: isArabic ? "التنبيهات" : "Alerts" },
  ];

  return (
    <div
      className="container-fluid position-relative py-3"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <LoadingOverlay
        show={loading}
        text={
          isArabic
            ? "جاري تحميل لوحة التحليلات..."
            : "Loading analytics dashboard..."
        }
      />
      <PageHeader
        titleAr="لوحة التحكم"
        titleEn="Admin Dashboard"
        subtitleAr="مؤشرات الحجوزات والتحصيل والتنفيذ من مصادر الخادم المعتمدة."
        subtitleEn="Booking, collection, and fulfillment indicators from approved server sources."
      />
      <ErrorOverlay show={!loading && Boolean(error)} message={error} />
      {!loading && !error && !overview && (
        <EmptyState
          title={
            isArabic ? "لا توجد بيانات متاحة" : "No overview data available"
          }
        />
      )}

      {!loading && !error && overview && (
        <div className="space-y-5">
          <FinancialDataQualityNotice
            dataQuality={overview.payments?.dataQuality}
            isArabic={isArabic}
          />
          {analyticsError && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {analyticsError}
            </div>
          )}
          <section aria-labelledby="overview-kpis">
            <h2 id="overview-kpis" className="mb-3 h5 fw-bold text-slate-800">
              {isArabic ? "المؤشرات الرئيسية" : "Key indicators"}
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
              <ReportKpiCard
                label={isArabic ? "إجمالي الحجوزات" : "Total bookings"}
                value={overview.bookings?.total || 0}
                tone="blue"
                icon={BarChart3}
              />
              <ReportKpiCard
                label={isArabic ? "الحجوزات المؤكدة" : "Confirmed bookings"}
                value={overview.bookings?.confirmed || 0}
                tone="emerald"
                icon={CheckCircle2}
              />
              <ReportKpiCard
                label={isArabic ? "قيمة الحجوزات" : "Booking value"}
                value={
                  <CurrencyAmounts
                    values={
                      core?.bookings?.bookingValue ||
                      overview.payments?.bookingMetrics?.bookingValue
                    }
                  />
                }
                tone="violet"
                icon={CreditCard}
              />
              <ReportKpiCard
                label={isArabic ? "صافي التحصيل" : "Net collected"}
                value={
                  <CurrencyAmounts
                    values={
                      core?.payments?.cashFlow?.totals?.map(
                        ({ currency, netCollected }) => ({
                          currency,
                          amount: netCollected,
                        }),
                      ) || overview.payments?.cashFlowMetrics?.netCollected
                    }
                  />
                }
                tone="emerald"
                icon={CreditCard}
              />
              <ReportKpiCard
                label={isArabic ? "المديونيات المتبقية" : "Outstanding debt"}
                value={
                  <CurrencyAmounts
                    values={core?.debts?.totalRemainingByCurrency}
                  />
                }
                tone="amber"
                icon={WalletCards}
              />
              <ReportKpiCard
                label={isArabic ? "تحتاج إلى تدخل" : "Attention required"}
                value={overview.bookings?.attentionRequired || 0}
                tone="rose"
                icon={TriangleAlert}
              />
              <ReportKpiCard
                label={isArabic ? "الخدمات المحجوزة" : "Booked services"}
                value={
                  operationalBookings?.serviceMetrics?.totalBookedServices || 0
                }
                tone="blue"
                icon={BarChart3}
              />
            </div>
          </section>

          <UniversalTabs
            items={tabs}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel={isArabic ? "أقسام لوحة التحكم" : "Dashboard sections"}
            dir={isArabic ? "rtl" : "ltr"}
          />
          {activeTab === "OVERVIEW" && (
            <>
              <section className="grid gap-5 xl:grid-cols-2">
                <article className="rounded-3xl border bg-white p-4 shadow-sm">
                  <h2 className="mb-1 text-base font-black text-slate-900">
                    {isArabic
                      ? "اتجاه المبيعات والحجوزات"
                      : "Sales & booking trend"}
                  </h2>
                  <p className="mb-3 text-sm text-slate-500">
                    {isArabic
                      ? "عدد الحجوزات حسب تاريخ الإنشاء؛ لا يجمع عملات مختلفة."
                      : "Booking counts by creation date; currencies are never combined."}
                  </p>
                  <SimpleBarChart
                    variant="line"
                    data={bookingTrend}
                    emptyLabel={
                      isArabic
                        ? "لا توجد بيانات للفترة"
                        : "No data for this period"
                    }
                  />
                </article>
                <article className="rounded-3xl border bg-white p-4 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="mb-1 text-base font-black text-slate-900">
                        {isArabic
                          ? "صافي التحصيل عبر الزمن"
                          : "Net collections over time"}
                      </h2>
                      <p className="text-sm text-slate-500">
                        {isArabic
                          ? "معروض لكل عملة على حدة."
                          : "Shown one currency at a time."}
                      </p>
                    </div>
                    {cashCurrencies.length > 1 && (
                      <Form.Select
                        aria-label="trendCurrency"
                        className="w-auto"
                        value={trendCurrency}
                        onChange={(event) =>
                          setTrendCurrency(event.target.value)
                        }
                      >
                        <option value="">
                          {isArabic ? "اختر العملة" : "Choose currency"}
                        </option>
                        {cashCurrencies.map((currency) => (
                          <option key={currency} value={currency}>
                            {currency}
                          </option>
                        ))}
                      </Form.Select>
                    )}
                  </div>
                  <SimpleBarChart
                    variant="line"
                    data={collectionTrend}
                    valueFormatter={(value) =>
                      `${value} ${visibleTrendCurrency}`
                    }
                    emptyLabel={
                      cashCurrencies.length > 1 && !visibleTrendCurrency
                        ? isArabic
                          ? "اختر عملة لعرض التحصيل دون دمج العملات."
                          : "Choose a currency to view collections without combining currencies."
                        : isArabic
                          ? "لا توجد تدفقات مؤكدة"
                          : "No confirmed cash flow"
                    }
                  />
                </article>
              </section>

              <section className="grid gap-5 xl:grid-cols-2">
                <article className="rounded-3xl border bg-white p-4 shadow-sm">
                  <h2 className="mb-3 text-base font-black text-slate-900">
                    {isArabic
                      ? "حالات معاملات الدفع"
                      : "Payment transaction status"}
                  </h2>
                  <SimpleBarChart
                    variant="donut"
                    data={paymentStatus}
                    emptyLabel={
                      isArabic ? "لا توجد معاملات" : "No transactions"
                    }
                  />
                </article>
              </section>
            </>
          )}

          {activeTab !== "OVERVIEW" && extendedLoading && (
            <LoadingOverlay
              show
              text={isArabic ? "جاري تحميل القسم..." : "Loading section..."}
            />
          )}
          {activeTab !== "OVERVIEW" && analyticsError && (
            <ErrorOverlay show message={analyticsError} />
          )}
          {activeTab === "PRODUCTS" &&
            !extendedLoading &&
            extended.PRODUCTS && (
              <section className="rounded-3xl border bg-white p-5 shadow-sm">
                <h2 className="mb-1 text-lg font-black text-slate-900">
                  {isArabic
                    ? "البرامج والخدمات الأكثر حجزًا"
                    : "Top programs & services"}
                </h2>
                <p className="mb-4 text-sm text-slate-500">
                  {isArabic
                    ? "من لقطات التسعير، من دون مضاعفة إجمالي قيمة الحجز."
                    : "From pricing snapshots, without duplicating booking totals."}
                </p>
                <SimpleBarChart
                  data={productChart}
                  emptyLabel={
                    isArabic
                      ? "لا تتوفر لقطات خدمة كافية"
                      : "No sufficient service snapshots"
                  }
                />
              </section>
            )}
          {activeTab === "PARTIES" && !extendedLoading && extended.PARTIES && (
            <section className="grid gap-4 md:grid-cols-3">
              <ReportKpiCard
                label={isArabic ? "العملاء" : "Customers"}
                value={parties?.CUSTOMER?.total ?? "—"}
                tone="blue"
                icon={Users}
              />
              <ReportKpiCard
                label={isArabic ? "الوكلاء" : "Agents"}
                value={parties?.AGENT?.total ?? "—"}
                tone="violet"
                icon={Users}
              />
              <ReportKpiCard
                label={isArabic ? "عملاء جدد" : "New customers"}
                value={
                  extended.PARTIES?.customerAnalytics?.newDuringPeriod ?? "—"
                }
                tone="emerald"
                icon={Users}
              />
            </section>
          )}
          {activeTab === "SALES" && !extendedLoading && extended.SALES && (
            <section
              className="space-y-5"
              data-testid="sales-attribution-dashboard"
            >
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 className="mb-1 text-lg font-black text-slate-900">
                    {isArabic
                      ? "المبيعات المنسوبة وقنوات البيع"
                      : "Attributed sales & sales channels"}
                  </h2>
                  <p className="text-sm text-slate-500">
                    {isArabic
                      ? "قيمة الحجوزات حسب تاريخ الحجز؛ التحصيل التفصيلي متاح في التقرير."
                      : "Booking value by booking date; detailed collection is available in Reports."}
                  </p>
                </div>
                {salesCurrencies.length > 1 && (
                  <Form.Select
                    aria-label="salesCurrency"
                    className="w-auto"
                    value={salesCurrency}
                    onChange={(event) => setSalesCurrency(event.target.value)}
                  >
                    <option value="">
                      {isArabic ? "اختر العملة" : "Choose currency"}
                    </option>
                    {salesCurrencies.map((currency) => (
                      <option key={currency} value={currency}>
                        {currency}
                      </option>
                    ))}
                  </Form.Select>
                )}
              </div>
              {visibleSalesCurrency ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <ReportKpiCard
                      compact
                      label={
                        isArabic
                          ? "وكلاء بمبيعات منسوبة"
                          : "Agents with attributed sales"
                      }
                      value={attributedAgentsCount}
                      tone="violet"
                      icon={Users}
                      hint={
                        isArabic
                          ? "عدد الوكلاء الفريدين ضمن البيانات المنسوبة."
                          : "Unique agents in attributed data."
                      }
                    />
                    {salesByChannel.map((row) => (
                      <ReportKpiCard
                        key={row.channel}
                        compact
                        label={getAdminDisplayLabel(row.channel, isArabic)}
                        value={
                          <CurrencyAmounts
                            values={[
                              {
                                currency: row.currency,
                                amount: row.bookingValue,
                              },
                            ]}
                          />
                        }
                        tone={
                          row.channel === "AGENT"
                            ? "violet"
                            : row.channel === "ADMIN"
                              ? "blue"
                              : "emerald"
                        }
                        icon={BarChart3}
                        hint={`${row.bookingsCount || 0} ${isArabic ? "حجز" : "bookings"}`}
                      />
                    ))}
                  </div>
                  <div className="grid gap-5 xl:grid-cols-2">
                    <article className="rounded-3xl border bg-white p-5 shadow-sm">
                      <h3 className="mb-1 text-base font-black text-slate-900">
                        {isArabic
                          ? "توزيع قيمة المبيعات حسب القناة"
                          : "Sales value by channel"}
                      </h3>
                      <p className="mb-3 text-sm text-slate-500">
                        {visibleSalesCurrency}
                      </p>
                      <SimpleBarChart
                        variant="donut"
                        data={salesByChannel.map((row) => ({
                          label: getAdminDisplayLabel(row.channel, isArabic),
                          value: row.bookingValue || 0,
                        }))}
                        valueFormatter={(value) =>
                          `${value} ${visibleSalesCurrency}`
                        }
                        emptyLabel={
                          isArabic
                            ? "لا توجد مبيعات منسوبة لهذه العملة"
                            : "No attributed sales for this currency"
                        }
                      />
                    </article>
                    <article className="rounded-3xl border bg-white p-5 shadow-sm">
                      <h3 className="mb-1 text-base font-black text-slate-900">
                        {isArabic
                          ? "أفضل 5 وكلاء حسب قيمة المبيعات"
                          : "Top 5 agents by sales value"}
                      </h3>
                      <p className="mb-3 text-sm text-slate-500">
                        {isArabic
                          ? "ترتيب داخل العملة المختارة فقط."
                          : "Ranked within the selected currency only."}
                      </p>
                      <SimpleBarChart
                        data={topSalesAgents.map((row) => ({
                          label:
                            row.salesAgent?.displayName ||
                            row.salesAgent?.email ||
                            row.salesAgent?.userId,
                          value: row.bookingValue || 0,
                        }))}
                        valueFormatter={(value) =>
                          `${value} ${visibleSalesCurrency}`
                        }
                        emptyLabel={
                          isArabic
                            ? "لا توجد مبيعات وكلاء منسوبة لهذه العملة"
                            : "No attributed agent sales for this currency"
                        }
                      />
                    </article>
                  </div>
                  <div
                    className="flex flex-wrap gap-2"
                    aria-label={
                      isArabic
                        ? "فتح تفاصيل الإسناد"
                        : "Open attribution details"
                    }
                  >
                    {salesByChannel.map((row) => (
                      <ActionButton
                        key={row.channel}
                        action="view"
                        showLabel
                        label={`${row.channel} · ${isArabic ? "الحجوزات" : "Bookings"}`}
                        onClick={() =>
                          navigate(
                            `/admin/reports?salesChannel=${encodeURIComponent(row.channel)}&currency=${encodeURIComponent(visibleSalesCurrency)}`,
                          )
                        }
                      />
                    ))}
                    {topSalesAgents.map(
                      (row) =>
                        row.salesAgent?.userId && (
                          <ActionButton
                            key={row.salesAgent.userId}
                            action="view"
                            showLabel
                            label={`${row.salesAgent?.displayName || row.salesAgent?.email || row.salesAgent.userId} · ${isArabic ? "الحجوزات" : "Bookings"}`}
                            onClick={() =>
                              navigate(
                                `/admin/reports?salesAgentId=${encodeURIComponent(row.salesAgent.userId)}&currency=${encodeURIComponent(visibleSalesCurrency)}`,
                              )
                            }
                          />
                        ),
                    )}
                  </div>
                </>
              ) : (
                <EmptyState
                  title={
                    isArabic
                      ? "اختر عملة لعرض مخططات المبيعات"
                      : "Choose a currency to view sales charts"
                  }
                  description={
                    isArabic
                      ? "تُفصل العملات ولا تُدمج في رسم واحد."
                      : "Currencies are kept separate and are not merged into one chart."
                  }
                />
              )}
              <div>
                <ActionButton
                  action="view"
                  showLabel
                  label={
                    isArabic
                      ? "فتح التقرير التفصيلي للمبيعات"
                      : "Open detailed sales report"
                  }
                  onClick={() => navigate("/admin/reports")}
                />
              </div>
            </section>
          )}
          {activeTab === "ADVANCE" && !extendedLoading && extended.ADVANCE && (
            <section className="grid gap-4 md:grid-cols-3">
              <ReportKpiCard
                label={
                  isArabic
                    ? "الرصيد المتاح الحالي"
                    : "Current available balance"
                }
                value={
                  <CurrencyAmounts
                    values={(advance?.currentBalances || []).map((row) => ({
                      currency: row.currency,
                      amount: row.availableAmount,
                    }))}
                  />
                }
                tone="emerald"
                icon={WalletCards}
                hint={
                  isArabic
                    ? "رصيد حالي وليس مبيعات."
                    : "Current balance, not sales."
                }
              />
              <ReportKpiCard
                label={
                  isArabic
                    ? "الرصيد المحجوز الحالي"
                    : "Current reserved balance"
                }
                value={
                  <CurrencyAmounts
                    values={(advance?.currentBalances || []).map((row) => ({
                      currency: row.currency,
                      amount: row.reservedAmount,
                    }))}
                  />
                }
                tone="amber"
                icon={WalletCards}
              />
              <ReportKpiCard
                label={
                  isArabic
                    ? "شحن الرصيد في الفترة"
                    : "Balance top-ups in period"
                }
                value={<CurrencyAmounts values={advance?.topUps} />}
                tone="blue"
                icon={CreditCard}
              />
            </section>
          )}
          {activeTab === "OPERATIONS" &&
            !extendedLoading &&
            extended.OPERATIONS && (
              <section className="grid gap-5 xl:grid-cols-2">
                <article className="rounded-3xl border bg-white p-5 shadow-sm">
                  <h2 className="mb-3 text-lg font-black text-slate-900">
                    {isArabic
                      ? "الأولويات التشغيلية"
                      : "Operational priorities"}
                  </h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ReportKpiCard
                      label={isArabic ? "تحتاج تدخلًا" : "Attention required"}
                      value={extended.OPERATIONS.data?.attentionRequired ?? "—"}
                      tone="rose"
                      icon={TriangleAlert}
                    />
                    <ReportKpiCard
                      label={
                        isArabic
                          ? "تحويلات قيد المراجعة"
                          : "Transfers under review"
                      }
                      value={overview.bankTransfers?.pendingReview ?? "—"}
                      tone="amber"
                      icon={WalletCards}
                    />
                  </div>
                </article>
                <article className="rounded-3xl border bg-white p-5 shadow-sm">
                  <h2 className="mb-3 text-lg font-black text-slate-900">
                    {isArabic ? "حالات الحجوزات" : "Booking statuses"}
                  </h2>
                  <SimpleBarChart
                    variant="donut"
                    data={Object.entries(
                      extended.OPERATIONS.data?.bookingStatuses || {},
                    ).map(([label, value]) => ({ label, value }))}
                    emptyLabel={isArabic ? "لا توجد حالات" : "No statuses"}
                  />
                </article>
              </section>
            )}

          <section
            aria-labelledby="quick-actions"
            className="rounded-3 border bg-white p-4 shadow-sm"
          >
            <div className="mb-4">
              <h2 id="quick-actions" className="mb-1 h5 fw-bold">
                {isArabic ? "الوصول السريع" : "Quick actions"}
              </h2>
              <p className="mb-0 text-muted">
                {isArabic
                  ? "افتح المركز المناسب للمتابعة أو التفاصيل والتصدير."
                  : "Open the relevant center for follow-up, detail, or export."}
              </p>
            </div>
            <div className="d-flex flex-wrap gap-2">
              {quickActions.map(({ path, label }) => (
                <ActionButton
                  key={path}
                  action="view"
                  size="md"
                  label={label}
                  onClick={() => navigate(path)}
                  className="gap-2"
                  tooltip={label}
                />
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

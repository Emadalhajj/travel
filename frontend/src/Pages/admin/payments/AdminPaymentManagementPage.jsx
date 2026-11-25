import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  CircleDollarSign,
  CreditCard,
  HandCoins,
  Landmark,
  ReceiptText,
  Users,
} from "lucide-react";

import ActionButton from "../../../Components/common/buttons/ActionButton";
import UniversalTabs from "../../../Components/common/UniversalTabs";
import EntityFilter from "../../../Components/common/EntityFilter";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import PageHeader from "../../../Components/layout/PageHeader";
import CurrencyAmounts from "../../../Components/admin/reports/CurrencyAmounts";
import { apiGetAdminAdvanceBalanceAccounts } from "../../../services/api/advanceBalance";
import { apiGetPaymentTransactions } from "../../../services/api/admin/paymentTransactions";
import { apiGetReportsOverview } from "../../../services/api/admin/reports";
import { fetchUsers } from "../../../redux/auth/usersSlice";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import AdminAdvanceBalancesPage from "./AdminAdvanceBalancesPage";
import AdminPaymentConfigurationsPage from "./AdminPaymentConfigurationsPage";
import AdminPaymentTransactionsPage from "./AdminPaymentTransactionsPage";

const TAB_KEYS = [
  "overview",
  "debts",
  "collections",
  "advance-balances",
  "credit",
  "transactions",
];

const getTabPath = (tab, params = {}) => {
  const search = new URLSearchParams({ tab, ...params });
  return `/admin/payments?${search.toString()}`;
};

function FinancialMetric({ label, value, hint }) {
  return (
    <article className="h-100 rounded-app border border-line bg-surface p-app-4 shadow-sm">
      <p className="mb-2 text-sm text-content-muted">{label}</p>
      <div className="min-h-8 text-lg font-bold text-content">
        {Array.isArray(value) ? (
          <CurrencyAmounts values={value} />
        ) : (
          (value ?? "—")
        )}
      </div>
      {hint && <p className="mb-0 mt-2 text-xs text-content-muted">{hint}</p>}
    </article>
  );
}

const creditGrantSummary = (grants = [], isArabic) => {
  if (!grants.length)
    return isArabic
      ? "لا توجد منحة فردية محفوظة"
      : "No saved individual grants";
  const custom = grants.filter(
    (grant) => String(grant?.mode).toUpperCase() === "CUSTOM",
  ).length;
  const denied = grants.filter(
    (grant) => String(grant?.mode).toUpperCase() === "DENY",
  ).length;
  const inherited = grants.filter(
    (grant) => String(grant?.mode || "INHERIT").toUpperCase() === "INHERIT",
  ).length;
  const parts = [
    custom && (isArabic ? `${custom} خاصة` : `${custom} custom`),
    inherited && (isArabic ? `${inherited} وراثة` : `${inherited} inherited`),
    denied && (isArabic ? `${denied} منع` : `${denied} denied`),
  ].filter(Boolean);
  return isArabic
    ? `${grants.length} إعدادًا · ${parts.join(" · ")}`
    : `${grants.length} saved · ${parts.join(" · ")}`;
};

const commercialAccountType = (user) =>
  user?.commercialProfile?.accountType || "CUSTOMER";

function CreditDirectory({ isArabic, onManage, refreshToken }) {
  const dispatch = useDispatch();
  const { isSuperAdmin } = useAuthorization();
  const {
    usersList = [],
    total = 0,
    loading = {},
    error,
  } = useSelector((state) => state.users || {});
  const [filters, setFilters] = useState({
    page: 1,
    limit: 20,
    search: "",
    accountType: "",
  });

  useEffect(() => {
    dispatch(
      fetchUsers({
        page: filters.page,
        limit: filters.limit,
        search: filters.search,
        isActive: true,
      }),
    );
  }, [dispatch, filters.limit, filters.page, filters.search, refreshToken]);

  const displayedUsers = useMemo(
    () =>
      usersList.filter(
        (user) =>
          !filters.accountType ||
          commercialAccountType(user) === filters.accountType,
      ),
    [filters.accountType, usersList],
  );
  const columns = useMemo(
    () => [
      {
        header: isArabic ? "المستخدم" : "User",
        render: (user) => (
          <div>
            <strong>
              {[user.firstName, user.lastName].filter(Boolean).join(" ") ||
                user.username ||
                "—"}
            </strong>
            <div className="small text-muted" dir="ltr">
              {user.email || "—"}
            </div>
          </div>
        ),
      },
      {
        header: isArabic ? "التصنيف والاعتماد" : "Classification and approval",
        render: (user) => {
          const type = commercialAccountType(user);
          const approval =
            type === "AGENT"
              ? user.commercialProfile?.agentApprovalStatus || "PENDING"
              : "NOT_APPLICABLE";
          return (
            <div>
              <strong>
                {type === "AGENT"
                  ? isArabic
                    ? "وكيل"
                    : "Agent"
                  : isArabic
                    ? "عميل"
                    : "Customer"}
              </strong>
              <div className="small text-muted">
                {type === "AGENT"
                  ? approval
                  : isArabic
                    ? "لا ينطبق"
                    : "Not applicable"}
              </div>
            </div>
          );
        },
      },
      {
        header: isArabic ? "ملخص المنح المحفوظة" : "Saved grants summary",
        wrap: true,
        render: (user) => {
          const grants = user.creditSectionGrants || [];
          return (
            <div>
              <strong>{creditGrantSummary(grants, isArabic)}</strong>
              <div className="small text-muted">
                {isArabic
                  ? "افتح التفاصيل لعرض الإعداد لكل قسم."
                  : "Open details to review each section."}
              </div>
            </div>
          );
        },
      },
      {
        header: isArabic ? "إجراء" : "Action",
        exportable: false,
        render: (user) =>
          isSuperAdmin ? (
            <ActionButton
              action="manage"
              label={
                isArabic
                  ? "تفاصيل الأهلية والمنح"
                  : "Eligibility and grant details"
              }
              onClick={() => onManage(user)}
            />
          ) : (
            "—"
          ),
      },
    ],
    [isArabic, isSuperAdmin, onManage],
  );
  const filterConfig = useMemo(
    () => ({
      search: {
        placeholder: isArabic
          ? "ابحث بالاسم أو البريد"
          : "Search name or email",
      },
      accountType: {
        type: "select",
        placeholder: isArabic ? "نوع الحساب" : "Account type",
        options: [
          { value: "CUSTOMER", labelAr: "عميل", labelEn: "Customer" },
          { value: "AGENT", labelAr: "وكيل", labelEn: "Agent" },
        ],
      },
    }),
    [isArabic],
  );

  return (
    <section className="position-relative">
      <EntityFilter
        filters={filters}
        setFilters={(next) =>
          setFilters((current) => ({
            ...current,
            ...(typeof next === "function" ? next(current) : next),
            page: 1,
          }))
        }
        config={filterConfig}
      />
      <LoadingOverlay
        show={Boolean(loading.fetch)}
        text={
          isArabic
            ? "جارٍ تحميل حسابات الائتمان..."
            : "Loading credit accounts..."
        }
      />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!loading.fetch && !error && (
        <UniversalTable
          columns={columns}
          data={displayedUsers}
          lang={isArabic ? "ar" : "en"}
          emptyMessage={
            isArabic ? "لا توجد حسابات مطابقة" : "No matching accounts"
          }
        />
      )}
      {!loading.fetch && !error && (
        <div className="mt-4">
          <PaginationComponent
            total={total}
            page={filters.page}
            limit={filters.limit}
            totalPages={Math.max(1, Math.ceil(total / filters.limit))}
            onPageChange={(page) =>
              setFilters((current) => ({ ...current, page }))
            }
            onLimitChange={(limit) =>
              setFilters((current) => ({ ...current, page: 1, limit }))
            }
          />
        </div>
      )}
    </section>
  );
}

export default function AdminPaymentManagementPage() {
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isArabic = (i18n.language || "ar") === "ar";
  const requestedTab = searchParams.get("tab") || "overview";
  const activeTab = TAB_KEYS.includes(requestedTab) ? requestedTab : "overview";
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState("");
  const [creditPolicyRevision, setCreditPolicyRevision] = useState(0);

  const tabs = useMemo(
    () => [
      {
        key: "overview",
        icon: CircleDollarSign,
        labelAr: "نظرة عامة",
        labelEn: "Overview",
      },
      {
        key: "debts",
        icon: HandCoins,
        labelAr: "المديونيات",
        labelEn: "Debts",
      },
      {
        key: "collections",
        icon: Landmark,
        labelAr: "التحصيل",
        labelEn: "Collections",
      },
      {
        key: "advance-balances",
        icon: CreditCard,
        labelAr: "الأرصدة المقدمة",
        labelEn: "Advance balances",
      },
      { key: "credit", icon: Users, labelAr: "الائتمان", labelEn: "Credit" },
      {
        key: "transactions",
        icon: ReceiptText,
        labelAr: "المعاملات",
        labelEn: "Transactions",
      },
    ],
    [],
  );

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError("");
    try {
      const [reportsResponse, debtsResponse, balancesResponse] =
        await Promise.all([
          apiGetReportsOverview(),
          apiGetPaymentTransactions({
            creditDebtReport: true,
            page: 1,
            limit: 1,
          }),
          apiGetAdminAdvanceBalanceAccounts({ page: 1, limit: 1 }),
        ]);
      setOverview({
        payments: reportsResponse?.data?.data?.reports?.payments || {},
        debts: debtsResponse?.summary || {},
        advanceAccounts: balancesResponse?.pagination?.total ?? null,
      });
    } catch (error) {
      setOverviewError(
        error?.response?.data?.message ||
          error?.message ||
          (isArabic
            ? "تعذر تحميل ملخص المركز المالي"
            : "Unable to load the financial center summary"),
      );
    } finally {
      setOverviewLoading(false);
    }
  }, [isArabic]);

  useEffect(() => {
    if (activeTab === "overview") loadOverview();
  }, [activeTab, loadOverview]);

  const openCollections = (params = {}) =>
    navigate(
      getTabPath("collections", {
        collectionOnly: "1",
        collectionView: "general",
        ...params,
      }),
    );

  const renderOverview = () => {
    const debtSummary = overview?.debts || {};
    const cashFlow = overview?.payments?.cashFlowMetrics || {};
    const pendingProofs =
      overview?.payments?.bankTransfers?.pendingVerification;
    return (
      <section className="position-relative">
        <LoadingOverlay
          show={overviewLoading}
          text={
            isArabic
              ? "جارٍ تحميل المؤشرات المالية..."
              : "Loading financial indicators..."
          }
        />
        <ErrorOverlay show={Boolean(overviewError)} message={overviewError} />
        {!overviewLoading && !overviewError && (
          <>
            <div className="mb-4 rounded-app border border-sky-200 bg-sky-50 p-app-4 text-sm text-sky-950">
              {isArabic
                ? "المبالغ المعروضة تفصل العملات: التحصيل الصافي مصدره أحداث CAPTURE/REFUND، والمديونيات مصدرها تقرير CREDIT الكامل قبل Pagination. لا يجمع المركز العملات أو يعيد احتساب الحركة نفسها."
                : "Amounts remain separated by currency: net collection comes from CAPTURE/REFUND events, while debts come from the complete pre-pagination CREDIT report. The center neither combines currencies nor recounts the same movement."}
            </div>
            <div className="row g-3">
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={
                    isArabic
                      ? "صافي التحصيل المعتمد"
                      : "Net confirmed collection"
                  }
                  value={cashFlow.netCollected}
                  hint={
                    isArabic
                      ? "جميع طرق الدفع؛ بعد الاستردادات المؤكدة."
                      : "All payment methods, net of confirmed refunds."
                  }
                />
              </div>
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={isArabic ? "تحصيل CREDIT" : "CREDIT collections"}
                  value={debtSummary.totalCollectedByCurrency}
                  hint={
                    isArabic
                      ? "من تقرير المديونيات المعتمد."
                      : "From the authoritative debt report."
                  }
                />
              </div>
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={
                    isArabic
                      ? "المتبقي من مديونيات CREDIT"
                      : "Outstanding CREDIT debt"
                  }
                  value={debtSummary.totalRemainingByCurrency}
                  hint={
                    isArabic
                      ? "نتائج البحث كاملة قبل Pagination."
                      : "Full result before pagination."
                  }
                />
              </div>
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={isArabic ? "مديونيات متأخرة" : "Overdue debts"}
                  value={debtSummary.statusCounts?.OVERDUE ?? "—"}
                  hint={
                    isArabic
                      ? "عدد معاملات CREDIT المتأخرة."
                      : "Count of overdue CREDIT transactions."
                  }
                />
              </div>
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={
                    isArabic
                      ? "إثباتات تحويل بانتظار المراجعة"
                      : "Bank proofs pending review"
                  }
                  value={pendingProofs ?? "—"}
                  hint={
                    isArabic
                      ? "من تقرير التحويلات البنكية."
                      : "From the bank-transfer report."
                  }
                />
              </div>
              <div className="col-12 col-sm-6 col-xl-4">
                <FinancialMetric
                  label={
                    isArabic
                      ? "حسابات الرصيد المقدم"
                      : "Advance-balance accounts"
                  }
                  value={overview?.advanceAccounts ?? "—"}
                  hint={
                    isArabic
                      ? "عدد الحسابات فقط؛ لا يُجمع رصيد صفحات القائمة."
                      : "Account count only; paged balances are never summed."
                  }
                />
              </div>
            </div>
            <div className="mt-4 d-flex flex-wrap gap-2">
              <ActionButton
                action="view"
                label={isArabic ? "فتح المديونيات" : "Open debts"}
                onClick={() =>
                  navigate(getTabPath("debts", { creditDebtReport: "1" }))
                }
              />
              <ActionButton
                action="manage"
                label={isArabic ? "مراجعة الإثباتات" : "Review proofs"}
                onClick={() =>
                  openCollections({
                    collectionView: "proofs",
                    status: "PENDING_VERIFICATION",
                    paymentMethodCode: "BANK_TRANSFER",
                  })
                }
              />
              <ActionButton
                action="view"
                label={
                  isArabic ? "التقرير المالي الكامل" : "Full financial report"
                }
                onClick={() => navigate("/admin/reports")}
              />
            </div>
          </>
        )}
      </section>
    );
  };

  const renderCollections = () => {
    const requestedView = searchParams.get("collectionView") || "credit";
    const collectionView = ["credit", "general", "proofs"].includes(
      requestedView,
    )
      ? requestedView
      : "credit";
    const collectionTabs = [
      {
        value: "credit",
        labelAr: "تحصيل مديونيات CREDIT",
        labelEn: "CREDIT debt collection",
      },
      {
        value: "general",
        labelAr: "التحصيل العام المعتمد",
        labelEn: "Confirmed general collection",
      },
      {
        value: "proofs",
        labelAr: "إثباتات قيد المراجعة",
        labelEn: "Proofs pending review",
      },
    ];
    const viewPath = (view) =>
      getTabPath(
        "collections",
        view === "credit"
          ? { collectionView: view }
          : view === "general"
            ? { collectionView: view, collectionOnly: "1", status: "CAPTURED" }
            : {
                collectionView: view,
                collectionOnly: "1",
                status: "PENDING_VERIFICATION",
                paymentMethodCode: "BANK_TRANSFER",
              },
      );
    return (
      <>
        <section className="mb-4 rounded-app border border-line bg-surface-muted p-app-4">
          <h2 className="mb-2 text-base font-bold text-content">
            {isArabic
              ? "مساحة التحصيل والمراجعة"
              : "Collection and review workspace"}
          </h2>
          <p className="mb-0 text-sm text-content-muted">
            {isArabic
              ? "تقرير CREDIT يعرض أصل الدين والمحصل والمتبقي من العلاقة المعتمدة. التحصيل العام مقتصر على النقد والتحويلات المؤكدة؛ أما الإثباتات المعلقة فلا تدخل ضمن المحصل."
              : "The CREDIT report uses the authoritative debt relationship for original, collected, and outstanding amounts. General collection is limited to confirmed cash and bank payments; pending proofs never count as collected."}
          </p>
        </section>
        <div className="mb-4">
          <UniversalTabs
            value={collectionView}
            variant="pills"
            dir={isArabic ? "rtl" : "ltr"}
            ariaLabel={isArabic ? "أقسام التحصيل" : "Collection sections"}
            items={collectionTabs.map((item) => ({
              value: item.value,
              label: isArabic ? item.labelAr : item.labelEn,
              to: viewPath(item.value),
            }))}
          />
        </div>
        {collectionView === "credit" && (
          <AdminPaymentTransactionsPage
            key="collection-credit-debts"
            financialScope="debts"
          />
        )}
        {collectionView === "general" && (
          <AdminPaymentTransactionsPage
            key={`collection-general-${searchParams.toString()}`}
            financialScope="collections"
          />
        )}
        {collectionView === "proofs" && (
          <AdminPaymentTransactionsPage
            key={`collection-proofs-${searchParams.toString()}`}
            financialScope="collections"
          />
        )}
      </>
    );
  };

  const renderCredit = () => {
    const requestedView = searchParams.get("creditView") || "accounts";
    const creditView = ["accounts", "policies"].includes(requestedView)
      ? requestedView
      : "accounts";
    const creditTabs = [
      {
        value: "accounts",
        labelAr: "الحسابات والمنح",
        labelEn: "Accounts and grants",
      },
      {
        value: "policies",
        labelAr: "سياسات الأقسام",
        labelEn: "Section policies",
      },
    ];
    return (
      <>
        <section className="mb-4 rounded-app border border-line bg-surface-muted p-app-4">
          <h2 className="mb-2 text-base font-bold text-content">
            {isArabic ? "حدود ومنح CREDIT" : "CREDIT limits and grants"}
          </h2>
          <p className="mb-3 text-sm text-content-muted">
            {isArabic
              ? "اعتماد الوكيل وتفعيل سياسة القسم والمنحة الفردية شروط مستقلة: الوكيل يحتاج APPROVED، والمنحة الخاصة لا تتجاوز سياسة CREDIT المعطلة. يفتح الإجراء نموذج المستخدم الحالي ليعرض الأهلية الفعلية والحقل المسبب من Backend."
              : "Agent approval, section policy enablement, and the individual grant are independent: an agent needs APPROVED, and a custom grant cannot override a disabled CREDIT policy. The action opens the existing user form with backend eligibility and its blocking field."}
          </p>
          <div className="d-flex flex-wrap gap-2">
            <ActionButton
              action="manage"
              label={
                isArabic ? "إدارة حسابات المستخدمين" : "Manage user credit"
              }
              onClick={() => navigate("/admin/users")}
            />
            <ActionButton
              action="manage"
              label={
                isArabic
                  ? "سياسات CREDIT حسب القسم"
                  : "CREDIT policies by section"
              }
              onClick={() =>
                navigate(getTabPath("credit", { creditView: "policies" }))
              }
            />
          </div>
        </section>
        <div className="mb-4">
          <UniversalTabs
            value={creditView}
            variant="pills"
            dir={isArabic ? "rtl" : "ltr"}
            ariaLabel={isArabic ? "أقسام الائتمان" : "Credit sections"}
            items={creditTabs.map((item) => ({
              value: item.value,
              label: isArabic ? item.labelAr : item.labelEn,
              to: getTabPath("credit", { creditView: item.value }),
            }))}
          />
        </div>
        {creditView === "accounts" ? (
          <CreditDirectory
            key={`credit-accounts-${creditPolicyRevision}`}
            isArabic={isArabic}
            refreshToken={creditPolicyRevision}
            onManage={(user) =>
              navigate(
                `/admin/users?openUserId=${encodeURIComponent(user._id)}&manageCredit=1`,
              )
            }
          />
        ) : (
          <section className="rounded-app border border-line bg-surface p-app-4">
            <p className="mb-4 text-sm text-content-muted">
              {isArabic
                ? "هذه هي السياسة الافتراضية للقسم. لا تغيّر المنح الفردية INHERIT / CUSTOM / DENY، وتُعاد الأهلية الفعلية من Backend عند فتح تفاصيل المستخدم."
                : "This is the section default policy. It does not change saved INHERIT / CUSTOM / DENY grants; effective eligibility is recalculated by the backend when user details are opened."}
            </p>
            <AdminPaymentConfigurationsPage
              creditOnly
              embedded
              onCreditPolicySaved={() =>
                setCreditPolicyRevision((revision) => revision + 1)
              }
            />
          </section>
        )}
      </>
    );
  };

  return (
    <div className="container-fluid py-4" dir={isArabic ? "rtl" : "ltr"}>
      <PageHeader
        titleAr="المركز المالي"
        titleEn="Financial Operations Center"
        subtitleAr="متابعة المديونيات والتحصيل والأرصدة والائتمان والمعاملات من مصدرها التشغيلي المعتمد."
        subtitleEn="Monitor debts, collections, balances, credit, and transactions from their authoritative operational sources."
        actions={
          activeTab === "overview" ? (
            <ActionButton
              action="retry"
              label={isArabic ? "تحديث المؤشرات" : "Refresh indicators"}
              onClick={loadOverview}
              loading={overviewLoading}
            />
          ) : null
        }
      />

      <div className="mb-4">
        <UniversalTabs
          value={activeTab}
          variant="underline"
          dir={isArabic ? "rtl" : "ltr"}
          ariaLabel={
            isArabic ? "تبويبات المركز المالي" : "Financial center tabs"
          }
          items={tabs.map((tab) => {
            const params =
              tab.key === "debts"
                ? { creditDebtReport: "1" }
                : tab.key === "collections"
                  ? { collectionView: "credit" }
                  : {};
            return {
              value: tab.key,
              label: isArabic ? tab.labelAr : tab.labelEn,
              icon: tab.icon,
              to: getTabPath(tab.key, params),
            };
          })}
        />
      </div>

      {activeTab === "overview" && renderOverview()}
      {activeTab === "debts" && (
        <AdminPaymentTransactionsPage key="debts" financialScope="debts" />
      )}
      {activeTab === "collections" && renderCollections()}
      {activeTab === "advance-balances" && <AdminAdvanceBalancesPage />}
      {activeTab === "credit" && renderCredit()}
      {activeTab === "transactions" && (
        <AdminPaymentTransactionsPage
          key="transactions"
          financialScope="transactions"
        />
      )}
    </div>
  );
}

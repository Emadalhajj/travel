import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";

import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import Pagination from "../../../Components/common/Pagination";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import ReportKpiCard from "../../../Components/admin/reports/ReportKpiCard";
import CalendarField from "../../../Components/common/CalendarField";
import { apiGetBookingOperations } from "../../../services/api/admin/operations";
import { apiGetReportsOverview } from "../../../services/api/admin/reports";
import { getFulfillmentStepLabel } from "../../../config/bookingFulfillment";
import { getAdminDisplayLabel } from "../../../Utils/adminDisplayLabels";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import { fetchAdminDiscountDrafts, saveDraftAdminDiscount } from "../../../redux/public/bookingSlice";

const initialFilters = {
  search: "",
  bookingStatus: "",
  paymentStatus: "",
  fulfillmentStatus: "",
  paymentMethod: "",
  dateFrom: "",
  dateTo: "",
  page: 1,
  limit: 20,
};

export default function AdminOperationsPage() {
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [discountDrafts, setDiscountDrafts] = useState([]);
  const [discountPage, setDiscountPage] = useState(1);
  const [discountPages, setDiscountPages] = useState(1);
  const [discountTarget, setDiscountTarget] = useState(null);
  const [discountRemoval, setDiscountRemoval] = useState(null);
  const [discountSaving, setDiscountSaving] = useState(false);
  const [discountError, setDiscountError] = useState("");
  const loadDiscountDrafts = useCallback(async () => {
    try {
      const data = await dispatch(fetchAdminDiscountDrafts({ page: discountPage, lang })).unwrap();
      setDiscountDrafts(data.items || []);
      setDiscountPages(data.pages || 1);
      setDiscountError("");
    } catch (error) { setDiscountError(error?.message || String(error)); }
  }, [dispatch, discountPage, lang]);
  useEffect(() => { loadDiscountDrafts(); }, [loadDiscountDrafts]);
  const saveDiscount = async (payload) => {
    setDiscountSaving(true); setDiscountError("");
    try {
      await dispatch(saveDraftAdminDiscount({ id: discountTarget._id, payload, lang })).unwrap();
      setDiscountRemoval(null); setDiscountTarget(null);
      await loadDiscountDrafts();
    } catch (error) { setDiscountError(error?.message || String(error)); }
    finally { setDiscountSaving(false); }
  };
  const [filters, setFilters] = useState(initialFilters);
  const [draftFilters, setDraftFilters] = useState(initialFilters);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [overview, setOverview] = useState(null);
  const [operationsLoading, setOperationsLoading] = useState(true);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [operationsError, setOperationsError] = useState("");
  const [overviewError, setOverviewError] = useState("");
  const latestOperationsRequest = useRef(0);
  const latestOverviewRequest = useRef(0);

  const loadOperations = useCallback(async () => {
    const requestId = latestOperationsRequest.current + 1;
    latestOperationsRequest.current = requestId;
    setOperationsLoading(true);
    setOperationsError("");
    try {
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== ""),
      );
      const response = await apiGetBookingOperations(params);
      if (requestId !== latestOperationsRequest.current) return;
      const payload = response.data || {};
      const score = (item) => (item.attentionRequired ? 8 : 0)
        + (["action_required", "failed"].includes(item.fulfillment?.status) ? 4 : 0)
        + (item.paymentStatus === "failed" ? 3 : 0)
        + (item.cancellationReview?.reviewStatus === "pending" ? 2 : 0);
      const sorted = [...(payload.items || [])]
        .map((item) => ({
          ...item,
          operationalPriority: score(item) >= 8 ? "IMMEDIATE" : score(item) >= 3 ? "FOLLOW_UP" : "ROUTINE",
        }))
        .sort((left, right) => score(right) - score(left));
      setItems(sorted);
      setPagination(
        payload.pagination || {
          page: filters.page,
          limit: filters.limit,
          total: 0,
          totalPages: 0,
        },
      );
    } catch (requestError) {
      if (requestId !== latestOperationsRequest.current) return;
      setOperationsError(
        requestError.response?.data?.message ||
          requestError.message ||
          (isArabic ? "تعذر تحميل العمليات" : "Unable to load operations"),
      );
    } finally {
      if (requestId === latestOperationsRequest.current) setOperationsLoading(false);
    }
  }, [filters, isArabic]);

  const reportFilters = useMemo(
    () =>
      Object.fromEntries(
        Object.entries({
          bookingStatus: filters.bookingStatus,
          paymentStatus: filters.paymentStatus,
          paymentMethod: filters.paymentMethod,
          fulfillmentStatus: filters.fulfillmentStatus,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
        }).filter(([, value]) => value),
      ),
    [
      filters.bookingStatus,
      filters.paymentStatus,
      filters.paymentMethod,
      filters.fulfillmentStatus,
      filters.dateFrom,
      filters.dateTo,
    ],
  );

  const loadOverview = useCallback(async () => {
    const requestId = latestOverviewRequest.current + 1;
    latestOverviewRequest.current = requestId;
    setOverviewLoading(true);
    setOverviewError("");
    try {
      const response = await apiGetReportsOverview(reportFilters);
      if (requestId !== latestOverviewRequest.current) return;
      setOverview(response.data?.data || null);
    } catch (requestError) {
      if (requestId !== latestOverviewRequest.current) return;
      setOverviewError(
        requestError.response?.data?.message ||
          requestError.message ||
          (isArabic ? "تعذر تحميل المؤشرات" : "Unable to load indicators"),
      );
    } finally {
      if (requestId === latestOverviewRequest.current) setOverviewLoading(false);
    }
  }, [reportFilters, isArabic]);

  useEffect(() => {
    loadOperations();
  }, [loadOperations]);
  useEffect(() => {
    loadOverview();
  }, [loadOverview]);
  const setPageFilter = (key, value) =>
    setFilters((old) => ({ ...old, [key]: value }));
  const loading = operationsLoading || overviewLoading;
  const error = operationsError || overviewError;

  const columns = useMemo(
    () => [
      { header: isArabic ? "رقم الحجز" : "Booking", accessor: "bookingNumber" },
      { header: isArabic ? "العميل" : "Customer", accessor: "customer.name" },
      {
        header: isArabic ? "حالة الحجز" : "Booking status",
        render: (row) => (
          <StatusBadge value={row.bookingStatus} isArabic={isArabic} />
        ),
      },
      {
        header: isArabic ? "حالة الدفع" : "Payment status",
        render: (row) => (
          <StatusBadge
            value={row.paymentStatus}
            type="payment"
            isArabic={isArabic}
          />
        ),
      },
      {
        header: isArabic ? "حالة التنفيذ" : "Fulfillment",
        render: (row) => (
          <StatusBadge value={row.fulfillment?.status} isArabic={isArabic} />
        ),
      },
      {
        header: isArabic ? "الخطوة الحالية" : "Current step",
        render: (row) =>
          getFulfillmentStepLabel(row.fulfillment?.currentStep, isArabic),
      },
      {
        header: isArabic ? "التقدم" : "Progress",
        render: (row) => `${row.fulfillment?.progress || 0}%`,
      },
      {
        header: isArabic ? "آخر معاملة" : "Latest payment",
        render: (row) => getAdminDisplayLabel(row.latestPayment?.status, isArabic),
      },
      {
        header: isArabic ? "مراجعة الإلغاء" : "Cancellation review",
        render: (row) =>
          row.cancellationReview?.reviewStatus ? (
            <StatusBadge
              value={row.cancellationReview.reviewStatus}
              isArabic={isArabic}
            />
          ) : (
            <span className="text-slate-400">—</span>
          ),
      },
      {
        header: isArabic ? "الأولوية" : "Priority",
        render: (row) => {
          const priority = row.operationalPriority || "ROUTINE";
          const styles = {
            IMMEDIATE: "bg-rose-100 text-rose-700",
            FOLLOW_UP: "bg-amber-100 text-amber-800",
            ROUTINE: "bg-slate-100 text-slate-700",
          };
          const labels = isArabic
            ? { IMMEDIATE: "فوري", FOLLOW_UP: "متابعة", ROUTINE: "اعتيادي" }
            : { IMMEDIATE: "Immediate", FOLLOW_UP: "Follow-up", ROUTINE: "Routine" };
          return <span className={`rounded-full px-3 py-1 text-xs font-bold ${styles[priority]}`}>{labels[priority]}</span>;
        },
      },
      {
        header: isArabic ? "يتطلب تدخلًا" : "Attention",
        render: (row) =>
          row.attentionRequired ? (
            <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-700">
              {isArabic ? "نعم" : "Yes"}
            </span>
          ) : (
            <span className="text-slate-400">—</span>
          ),
      },
      {
        header: isArabic ? "الإجراءات" : "Actions",
        exportable: false,
        render: (row) => (
          <ActionButton
            action="view"
            showLabel
            label={isArabic ? "عرض 360°" : "View 360°"}
            onClick={() => navigate(`/admin/operations/bookings/${row.id}`)}
          />
        ),
      },
    ],
    [isArabic, navigate],
  );

  const attentionCount = overview?.bookings?.attentionRequired || 0;
  const failedCount = overview?.payments?.failedTransactions || 0;
  const pendingBookingCount = overview?.payments?.paidPendingBooking || 0;
  const bankReviewCount = overview?.bankTransfers?.pendingReview || 0;
  const priorityCounts = useMemo(() => items.reduce((counts, item) => {
    const priority = item.operationalPriority || "ROUTINE";
    counts[priority] = (counts[priority] || 0) + 1;
    return counts;
  }, { IMMEDIATE: 0, FOLLOW_UP: 0, ROUTINE: 0 }), [items]);

  return (
    <div
      className="position-relative space-y-6"
      data-testid="operations-page"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <PageHeader
        eyebrowAr="مركز التشغيل"
        eyebrowEn="Operations center"
        titleAr="لوحة العمليات"
        titleEn="Operations Dashboard"
        subtitleAr="الحجوزات وحالات الدفع التي تحتاج متابعة سريعة."
        subtitleEn="Bookings and payment states that need fast operational follow-up."
      />
      <LoadingOverlay
        show={loading}
        text={isArabic ? "جاري تحميل العمليات..." : "Loading operations..."}
      />
      <ErrorOverlay show={Boolean(error)} message={error} />

      <PublicSectionCard title={isArabic ? "خصومات مسودات الحجز" : "Draft booking discounts"}>
        {discountError && <p role="alert">{discountError}</p>}
        <UniversalTable lang={lang} data={discountDrafts} emptyMessage={isArabic ? "لا توجد مسودات" : "No drafts"} columns={[
          { header: isArabic ? "العميل" : "Customer", render: (row) => row.customer?.name || "—" },
          { header: isArabic ? "قبل الخصومات" : "Before discounts", render: (row) => `${row.pricing?.subtotal ?? 0} ${row.pricing?.currency || "SAR"}` },
          { header: isArabic ? "الخصم الإداري" : "Admin discount", render: (row) => row.draftAdminDiscount ? `${row.draftAdminDiscount.value}${row.draftAdminDiscount.type === "PERCENTAGE" ? "%" : ` ${row.pricing?.currency || "SAR"}`} — ${row.draftAdminDiscount.reason}` : "—" },
          { header: isArabic ? "الخصم الفائز" : "Winning discount", render: (row) => row.pricing?.coupon ? `${isArabic ? "كوبون" : "Coupon"}: ${row.pricing.couponDiscountAmount}` : row.pricing?.draftAdminDiscountAmount ? `${isArabic ? "إداري" : "Admin"}: ${row.pricing.draftAdminDiscountAmount}` : "—" },
          { header: isArabic ? "الكوبون" : "Coupon", render: (row) => row.pricing?.couponCandidate?.code ? `${row.pricing.couponCandidate.code} (${row.pricing.coupon ? (isArabic ? "مطبق" : "Applied") : (isArabic ? "غير مطبق" : "Not applied")})` : (row.pricing?.coupon?.code || "—") },
          { header: isArabic ? "الضريبة" : "Tax", render: (row) => row.pricing?.taxAmount ?? 0 },
          { header: isArabic ? "الإجمالي" : "Total", render: (row) => `${row.pricing?.total ?? 0} ${row.pricing?.currency || "SAR"}` },
          { header: isArabic ? "الإجراء" : "Action", render: (row) => <ActionButton action={row.draftAdminDiscount ? "edit" : "add"} showLabel disabled={row.paymentBlocked} label={row.paymentBlocked ? (isArabic ? "الدفع قيد المعالجة" : "Payment in progress") : (isArabic ? "إدارة الخصم" : "Manage discount")} onClick={() => setDiscountTarget(row)} /> },
        ]} />
        <div className="mt-3 flex gap-2"><button type="button" disabled={discountPage <= 1} onClick={() => setDiscountPage((page) => page - 1)}>{isArabic ? "السابق" : "Previous"}</button><span>{discountPage} / {discountPages}</span><button type="button" disabled={discountPage >= discountPages} onClick={() => setDiscountPage((page) => page + 1)}>{isArabic ? "التالي" : "Next"}</button></div>
      </PublicSectionCard>
      <UniversalFormModal show={Boolean(discountTarget)} onHide={() => { setDiscountTarget(null); setDiscountError(""); }} loading={discountSaving} afterFormContent={discountError && <p role="alert">{discountError}</p>} titleAr="إدارة الخصم الإداري" titleEn="Manage admin discount" initialData={{ type: discountTarget?.draftAdminDiscount?.type || "FIXED", value: discountTarget?.draftAdminDiscount?.value || "", reason: "" }} config={{ commonFields: [
        { name: "type", type: "select", required: true, labelAr: "نوع الخصم", labelEn: "Discount type", options: [{ value: "FIXED", labelAr: "مبلغ", labelEn: "Amount" }, { value: "PERCENTAGE", labelAr: "نسبة", labelEn: "Percentage" }, ...(discountTarget?.draftAdminDiscount ? [{ value: "REMOVE", labelAr: "إزالة الخصم", labelEn: "Remove discount" }] : [])] },
        { name: "value", type: "number", required: true, min: 0.01, max: 100000000, visibleWhen: (state) => state.type !== "REMOVE", labelAr: "القيمة", labelEn: "Value" },
        { name: "reason", type: "textarea", required: true, labelAr: "السبب", labelEn: "Reason" },
      ] }} onSave={async (values) => {
        if (values.type === "PERCENTAGE" && Number(values.value) > 100) { setDiscountError(isArabic ? "النسبة لا تتجاوز 100٪" : "Percentage must not exceed 100%."); return; }
        const payload = { reason: values.reason, discount: values.type === "REMOVE" ? null : { type: values.type, value: Number(values.value) } };
        if (values.type === "REMOVE") setDiscountRemoval(payload); else await saveDiscount(payload);
      }} />
      <ConfirmDialog show={Boolean(discountRemoval)} onHide={() => setDiscountRemoval(null)} onConfirm={() => saveDiscount(discountRemoval)} loading={discountSaving} title={isArabic ? "إزالة الخصم" : "Remove discount"} message={isArabic ? "هل تريد إزالة الخصم الإداري؟" : "Remove the admin discount?"} />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <ReportKpiCard
          label={isArabic ? "تحتاج تدخلًا" : "Attention required"}
          value={attentionCount}
          tone="rose"
        />
        <ReportKpiCard
          label={getAdminDisplayLabel("paid_pending_booking", isArabic)}
          value={pendingBookingCount}
          tone="amber"
        />
        <ReportKpiCard
          label={isArabic ? "تحويلات قيد المراجعة" : "Transfers under review"}
          value={bankReviewCount}
          tone="amber"
        />
        <ReportKpiCard
          label={isArabic ? "فشل الدفع" : "Payment failures"}
          value={failedCount}
          tone="rose"
        />
      </div>

      <section aria-label={isArabic ? "طابور الأولويات" : "Priority queue"} className="grid gap-4 md:grid-cols-3">
        <article className="rounded-3xl border border-rose-100 bg-rose-50/70 p-4"><p className="text-sm font-bold text-rose-800">{isArabic ? "إجراء فوري" : "Immediate action"}</p><p className="mt-2 text-3xl font-black tabular-nums text-rose-950">{priorityCounts.IMMEDIATE}</p><p className="mt-1 text-xs text-rose-700">{isArabic ? "حالات تتطلب التدخل الآن" : "Cases needing action now"}</p></article>
        <article className="rounded-3xl border border-amber-100 bg-amber-50/70 p-4"><p className="text-sm font-bold text-amber-800">{isArabic ? "متابعة قريبة" : "Follow-up soon"}</p><p className="mt-2 text-3xl font-black tabular-nums text-amber-950">{priorityCounts.FOLLOW_UP}</p><p className="mt-1 text-xs text-amber-700">{isArabic ? "متابعة التنفيذ أو الدفع" : "Fulfillment or payment follow-up"}</p></article>
        <article className="rounded-3xl border border-slate-200 bg-slate-50 p-4"><p className="text-sm font-bold text-slate-700">{isArabic ? "المتابعة الاعتيادية" : "Routine queue"}</p><p className="mt-2 text-3xl font-black tabular-nums text-slate-950">{priorityCounts.ROUTINE}</p><p className="mt-1 text-xs text-slate-600">{isArabic ? "ضمن الصفحة الحالية فقط" : "Current page only"}</p></article>
      </section>

      <PublicSectionCard title={isArabic ? "بحث وتصفية" : "Search and filters"}>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
          <Form.Control
            aria-label="search"
            placeholder={
              isArabic ? "رقم الحجز أو العميل" : "Booking or customer"
            }
            value={draftFilters.search}
            onChange={(event) =>
              setDraftFilters((old) => ({ ...old, search: event.target.value }))
            }
          />
          <Form.Select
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
            {["draft", "pending", "confirmed", "completed", "cancelled"].map(
              (value) => (
                <option key={value} value={value}>
                  {getAdminDisplayLabel(value, isArabic)}
                </option>
              ),
            )}
          </Form.Select>
          <Form.Select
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
          <Form.Select
            aria-label="fulfillmentStatus"
            value={draftFilters.fulfillmentStatus}
            onChange={(event) =>
              setDraftFilters((old) => ({
                ...old,
                fulfillmentStatus: event.target.value,
              }))
            }
          >
            <option value="">
              {isArabic ? "كل حالات التنفيذ" : "All fulfillment statuses"}
            </option>
            {[
              "pending",
              "in_progress",
              "action_required",
              "ready",
              "completed",
              "failed",
              "cancelled",
            ].map((value) => (
              <option key={value} value={value}>
                {getAdminDisplayLabel(value, isArabic)}
              </option>
            ))}
          </Form.Select>
          <Form.Select
            aria-label="paymentMethod"
            value={draftFilters.paymentMethod}
            onChange={(event) =>
              setDraftFilters((old) => ({
                ...old,
                paymentMethod: event.target.value,
              }))
            }
          >
            <option value="">{isArabic ? "كل الطرق" : "All methods"}</option>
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
          <CalendarField
            id="operations-date-from"
            value={draftFilters.dateFrom}
            onChange={(value) =>
              setDraftFilters((old) => ({ ...old, dateFrom: value }))
            }
            isArabic={isArabic}
          />
          <CalendarField
            id="operations-date-to"
            value={draftFilters.dateTo}
            onChange={(value) =>
              setDraftFilters((old) => ({ ...old, dateTo: value }))
            }
            isArabic={isArabic}
          />
        </div>
        <div className="mt-4">
          <ActionButton
            action="apply"
            showLabel
            onClick={() =>
              setFilters({ ...draftFilters, page: 1, limit: filters.limit })
            }
          />
        </div>
      </PublicSectionCard>

      {!error && (
        <PublicSectionCard
          title={isArabic ? "الحجوزات التشغيلية" : "Operational bookings"}
          className="overflow-hidden"
        >
          <div className="mb-4">
            <ExportTableButtons
              data={items}
              columns={columns}
              fileName="operations"
              lang={lang}
              title={isArabic ? "تقرير العمليات" : "Operations report"}
            />
          </div>
          <UniversalTable
            columns={columns}
            data={items}
            lang={lang}
            emptyMessage={
              isArabic
                ? "لا توجد حالات تشغيلية ضمن الفلاتر"
                : "No operations match the filters"
            }
          />
          <div className="mt-4">
            <Pagination
              {...pagination}
              onPageChange={(page) => setPageFilter("page", page)}
              onLimitChange={(limit) =>
                setFilters((old) => ({ ...old, page: 1, limit }))
              }
            />
          </div>
        </PublicSectionCard>
      )}
    </div>
  );
}

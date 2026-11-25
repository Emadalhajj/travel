import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import { Modal } from "react-bootstrap";
import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import EntityFilter from "../../../Components/common/EntityFilter";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import { PAYMENT_SECTION_OPTIONS } from "../../../constants/payments/paymentConfigurationConstants";
import {
  getCancellationPolicies,
  setCancellationPolicyStatus,
} from "../../../services/api/admin/cancellationPolicies";
import {
  cancellationPolicyAnchorOptions,
  cancellationPolicyServiceOptions,
} from "./cancellationPolicyFormConfig";
export {
  buildCancellationPolicyPayload,
  cancellationPolicyAnchorOptions,
  cancellationPolicyRefundOptions,
  cancellationPolicyServiceOptions,
} from "./cancellationPolicyFormConfig";
const services = cancellationPolicyServiceOptions;
const anchors = cancellationPolicyAnchorOptions;

const localizedOption = (items, value, ar) =>
  items.find((item) => item.value === value)?.[ar ? "labelAr" : "labelEn"] ||
  value ||
  "—";
const formatDate = (value, ar) =>
  value
    ? new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
        dateStyle: "medium",
      }).format(new Date(value))
    : ar
      ? "مستمر"
      : "Ongoing";
const refundLabel = (value, ar) =>
  ({
    PERCENTAGE: ar ? "نسبة مئوية" : "Percentage",
    ONE_NIGHT_PENALTY: ar ? "خصم ليلة واحدة" : "One-night penalty",
    LESS_EXTERNAL_FEES: ar ? "بعد خصم الرسوم الخارجية" : "Less external fees",
  })[value] ||
  value ||
  "—";
const ruleValue = (rule) =>
  rule?.refundType === "PERCENTAGE" && rule?.refundValue != null
    ? `${rule.refundValue}%`
    : "—";
export const policyDisplayName = (policy, ar) =>
  policy?.[ar ? "nameAr" : "nameEn"] ||
  policy?.[ar ? "nameEn" : "nameAr"] ||
  policy?.code ||
  "—";
export const policyScopeLabel = (policy, ar) => {
  const values = [
    policy?.countryCode,
    policy?.supplierId && `${ar ? "مورد" : "Supplier"}: ${policy.supplierId}`,
    policy?.productId && `${ar ? "منتج" : "Product"}: ${policy.productId}`,
  ].filter(Boolean);
  return values.length ? values.join(" · ") : ar ? "عام" : "Default";
};

const Detail = ({ label, value, children }) => (
  <div className="min-w-0 rounded-app border border-line bg-surface p-app-3">
    <dt className="text-xs font-medium leading-body text-content-muted">{label}</dt>
    <dd className="mb-0 mt-app-1 break-words text-sm font-semibold leading-body text-content">
      {(children ?? value) || "—"}
    </dd>
  </div>
);
const RuleRow = ({ rule, ar, label }) =>
  rule ? (
    <tr className="border-t border-line">
      <td className="px-app-3 py-app-2 text-start text-content">
        {label ||
          (ar
            ? `${rule.minimumHoursBefore} ساعة أو أكثر`
            : `${rule.minimumHoursBefore} hours or more`)}
      </td>
      <td className="px-app-3 py-app-2 text-start text-content-muted">{refundLabel(rule.refundType, ar)}</td>
      <td className="px-app-3 py-app-2 text-start text-content-muted">
        {ruleValue(rule)}
        {rule.deductVerifiedExternalFees && <span className="mt-1 block text-xs text-content-subtle">
          {ar ? "تُخصم الرسوم الخارجية المثبتة" : "Verified external fees are deducted"}
        </span>}
      </td>
    </tr>
  ) : null;

export default function AdminCancellationPoliciesPage() {
  const { i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [filters, setFilters] = useState({
    sectionCode: "",
    serviceType: "",
    isActive: "",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems((await getCancellationPolicies(filters)).data || []);
    } catch (e) {
      setError(e.response?.data?.message || e.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);
  useEffect(() => {
    load();
  }, [load]);
  const filterConfig = useMemo(
    () => ({
      sectionCode: {
        type: "select",
        placeholder: ar ? "القسم" : "Section",
        options: PAYMENT_SECTION_OPTIONS,
      },
      serviceType: {
        type: "select",
        placeholder: ar ? "الخدمة" : "Service",
        options: services,
      },
      isActive: {
        type: "select",
        placeholder: ar ? "الحالة" : "Status",
        options: [
          { value: "true", labelAr: "نشط", labelEn: "Active" },
          { value: "false", labelAr: "غير نشط", labelEn: "Inactive" },
        ],
      },
    }),
    [ar],
  );
  const columns = useMemo(() => [
    {
      accessor: "name",
      header: ar ? "السياسة" : "Policy",
      render: (row) => policyDisplayName(row, ar),
    },
    { accessor: "code", header: ar ? "الكود" : "Code" },
    { accessor: "version", header: ar ? "الإصدار" : "Version" },
    {
      accessor: "sectionCode",
      header: ar ? "القسم" : "Section",
      render: (row) =>
        localizedOption(PAYMENT_SECTION_OPTIONS, row.sectionCode, ar),
    },
    {
      accessor: "serviceType",
      header: ar ? "الخدمة" : "Service",
      render: (row) => localizedOption(services, row.serviceType, ar),
    },
    {
      accessor: "scope",
      header: ar ? "النطاق" : "Scope",
      render: (row) => policyScopeLabel(row, ar),
    },
    {
      accessor: "effectiveFrom",
      header: ar ? "السريان" : "Effective period",
      render: (row) =>
        `${formatDate(row.effectiveFrom, ar)} — ${formatDate(row.effectiveTo, ar)}`,
    },
    {
      accessor: "isActive",
      header: ar ? "الحالة" : "Status",
      render: (row) => (
        <StatusBadge
          value={row.isActive ? "active" : "inactive"}
          isArabic={ar}
        />
      ),
    },
    {
      accessor: "actions",
      header: ar ? "الإجراءات" : "Actions",
      render: (row) => (
        <div className="flex flex-wrap gap-app-2">
          <ActionButton action="view" onClick={() => setViewing(row)} />
          <ActionButton
            action="clone"
            label={ar ? "نسخ سياسة" : "Copy policy"}
            onClick={() => navigate(`${row._id}/clone`)}
          />
          <ActionButton
            action="edit"
            label={ar ? "تعديل السياسة بإصدار جديد" : "Edit policy as a new version"}
            onClick={() => navigate(`${row._id}/edit`)}
          />
          <ActionButton
            action={row.isActive ? "deactivate" : "activate"}
            onClick={() => setStatusTarget(row)}
          />
        </div>
      ),
    },
  ], [ar, navigate]);
  const fail = (e) => toast.error(e.response?.data?.message || e.message);
  return (
    <div className="container-fluid py-app-4">
      <PageHeader
        titleAr="سياسات الإلغاء المالية"
        titleEn="Financial Cancellation Policies"
        subtitleAr="إدارة القواعد المالية المهيكلة وإصداراتها"
        subtitleEn="Manage structured, versioned financial rules"
        actions={
          <AdminPageActions>
            <ActionButton
              action="add"
              label={ar ? "إضافة سياسة جديدة" : "Add new policy"}
              onClick={() => navigate("new")}
            />
          </AdminPageActions>
        }
      />
      <div className="relative space-y-app-4" aria-busy={loading}>
        <EntityFilter
          filters={filters}
          setFilters={setFilters}
          config={filterConfig}
          className="my-0"
        />
        {error && <div className="flex flex-wrap items-center gap-app-3">
          <ErrorOverlay show message={error} className="flex-1" />
          <ActionButton action="retry" size="sm" showLabel onClick={load} />
        </div>}
        <UniversalTable columns={columns} data={items} lang={i18n.language} emptyMessage={ar ? "لا توجد سياسات إلغاء" : "No cancellation policies"} />
        <LoadingOverlay show={loading} />
      </div>
      <Modal
        show={Boolean(viewing)}
        onHide={() => setViewing(null)}
        centered
        size="lg"
        scrollable
        fullscreen="sm-down"
        dir={ar ? "rtl" : "ltr"}
        aria-labelledby="cancellation-policy-details-title"
        contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"
      >
        <Modal.Header closeButton className="items-center border-b border-line bg-surface px-app-4 py-app-3 md:px-app-6">
          <Modal.Title as="h2" id="cancellation-policy-details-title" className="min-w-0 break-words text-lg font-bold leading-heading text-content">
            {policyDisplayName(viewing, ar)}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body className="bg-surface p-app-4 md:p-app-6">
          {viewing && (
            <div className="space-y-app-6" dir={ar ? "rtl" : "ltr"}>
              <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "المعلومات الأساسية" : "Basic information"}</h3>
                <dl className="grid grid-cols-1 gap-app-3 sm:grid-cols-2">
                  <Detail
                    label={ar ? "الاسم" : "Policy name"}
                    value={policyDisplayName(viewing, ar)}
                  />
                  <Detail label={ar ? "الكود" : "Code"} value={viewing.code} />
                  <Detail
                    label={ar ? "الإصدار" : "Version"}
                    value={viewing.version}
                  />
                  <Detail label={ar ? "الحالة" : "Status"}>
                    <StatusBadge value={viewing.isActive ? "active" : "inactive"} isArabic={ar} />
                  </Detail>
                </dl>
              </section>
              <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "نطاق التطبيق" : "Applicability"}</h3>
                <dl className="grid grid-cols-1 gap-app-3 sm:grid-cols-2">
                  <Detail
                    label={ar ? "القسم" : "Section"}
                    value={localizedOption(
                      PAYMENT_SECTION_OPTIONS,
                      viewing.sectionCode,
                      ar,
                    )}
                  />
                  <Detail
                    label={ar ? "الخدمة" : "Service"}
                    value={localizedOption(services, viewing.serviceType, ar)}
                  />
                  <Detail
                    label={ar ? "النطاق" : "Scope"}
                    value={policyScopeLabel(viewing, ar)}
                  />
                </dl>
              </section>
              <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "السريان والحساب" : "Effective period and calculation"}</h3>
                <dl className="grid grid-cols-1 gap-app-3 sm:grid-cols-2">
                  <Detail label={ar ? "فترة السريان" : "Effective period"} value={`${formatDate(viewing.effectiveFrom, ar)} — ${formatDate(viewing.effectiveTo, ar)}`} />
                  <Detail
                    label={ar ? "مرجع الوقت" : "Anchor"}
                    value={localizedOption(anchors, viewing.anchor, ar)}
                  />
                  <Detail
                    label={ar ? "المنطقة الزمنية" : "Timezone"}
                    value={viewing.timezone}
                  />
                </dl>
              </section>
              {viewing.serviceType === "VISA" ? <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "قواعد استرداد التأشيرة" : "Visa refund rules"}</h3>
                <dl className="grid grid-cols-1 gap-app-3 sm:grid-cols-2">
                  <Detail label={ar ? "قبل إصدار التأشيرة" : "Before visa issuance"} value={ruleValue(viewing.beforeFulfillmentStep)}>
                    <span>{ruleValue(viewing.beforeFulfillmentStep)}</span>
                    {viewing.beforeFulfillmentStep?.deductVerifiedExternalFees && <span className="mt-1 block text-xs font-normal text-content-muted">{ar ? "مع خصم الرسوم الخارجية المثبتة" : "Less verified external fees"}</span>}
                  </Detail>
                  <Detail label={ar ? "عند/بعد إصدار التأشيرة" : "At/after visa issuance"} value={ruleValue(viewing.atOrAfterFulfillmentStep)}>
                    <span>{ruleValue(viewing.atOrAfterFulfillmentStep)}</span>
                    {viewing.atOrAfterFulfillmentStep?.deductVerifiedExternalFees && <span className="mt-1 block text-xs font-normal text-content-muted">{ar ? "مع خصم الرسوم الخارجية المثبتة" : "Less verified external fees"}</span>}
                  </Detail>
                </dl>
              </section> : <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "نوافذ الإلغاء" : "Cancellation windows"}</h3>
                <div className="overflow-x-auto rounded-app border border-line">
                  <table className="w-full min-w-[34rem] border-collapse text-sm leading-body">
                    <thead>
                      <tr className="bg-surface-muted text-content">
                        <th scope="col" className="px-app-3 py-app-2 text-start font-semibold">{ar ? "قبل الخدمة بـ" : "Hours before"}</th>
                        <th scope="col" className="px-app-3 py-app-2 text-start font-semibold">{ar ? "نوع الاسترداد" : "Refund type"}</th>
                        <th scope="col" className="px-app-3 py-app-2 text-start font-semibold">{ar ? "القيمة" : "Value"}</th>
                      </tr>
                    </thead>
                    <tbody className="bg-surface">
                      {(viewing.windows || []).map((rule, index) => (
                        <RuleRow
                          key={`${rule.minimumHoursBefore}-${index}`}
                          rule={rule}
                          ar={ar}
                        />
                      ))}
                      {!viewing.windows?.length && (
                        <tr>
                          <td colSpan="3" className="px-app-3 py-app-4 text-center text-content-muted">—</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>}
              <section className="space-y-app-3">
                <h3 className="m-0 text-base font-semibold leading-heading text-content">{ar ? "قواعد إضافية" : "Additional rules"}</h3>
                {(viewing.noShow || viewing.fulfillmentStarted || viewing.serviceType !== "VISA") && <div className="overflow-x-auto rounded-app border border-line">
                  <table className="w-full min-w-[34rem] border-collapse text-sm leading-body">
                    <tbody className="bg-surface">
                      <RuleRow
                        rule={viewing.noShow}
                        ar={ar}
                        label={ar ? "عدم الحضور" : "No-show"}
                      />
                      <RuleRow
                        rule={viewing.fulfillmentStarted}
                        ar={ar}
                        label={ar ? "بدء التنفيذ" : "Fulfillment started"}
                      />
                      {viewing.serviceType !== "VISA" && <RuleRow
                        rule={viewing.beforeFulfillmentStep}
                        ar={ar}
                        label={ar ? "قبل مرحلة التنفيذ" : "Before fulfillment step"}
                      />}
                      {viewing.serviceType !== "VISA" && <RuleRow
                        rule={viewing.atOrAfterFulfillmentStep}
                        ar={ar}
                        label={ar ? "عند/بعد مرحلة التنفيذ" : "At/after fulfillment step"}
                      />}
                    </tbody>
                  </table>
                </div>}
                <dl className="grid grid-cols-1 gap-app-3 sm:grid-cols-2">
                  <Detail
                    label={ar ? "حلول إلغاء المورد" : "Supplier cancellation resolutions"}
                    value={(viewing.supplierCancellation?.resolutions || []).join("، ") || "—"}
                  />
                  <Detail
                    label={ar ? "تكاليف المورد المثبتة" : "Verified supplier costs"}
                    value={viewing.deductions?.irreversibleSupplierCostsAllowed ? (ar ? "مسموح بها" : "Allowed") : (ar ? "غير مفعلة" : "Not enabled")}
                  />
                </dl>
              </section>
            </div>
          )}
        </Modal.Body>
        <Modal.Footer className="flex flex-wrap justify-end gap-app-2 border-t border-line bg-surface-muted px-app-4 py-app-3 md:px-app-6">
          <ActionButton action="close" showLabel onClick={() => setViewing(null)} />
        </Modal.Footer>
      </Modal>
      <ConfirmDialog
        show={Boolean(statusTarget)}
        onHide={() => setStatusTarget(null)}
        onConfirm={async () => {
          try {
            await setCancellationPolicyStatus(
              statusTarget._id,
              !statusTarget.isActive,
            );
            setStatusTarget(null);
            await load();
          } catch (e) {
            fail(e);
          }
        }}
        title={ar ? "تغيير حالة السياسة" : "Change policy status"}
        message={
          ar ? "هل تريد متابعة تغيير الحالة؟" : "Continue changing status?"
        }
      />
    </div>
  );
}

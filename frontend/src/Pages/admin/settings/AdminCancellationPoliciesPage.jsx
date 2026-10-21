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

const Detail = ({ label, value }) => (
  <div>
    <dt className="text-secondary small">{label}</dt>
    <dd className="fw-semibold text-break">{value ?? "—"}</dd>
  </div>
);
const RuleRow = ({ rule, ar, label }) =>
  rule ? (
    <tr>
      <td>
        {label ||
          (ar
            ? `${rule.minimumHoursBefore} ساعة أو أكثر`
            : `${rule.minimumHoursBefore} hours or more`)}
      </td>
      <td>{refundLabel(rule.refundType, ar)}</td>
      <td>{ruleValue(rule)}</td>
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
  const columns = [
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
        <div className="d-flex flex-wrap gap-2">
          <ActionButton action="view" onClick={() => setViewing(row)} />
          <ActionButton
            action="clone"
            label={ar ? "نسخ سياسة" : "Copy policy"}
            onClick={() => navigate(`${row._id}/clone`)}
          />
          <ActionButton
            action="edit"
            label={ar ? "تعديل كإصدار" : "Edit as version"}
            onClick={() => navigate(`${row._id}/edit`)}
          />
          <ActionButton
            action="add"
            label={ar ? "إصدار جديد" : "New version"}
            onClick={() => navigate(`${row._id}/versions/new`)}
          />
          <ActionButton
            action={row.isActive ? "deactivate" : "activate"}
            onClick={() => setStatusTarget(row)}
          />
        </div>
      ),
    },
  ];
  const fail = (e) => toast.error(e.response?.data?.message || e.message);
  return (
    <div className="container-fluid py-4">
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
      <EntityFilter
        filters={filters}
        setFilters={setFilters}
        config={filterConfig}
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <UniversalTable columns={columns} data={items} lang={i18n.language} />
      <Modal
        show={Boolean(viewing)}
        onHide={() => setViewing(null)}
        centered
        size="lg"
        dir={ar ? "rtl" : "ltr"}
      >
        <Modal.Header closeButton>
          <Modal.Title>{policyDisplayName(viewing, ar)}</Modal.Title>
        </Modal.Header>
        <Modal.Body className="overflow-auto" style={{ maxHeight: "75vh" }}>
          {viewing && (
            <div className="d-grid gap-4">
              <section>
                <h6>{ar ? "المعلومات الأساسية" : "Basic information"}</h6>
                <dl className="row row-cols-1 row-cols-md-2 g-3 mb-0">
                  <Detail
                    label={ar ? "الاسم" : "Policy name"}
                    value={policyDisplayName(viewing, ar)}
                  />
                  <Detail label={ar ? "الكود" : "Code"} value={viewing.code} />
                  <Detail
                    label={ar ? "الإصدار" : "Version"}
                    value={viewing.version}
                  />
                  <Detail
                    label={ar ? "الحالة" : "Status"}
                    value={
                      viewing.isActive
                        ? ar
                          ? "نشط"
                          : "Active"
                        : ar
                          ? "غير نشط"
                          : "Inactive"
                    }
                  />
                </dl>
              </section>
              <section>
                <h6>{ar ? "نطاق التطبيق" : "Applicability"}</h6>
                <dl className="row row-cols-1 row-cols-md-2 g-3 mb-0">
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
              <section>
                <h6>{ar ? "فترة السريان" : "Effective period"}</h6>
                <p className="mb-0">
                  {formatDate(viewing.effectiveFrom, ar)} —{" "}
                  {formatDate(viewing.effectiveTo, ar)}
                </p>
              </section>
              <section>
                <h6>{ar ? "إعدادات الحساب" : "Calculation settings"}</h6>
                <dl className="row row-cols-1 row-cols-md-2 g-3 mb-0">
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
              <section>
                <h6>{ar ? "نوافذ الإلغاء" : "Cancellation windows"}</h6>
                <div className="table-responsive">
                  <table className="table table-sm align-middle">
                    <thead>
                      <tr>
                        <th>{ar ? "قبل الخدمة بـ" : "Hours before"}</th>
                        <th>{ar ? "نوع الاسترداد" : "Refund type"}</th>
                        <th>{ar ? "القيمة" : "Value"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(viewing.windows || []).map((rule, index) => (
                        <RuleRow
                          key={`${rule.minimumHoursBefore}-${index}`}
                          rule={rule}
                          ar={ar}
                        />
                      ))}
                      {!viewing.windows?.length && (
                        <tr>
                          <td colSpan="3">—</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
              <section>
                <h6>{ar ? "قواعد إضافية" : "Additional rules"}</h6>
                <div className="table-responsive">
                  <table className="table table-sm">
                    <tbody>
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
                      <RuleRow
                        rule={viewing.beforeFulfillmentStep}
                        ar={ar}
                        label={`${ar ? "قبل" : "Before"} ${viewing.beforeFulfillmentStep?.step || ""}`}
                      />
                      <RuleRow
                        rule={viewing.atOrAfterFulfillmentStep}
                        ar={ar}
                        label={`${ar ? "عند/بعد" : "At/after"} ${viewing.atOrAfterFulfillmentStep?.step || ""}`}
                      />
                    </tbody>
                  </table>
                </div>
                <Detail
                  label={
                    ar
                      ? "حلول إلغاء المورد"
                      : "Supplier cancellation resolutions"
                  }
                  value={
                    (viewing.supplierCancellation?.resolutions || []).join(
                      "، ",
                    ) || "—"
                  }
                />
              </section>
            </div>
          )}
        </Modal.Body>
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

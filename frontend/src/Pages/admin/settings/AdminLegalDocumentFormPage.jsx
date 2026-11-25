import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import UniversalFormPage from "../../../Components/forms/UniversalFormPage";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import { PAYMENT_SECTION_OPTIONS } from "../../../constants/payments/paymentConfigurationConstants";
import { createLegalDocument, createLegalDocumentVersion, getLegalDocument, previewLegalDocumentNotice, updateLegalDocument } from "../../../services/api/admin/legalDocuments";
import { getCancellationPolicies } from "../../../services/api/admin/cancellationPolicies";
import { LEGAL_DOCUMENT_TYPES, legalDocumentTypeOptions } from "./AdminLegalDocumentsPage";
const manualDocumentFields = [
  { name: "titleAr", type: "text", labelAr: "العنوان بالعربية", labelEn: "Arabic title", required: true, col: 6, order: 20 },
  { name: "titleEn", type: "text", labelAr: "العنوان بالإنجليزية", labelEn: "English title", required: true, col: 6, order: 21 },
  { name: "contentAr", type: "textarea", labelAr: "المحتوى بالعربية", labelEn: "Arabic content", required: true, col: 12, order: 22 },
  { name: "contentEn", type: "textarea", labelAr: "المحتوى بالإنجليزية", labelEn: "English content", required: true, col: 12, order: 23 },
];
const dateInput = (value) => value ? new Date(value).toISOString().slice(0, 16) : "";
const NOTICE_TYPES = new Set(["CANCELLATION_NOTICE", "REFUND_NOTICE"]);
const isNoticeType = (documentType) => NOTICE_TYPES.has(String(documentType || "").toUpperCase());
const validDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const getEligibleNoticePolicies = (policies, { sectionCode, effectiveFrom } = {}) => {
  const effectiveAt = validDate(effectiveFrom);
  if (!sectionCode || !effectiveAt) return [];
  return policies.filter((policy) => {
    const startsAt = validDate(policy.effectiveFrom);
    const endsAt = policy.effectiveTo ? validDate(policy.effectiveTo) : null;
    return policy.sectionCode === sectionCode && policy.isActive === true && policy.isDeleted !== true &&
      startsAt && startsAt <= effectiveAt && (!endsAt || endsAt > effectiveAt);
  });
};

const clearIneligibleNoticePolicy = (next, policies) => {
  if (!isNoticeType(next.documentType) || !next.cancellationPolicyId) return next;
  return getEligibleNoticePolicies(policies, next).some((policy) => String(policy._id) === String(next.cancellationPolicyId))
    ? next : { ...next, cancellationPolicyId: "" };
};

const policyScope = (policy, isArabic) => [
  policy.countryCode,
  policy.supplierId && (isArabic ? `المورد: ${policy.supplierId}` : `Supplier: ${policy.supplierId}`),
  policy.productId && (isArabic ? `المنتج: ${policy.productId}` : `Product: ${policy.productId}`),
].filter(Boolean).join(" · ");

const policyOptions = (policies) => (state) => policies
  .filter((policy) => getEligibleNoticePolicies(policies, state).includes(policy))
  .map((policy) => ({
    value: policy._id,
    labelAr: `${policy.nameAr} — ${policy.code} v${policy.version} (${policy.serviceType})${policyScope(policy, true) ? ` · ${policyScope(policy, true)}` : ""}`,
    labelEn: `${policy.nameEn} — ${policy.code} v${policy.version} (${policy.serviceType})${policyScope(policy, false) ? ` · ${policyScope(policy, false)}` : ""}`,
  }));

const createFormConfig = ({ policies, mode }) => {
  const fixedIdentity = mode !== "create";
  return {
    conditionKey: "documentType",
    commonFields: [
      { name: "sectionCode", type: "select", labelAr: "القسم", labelEn: "Section", options: PAYMENT_SECTION_OPTIONS, required: true, disabled: fixedIdentity, col: 6, order: 1, onValueChange: ({ next }) => clearIneligibleNoticePolicy(next, policies) },
      { name: "documentType", type: "select", labelAr: "نوع المستند", labelEn: "Document type", options: legalDocumentTypeOptions, required: true, disabled: fixedIdentity, col: 6, order: 2, onValueChange: ({ next }) => clearIneligibleNoticePolicy(next, policies) },
      { name: "effectiveFrom", type: "datetime-local", labelAr: "ساري من", labelEn: "Effective from", required: true, col: 6, order: 3, onValueChange: ({ next }) => clearIneligibleNoticePolicy(next, policies) },
      { name: "effectiveUntil", type: "datetime-local", labelAr: "ساري حتى", labelEn: "Effective until", col: 6, order: 4 },
      { name: "isActive", type: "checkbox", labelAr: "نشط", labelEn: "Active", defaultValue: true, col: 12, order: 5 },
    ],
    conditionalFields: {
      TERMS: manualDocumentFields,
      PRIVACY: manualDocumentFields,
      CANCELLATION_NOTICE: [
        { name: "cancellationPolicyId", type: "select", labelAr: "السياسة المالية", labelEn: "Financial policy", options: policyOptions(policies), required: true, col: 12, order: 20, helpTextAr: "يُنشأ النص العربي والإنجليزي تلقائيًا من الإصدار الفعلي المختار.", helpTextEn: "Arabic and English content is generated from the selected policy version." },
        { name: "legalClausesAr", type: "textarea", labelAr: "بنود قانونية توضيحية بالعربية", labelEn: "Additional legal clauses in Arabic", col: 12, order: 21 },
        { name: "legalClausesEn", type: "textarea", labelAr: "بنود قانونية توضيحية بالإنجليزية", labelEn: "Additional legal clauses in English", col: 12, order: 22 },
      ],
      REFUND_NOTICE: [
        { name: "cancellationPolicyId", type: "select", labelAr: "السياسة المالية", labelEn: "Financial policy", options: policyOptions(policies), required: true, col: 12, order: 20, helpTextAr: "يُنشأ النص العربي والإنجليزي تلقائيًا من الإصدار الفعلي المختار.", helpTextEn: "Arabic and English content is generated from the selected policy version." },
        { name: "legalClausesAr", type: "textarea", labelAr: "بنود قانونية توضيحية بالعربية", labelEn: "Additional legal clauses in Arabic", col: 12, order: 21 },
        { name: "legalClausesEn", type: "textarea", labelAr: "بنود قانونية توضيحية بالإنجليزية", labelEn: "Additional legal clauses in English", col: 12, order: 22 },
      ],
    },
  };
};

const nextVersionEffectiveFrom = (document) => {
  const sourceDate = validDate(document?.effectiveFrom)?.getTime() || 0;
  return dateInput(new Date(Math.max(Date.now(), sourceDate + 60000)));
};

export const legalDocumentToFormData = (document, mode) => {
  const { version: _version, ...formData } = document || {};
  return {
  ...formData,
  cancellationPolicyId: String(document?.cancellationPolicy?._id || document?.cancellationPolicy || document?.cancellationPolicySnapshot?.policyId || ""),
  effectiveFrom: mode === "version" ? nextVersionEffectiveFrom(document) : dateInput(document?.effectiveFrom),
  effectiveUntil: mode === "version" ? "" : dateInput(document?.effectiveUntil),
  isActive: mode === "version" ? true : document?.isActive !== false,
  };
};

const titles = {
  create: ["إضافة مستند قانوني", "Add legal document"],
  edit: ["تعديل مسودة قانونية", "Edit legal draft"],
  version: ["إنشاء إصدار قانوني جديد", "Create new legal version"],
};

const previewControlClass = "min-h-input w-full rounded-app border border-line bg-surface px-app-3 py-app-2 text-sm leading-body text-content shadow-none focus:outline-none focus:ring-2 focus:ring-focus/20";

export default function AdminLegalDocumentFormPage({ mode = "create" }) {
  const { documentId } = useParams();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const [initialData, setInitialData] = useState(mode === "create" ? { isActive: true, documentType: LEGAL_DOCUMENT_TYPES[0], effectiveFrom: dateInput(new Date()) } : null);
  const [policies, setPolicies] = useState([]);
  const [formValues, setFormValues] = useState({});
  const [loading, setLoading] = useState(mode !== "create");
  const [lookupLoading, setLookupLoading] = useState(true);
  const [lookupError, setLookupError] = useState("");
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const savingRef = useRef(false);
  const config = useMemo(() => createFormConfig({ policies, mode }), [policies, mode]);

  const loadPolicies = useCallback(async () => {
    setLookupLoading(true); setLookupError("");
    try {
      const collected = [];
      let page = 1; let pages = 1;
      do {
        const result = await getCancellationPolicies({ isActive: true, page, limit: 100 });
        collected.push(...(result.data || []));
        pages = Math.max(1, Number(result.pagination?.pages) || 1);
        page += 1;
      } while (page <= pages);
      setPolicies([...new Map(collected.map((policy) => [String(policy._id), policy])).values()]);
    } catch (requestError) {
      setPolicies([]);
      setLookupError(requestError.response?.data?.message || requestError.message);
    } finally { setLookupLoading(false); }
  }, []);

  useEffect(() => {
    loadPolicies();
  }, [loadPolicies]);
  useEffect(() => {
    if (mode === "create") return undefined;
    let active = true;
    getLegalDocument(documentId)
      .then((result) => active && setInitialData(legalDocumentToFormData(result.data, mode)))
      .catch((requestError) => active && setError(requestError.response?.data?.message || requestError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [documentId, mode]);

  const eligiblePolicies = useMemo(() => getEligibleNoticePolicies(policies, formValues), [policies, formValues]);
  const selectedPolicy = useMemo(() => eligiblePolicies.find((policy) => String(policy._id) === String(formValues.cancellationPolicyId || "")), [eligiblePolicies, formValues.cancellationPolicyId]);

  useEffect(() => {
    if (!isNoticeType(formValues.documentType) || !selectedPolicy) {
      setPreview(null); setPreviewError(""); setPreviewLoading(false);
      return undefined;
    }
    let active = true;
    setPreviewLoading(true); setPreviewError("");
    const timer = setTimeout(() => {
      previewLegalDocumentNotice({
        sectionCode: formValues.sectionCode,
        documentType: formValues.documentType,
        cancellationPolicyId: formValues.cancellationPolicyId,
        effectiveFrom: formValues.effectiveFrom,
        legalClausesAr: formValues.legalClausesAr || "",
        legalClausesEn: formValues.legalClausesEn || "",
      }).then((result) => {
        if (active) setPreview(result.data || null);
      }).catch((requestError) => {
        if (active) setPreviewError(requestError.response?.data?.message || requestError.message);
      }).finally(() => { if (active) setPreviewLoading(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [formValues, selectedPolicy]);

  const save = async (values) => {
    if (savingRef.current) return;
  savingRef.current = true; setSaving(true); setError("");
    try {
      const { version: _version, ...payload } = values;
      if (mode === "create") await createLegalDocument(payload);
      else if (mode === "version") await createLegalDocumentVersion(documentId, payload);
      else await updateLegalDocument(documentId, payload);
      toast.success(isArabic ? "تم حفظ المستند كمسودة" : "Legal document saved as a draft");
      navigate("/admin/settings/legal-documents");
    } catch (requestError) {
      const message = requestError.response?.data?.message || requestError.message;
      setError(message); toast.error(message);
    } finally { savingRef.current = false; setSaving(false); }
  };
  const [titleAr, titleEn] = titles[mode] || titles.create;
  return <main className="relative" aria-busy={loading || lookupLoading}>
    <LoadingOverlay show={loading || lookupLoading} />
    <ErrorOverlay show={Boolean(error)} message={error} className="mx-app-4 mt-app-4" />
    {initialData && !lookupLoading && <UniversalFormPage titleAr={titleAr} titleEn={titleEn} config={config} initialData={initialData} onSave={save} loading={saving} saveLabel={isArabic ? "حفظ كمسودة" : "Save draft"} savingLabel={isArabic ? "جارٍ حفظ المسودة..." : "Saving draft..."} onCancel={() => navigate("/admin/settings/legal-documents")} onFormStateChange={setFormValues}>
      {isNoticeType(formValues.documentType) && <section className="mt-app-4 rounded-app border border-line bg-surface-muted p-app-4 shadow-app md:p-app-6" aria-live="polite">
        <div className="mb-app-4 flex flex-col gap-app-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="m-0 text-lg font-semibold leading-heading text-content">{isArabic ? "معاينة المحتوى المُولّد" : "Generated content preview"}</h2>
          {selectedPolicy && <span className="text-sm text-content-muted">{isArabic ? "من السياسة المالية المختارة" : "From the selected financial policy"}</span>}
        </div>
        {lookupError && <div className="flex flex-wrap items-center gap-app-3">
          <ErrorOverlay show message={lookupError} className="flex-1" />
          <ActionButton action="retry" size="sm" showLabel onClick={loadPolicies} />
        </div>}
        {!lookupError && !eligiblePolicies.length && <div role="status" className="rounded-app border border-warning/25 bg-warning-soft p-app-4 text-sm leading-body text-content">
          {isArabic ? "لا توجد سياسة مالية نشطة وسارية لهذا القسم وتاريخ المستند." : "No active financial policy is effective for this section and document date."}{" "}
          <Link className="font-semibold text-primary underline-offset-2 hover:underline" to="/admin/settings/cancellation-policies">{isArabic ? "إدارة السياسات المالية" : "Manage financial policies"}</Link>
        </div>}
        {previewError && <ErrorOverlay show message={previewError} />}
        <LoadingOverlay show={previewLoading} overlay={false} size="sm" text={isArabic ? "جارٍ توليد المعاينة..." : "Generating preview..."} />
        {preview && !previewLoading && <div className="grid gap-app-4 lg:grid-cols-2">
          <section dir="rtl" className="min-w-0 space-y-app-3">
            <label className="block text-sm font-semibold leading-body text-content">العنوان بالعربية
              <input className={previewControlClass} value={preview.titleAr || ""} readOnly aria-label="العنوان بالعربية" />
            </label>
            <label className="block text-sm font-semibold leading-body text-content">المحتوى بالعربية
              <textarea className={`${previewControlClass} min-h-48 resize-y`} rows={8} value={preview.contentAr || ""} readOnly aria-label="المحتوى بالعربية" />
            </label>
          </section>
          <section dir="ltr" className="min-w-0 space-y-app-3">
            <label className="block text-sm font-semibold leading-body text-content">English title
              <input className={previewControlClass} value={preview.titleEn || ""} readOnly aria-label="English title" />
            </label>
            <label className="block text-sm font-semibold leading-body text-content">English content
              <textarea className={`${previewControlClass} min-h-48 resize-y`} rows={8} value={preview.contentEn || ""} readOnly aria-label="English content" />
            </label>
          </section>
        </div>}
      </section>}
    </UniversalFormPage>}
  </main>;
}

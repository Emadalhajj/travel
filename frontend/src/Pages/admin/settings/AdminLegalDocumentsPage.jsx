import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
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
import { deleteLegalDocument, getLegalDocuments } from "../../../services/api/admin/legalDocuments";
import { publishLegalDocument } from "../../../redux/legalDocuments/legalDocumentSlice";

export const LEGAL_DOCUMENT_TYPES = ["TERMS", "PRIVACY", "CANCELLATION_NOTICE", "REFUND_NOTICE"];
const TYPE_LABELS = {
  TERMS: { ar: "الشروط والأحكام", en: "Terms and Conditions" },
  PRIVACY: { ar: "سياسة الخصوصية", en: "Privacy Policy" },
  CANCELLATION_NOTICE: { ar: "إشعار الإلغاء", en: "Cancellation Notice" },
  REFUND_NOTICE: { ar: "إشعار الاسترداد", en: "Refund Notice" },
};
export const legalDocumentTypeOptions = LEGAL_DOCUMENT_TYPES.map((value) => ({ value, labelAr: TYPE_LABELS[value].ar, labelEn: TYPE_LABELS[value].en }));
export const legalTypeLabel = (value, isArabic) => TYPE_LABELS[value]?.[isArabic ? "ar" : "en"] || value || "—";
export const legalTitle = (document, isArabic) => document?.[isArabic ? "titleAr" : "titleEn"] || document?.[isArabic ? "titleEn" : "titleAr"] || "—";
export const legalSectionLabel = (value, isArabic) => PAYMENT_SECTION_OPTIONS.find((item) => item.value === value)?.[isArabic ? "labelAr" : "labelEn"] || value || "—";
export const legalDateLabel = (value, isArabic) => value ? new Intl.DateTimeFormat(isArabic ? "ar-SA" : "en-GB", { dateStyle: "medium" }).format(new Date(value)) : "—";
export const legalPublicationStatus = (document) => ["DRAFT", "PUBLISHED", "LEGACY_REVIEW"].includes(document?.publicationStatus)
  ? document.publicationStatus : "LEGACY_REVIEW";
export const isDraftLegalDocument = (document) => legalPublicationStatus(document) === "DRAFT";
export const isPublishedLegalDocument = (document) => legalPublicationStatus(document) === "PUBLISHED";
export const legalPublicationLabel = (document, isArabic) => ({
  DRAFT: isArabic ? "مسودة" : "Draft",
  PUBLISHED: isArabic ? "منشور" : "Published",
  LEGACY_REVIEW: isArabic ? "يتطلب مراجعة" : "Requires review",
})[legalPublicationStatus(document)];
export const legalPublicationTone = (document) => ({
  DRAFT: "neutral",
  PUBLISHED: "success",
  LEGACY_REVIEW: "warning",
})[legalPublicationStatus(document)];

export default function AdminLegalDocumentsPage() {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const [publishLoading, setPublishLoading] = useState(false);
  const [filters, setFilters] = useState({ sectionCode: "", documentType: "", isActive: "" });
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setItems((await getLegalDocuments(filters)).data || []); }
    catch (requestError) { setError(requestError.response?.data?.message || requestError.message); }
    finally { setLoading(false); }
  }, [filters]);
  useEffect(() => { load(); }, [load]);
  const filterConfig = useMemo(() => ({
    sectionCode: { type: "select", placeholder: isArabic ? "القسم" : "Section", options: PAYMENT_SECTION_OPTIONS },
    documentType: { type: "select", placeholder: isArabic ? "نوع المستند" : "Document type", options: legalDocumentTypeOptions },
    isActive: { type: "select", placeholder: isArabic ? "الحالة" : "Status", options: [{ value: "true", labelAr: "نشط", labelEn: "Active" }, { value: "false", labelAr: "غير نشط", labelEn: "Inactive" }] },
  }), [isArabic]);
  const columns = useMemo(() => [
    { accessor: "title", header: isArabic ? "العنوان" : "Title", render: (row) => legalTitle(row, isArabic) },
    { accessor: "documentType", header: isArabic ? "نوع المستند" : "Document type", render: (row) => legalTypeLabel(row.documentType, isArabic) },
    { accessor: "sectionCode", header: isArabic ? "القسم" : "Section", render: (row) => legalSectionLabel(row.sectionCode, isArabic) },
    { accessor: "version", header: isArabic ? "الإصدار" : "Version" },
    { accessor: "effectiveFrom", header: isArabic ? "تاريخ السريان" : "Effective date", render: (row) => legalDateLabel(row.effectiveFrom, isArabic) },
    { accessor: "publicationStatus", header: isArabic ? "حالة النشر" : "Publication", render: (row) => <StatusBadge value={legalPublicationStatus(row).toLowerCase()} label={legalPublicationLabel(row, isArabic)} tone={legalPublicationTone(row)} isArabic={isArabic} /> },
    { accessor: "actions", header: isArabic ? "الإجراءات" : "Actions", render: (row) => <div className="flex flex-wrap gap-app-2">
      <ActionButton action="view" onClick={() => navigate(`${row._id}`)} />
      {isPublishedLegalDocument(row) && <ActionButton action="clone" label={isArabic ? "إنشاء إصدار جديد" : "Create new version"} onClick={() => navigate(`${row._id}/versions/new`)} />}
      {isDraftLegalDocument(row) && <><ActionButton action="edit" onClick={() => navigate(`${row._id}/edit`)} /><ActionButton action="complete" showLabel label={isArabic ? "نشر" : "Publish"} onClick={() => setPublishing(row)} /></>}
      {isDraftLegalDocument(row) && <ActionButton action="delete" onClick={() => setDeleting(row)} />}
    </div> },
  ], [dispatch, isArabic, navigate]);
  return <div className="container-fluid py-app-4">
    <PageHeader titleAr="المحتوى القانوني" titleEn="Legal Content" subtitleAr="إدارة المستندات وإصداراتها وربط إشعارات الإلغاء بالسياسات المالية" subtitleEn="Manage versioned legal documents and link cancellation notices to financial policies" actions={<AdminPageActions>
      <ActionButton action="manage" showLabel label={isArabic ? "سياسات الإلغاء المالية" : "Financial cancellation policies"} onClick={() => navigate("/admin/settings/cancellation-policies")} />
      <ActionButton action="add" showLabel label={isArabic ? "إضافة مستند" : "Add document"} onClick={() => navigate("new")} />
    </AdminPageActions>} />
    <div className="relative space-y-app-4" aria-busy={loading}>
      <EntityFilter filters={filters} setFilters={setFilters} config={filterConfig} className="my-0" />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <UniversalTable columns={columns} data={items} lang={i18n.language} emptyMessage={isArabic ? "لا توجد مستندات" : "No legal documents"} />
      <LoadingOverlay show={loading} />
    </div>
    <ConfirmDialog show={Boolean(deleting)} onHide={() => setDeleting(null)} onConfirm={async () => {
      try { await deleteLegalDocument(deleting._id); setDeleting(null); await load(); toast.success(isArabic ? "تم حذف المستند" : "Document deleted"); }
      catch (requestError) { toast.error(requestError.response?.data?.message || requestError.message); }
    }} title={isArabic ? "حذف المستند" : "Delete document"} message={isArabic ? "هل أنت متأكد؟" : "Are you sure?"} />
    <ConfirmDialog show={Boolean(publishing)} loading={publishLoading} onHide={() => setPublishing(null)} onConfirm={async () => {
      if (!publishing || publishLoading) return;
      setPublishLoading(true);
      try {
        const published = await dispatch(publishLegalDocument(publishing._id)).unwrap();
        setItems((current) => current.map((item) => item._id === published._id ? published : item));
        setPublishing(null);
        toast.success(isArabic ? "تم نشر المستند القانوني" : "Legal document published");
      } catch (requestError) {
        toast.error(requestError?.message || (isArabic ? "تعذر نشر المستند القانوني" : "Unable to publish the legal document"));
      } finally {
        setPublishLoading(false);
      }
    }} title={isArabic ? "نشر المستند" : "Publish document"} message={isArabic ? "سيصبح هذا الإصدار متاحًا للمستخدمين وفق تاريخ سريانه. هل تريد المتابعة؟" : "This version will become available to users according to its effective date. Do you want to continue?"} confirmText={isArabic ? "نشر المستند" : "Publish document"} variant="success" />
  </div>;
}

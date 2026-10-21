import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { Modal } from "react-bootstrap";
import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import EntityFilter from "../../../Components/common/EntityFilter";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import { PAYMENT_SECTION_OPTIONS } from "../../../constants/payments/paymentConfigurationConstants";
import { createLegalDocument, deleteLegalDocument, getLegalDocuments, updateLegalDocument } from "../../../services/api/admin/legalDocuments";

const TYPES = ["TERMS", "PRIVACY", "CANCELLATION_NOTICE", "REFUND_NOTICE"];
const TYPE_LABELS = {
  TERMS: { ar: "الشروط والأحكام", en: "Terms and Conditions" },
  PRIVACY: { ar: "سياسة الخصوصية", en: "Privacy Policy" },
  CANCELLATION_NOTICE: { ar: "سياسة الإلغاء", en: "Cancellation Policy" },
  REFUND_NOTICE: { ar: "سياسة الاسترداد", en: "Refund Policy" },
};
const typeOptions = TYPES.map((value) => ({ value, labelAr: TYPE_LABELS[value].ar, labelEn: TYPE_LABELS[value].en }));
export const legalTypeLabel = (value, isArabic) => TYPE_LABELS[value]?.[isArabic ? "ar" : "en"] || value || "—";
export const legalTitle = (document, isArabic) => document?.[isArabic ? "titleAr" : "titleEn"] || document?.[isArabic ? "titleEn" : "titleAr"] || "—";
const sectionLabel = (value, isArabic) => PAYMENT_SECTION_OPTIONS.find((item) => item.value === value)?.[isArabic ? "labelAr" : "labelEn"] || value || "—";
const dateLabel = (value, isArabic) => value ? new Intl.DateTimeFormat(isArabic ? "ar-SA" : "en-GB", { dateStyle: "medium" }).format(new Date(value)) : "—";
const formConfig = { commonFields: [
  { name: "sectionCode", type: "select", labelAr: "القسم", labelEn: "Section", options: PAYMENT_SECTION_OPTIONS, required: true, col: 6 },
  { name: "documentType", type: "select", labelAr: "نوع المستند", labelEn: "Document type", options: typeOptions, required: true, col: 6 },
  { name: "titleAr", type: "text", labelAr: "العنوان بالعربية", labelEn: "Arabic title", required: true, col: 6 },
  { name: "titleEn", type: "text", labelAr: "العنوان بالإنجليزية", labelEn: "English title", required: true, col: 6 },
  { name: "contentAr", type: "textarea", labelAr: "المحتوى بالعربية", labelEn: "Arabic content", required: true, col: 12 },
  { name: "contentEn", type: "textarea", labelAr: "المحتوى بالإنجليزية", labelEn: "English content", required: true, col: 12 },
  { name: "version", type: "text", labelAr: "الإصدار", labelEn: "Version", required: true, col: 4 },
  { name: "effectiveFrom", type: "datetime-local", labelAr: "ساري من", labelEn: "Effective from", required: true, col: 4 },
  { name: "effectiveUntil", type: "datetime-local", labelAr: "ساري حتى", labelEn: "Effective until", col: 4 },
  { name: "isActive", type: "checkbox", labelAr: "نشط", labelEn: "Active", defaultValue: true, col: 12 },
], conditionalFields: {} };

export default function AdminLegalDocumentsPage() {
  const { i18n } = useTranslation(); const isArabic = i18n.language === "ar";
  const [items, setItems] = useState([]); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const [filters, setFilters] = useState({ sectionCode: "", documentType: "", isActive: "" });
  const [editing, setEditing] = useState(null); const [viewing, setViewing] = useState(null); const [show, setShow] = useState(false); const [deleting, setDeleting] = useState(null);
  const load = useCallback(async () => { setLoading(true); setError(""); try { setItems((await getLegalDocuments(filters)).data || []); } catch (e) { setError(e.response?.data?.message || e.message); } finally { setLoading(false); } }, [filters]);
  useEffect(() => { load(); }, [load]);
  const filterConfig = useMemo(() => ({
    sectionCode: { type: "select", placeholder: isArabic ? "القسم" : "Section", options: PAYMENT_SECTION_OPTIONS },
    documentType: { type: "select", placeholder: isArabic ? "نوع المستند" : "Document type", options: typeOptions },
    isActive: { type: "select", placeholder: isArabic ? "الحالة" : "Status", options: [{ value: "true", labelAr: "نشط", labelEn: "Active" }, { value: "false", labelAr: "غير نشط", labelEn: "Inactive" }] },
  }), [isArabic]);
  const save = async (data) => { try { editing ? await updateLegalDocument(editing._id, data) : await createLegalDocument(data); setShow(false); setEditing(null); await load(); toast.success(isArabic ? "تم الحفظ" : "Saved"); } catch (e) { toast.error(e.response?.data?.message || e.message); } };
  const columns = [
    { accessor: "title", header: isArabic ? "العنوان" : "Title", render: (row) => legalTitle(row, isArabic) },
    { accessor: "documentType", header: isArabic ? "نوع المستند" : "Document type", render: (row) => legalTypeLabel(row.documentType, isArabic) },
    { accessor: "sectionCode", header: isArabic ? "القسم" : "Section", render: (row) => sectionLabel(row.sectionCode, isArabic) },
    { accessor: "version", header: isArabic ? "الإصدار" : "Version" },
    { accessor: "effectiveFrom", header: isArabic ? "تاريخ السريان" : "Effective date", render: (row) => dateLabel(row.effectiveFrom, isArabic) },
    { accessor: "isActive", header: isArabic ? "الحالة" : "Status", render: (row) => <StatusBadge value={row.isActive ? "active" : "inactive"} isArabic={isArabic} /> },
    { accessor: "actions", header: isArabic ? "الإجراءات" : "Actions", render: (row) => <div className="d-flex gap-2"><ActionButton action="view" onClick={() => setViewing(row)} /><ActionButton action="edit" onClick={() => { setEditing(row); setShow(true); }} /><ActionButton action="delete" onClick={() => setDeleting(row)} /></div> },
  ];
  return <div className="container-fluid py-4">
    <PageHeader titleAr="المحتوى القانوني" titleEn="Legal Content" subtitleAr="إدارة النصوص القانونية وإصداراتها لكل قسم" subtitleEn="Manage versioned legal content per booking section" actions={<AdminPageActions><ActionButton action="add" label={isArabic ? "إضافة مستند" : "Add document"} onClick={() => { setEditing(null); setShow(true); }} /></AdminPageActions>} />
    <EntityFilter filters={filters} setFilters={setFilters} config={filterConfig} /><LoadingOverlay show={loading} /><ErrorOverlay show={Boolean(error)} message={error} />
    <UniversalTable columns={columns} data={items} lang={i18n.language} emptyMessage={isArabic ? "لا توجد مستندات" : "No legal documents"} />
    <Modal show={Boolean(viewing)} onHide={() => setViewing(null)} centered size="lg" dir={isArabic ? "rtl" : "ltr"}>
      <Modal.Header closeButton><Modal.Title>{legalTitle(viewing, isArabic)}</Modal.Title></Modal.Header>
      <Modal.Body className="overflow-auto" style={{ maxHeight: "75vh" }}>{viewing && <div className="d-grid gap-4">
        <dl className="row row-cols-1 row-cols-md-2 g-3 mb-0">
          <div><dt className="text-secondary small">{isArabic ? "نوع المستند" : "Document type"}</dt><dd>{legalTypeLabel(viewing.documentType, isArabic)}</dd></div>
          <div><dt className="text-secondary small">{isArabic ? "القسم" : "Section"}</dt><dd>{sectionLabel(viewing.sectionCode, isArabic)}</dd></div>
          <div><dt className="text-secondary small">{isArabic ? "الإصدار" : "Version"}</dt><dd>{viewing.version}</dd></div>
          <div><dt className="text-secondary small">{isArabic ? "السريان" : "Effective period"}</dt><dd>{dateLabel(viewing.effectiveFrom, isArabic)} — {viewing.effectiveUntil ? dateLabel(viewing.effectiveUntil, isArabic) : (isArabic ? "مستمر" : "Ongoing")}</dd></div>
          <div><dt className="text-secondary small">{isArabic ? "الحالة" : "Status"}</dt><dd><StatusBadge value={viewing.isActive ? "active" : "inactive"} isArabic={isArabic} /></dd></div>
        </dl>
        <section dir="rtl"><h6>{viewing.titleAr}</h6><div className="rounded border bg-light p-3" style={{ whiteSpace: "pre-wrap", lineHeight: 1.9 }}>{viewing.contentAr}</div></section>
        <section dir="ltr"><h6>{viewing.titleEn}</h6><div className="rounded border bg-light p-3" style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{viewing.contentEn}</div></section>
      </div>}</Modal.Body>
    </Modal>
    <UniversalFormModal show={show} onHide={() => setShow(false)} onSave={save} config={formConfig} initialData={editing || { isActive: true }} titleAr={editing ? "تعديل المستند" : "إضافة مستند"} titleEn={editing ? "Edit document" : "Add document"} />
    <ConfirmDialog show={Boolean(deleting)} onHide={() => setDeleting(null)} onConfirm={async () => { await deleteLegalDocument(deleting._id); setDeleting(null); await load(); }} title={isArabic ? "حذف المستند" : "Delete document"} message={isArabic ? "هل أنت متأكد؟" : "Are you sure?"} />
  </div>;
}

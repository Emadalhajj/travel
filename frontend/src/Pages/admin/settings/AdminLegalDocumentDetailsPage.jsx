import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import { getLegalDocument } from "../../../services/api/admin/legalDocuments";
import { publishLegalDocument } from "../../../redux/legalDocuments/legalDocumentSlice";
import { isDraftLegalDocument, isPublishedLegalDocument, legalDateLabel, legalPublicationLabel, legalPublicationStatus, legalPublicationTone, legalSectionLabel, legalTitle, legalTypeLabel } from "./AdminLegalDocumentsPage";

const Detail = ({ label, value, children }) => (
  <div className="min-w-0 rounded-app border border-line bg-surface p-app-3">
    <dt className="text-xs font-medium leading-body text-content-muted">{label}</dt>
    <dd className="mb-0 mt-app-1 break-words text-sm font-semibold leading-body text-content">{(children ?? value) || "—"}</dd>
  </div>
);

export default function AdminLegalDocumentDetailsPage() {
  const { documentId } = useParams();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const dispatch = useDispatch();
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [publishLoading, setPublishLoading] = useState(false);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getLegalDocument(documentId);
      setDocument(result.data || null);
    } catch (requestError) {
      setDocument(null);
      setError(requestError.response?.data?.message || requestError.message);
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    void loadDocument();
  }, [loadDocument]);

  const snapshot = document?.cancellationPolicySnapshot;
  const titleAr = document ? legalTitle(document, true) : "تفاصيل المستند القانوني";
  const titleEn = document ? legalTitle(document, false) : "Legal document details";

  return <main className="container-fluid py-app-4">
    <PageHeader titleAr={titleAr} titleEn={titleEn} subtitleAr="عرض النسخة القانونية المحفوظة" subtitleEn="View the stored legal version" actions={<AdminPageActions>
      <ActionButton action="back" showLabel onClick={() => navigate("/admin/settings/legal-documents")} />
      {document && isPublishedLegalDocument(document) && <ActionButton action="clone" showLabel label={isArabic ? "إنشاء إصدار جديد" : "Create new version"} onClick={() => navigate(`/admin/settings/legal-documents/${documentId}/versions/new`)} />}
      {document && isDraftLegalDocument(document) && <><ActionButton action="edit" showLabel label={isArabic ? "تعديل المسودة" : "Edit draft"} onClick={() => navigate(`/admin/settings/legal-documents/${documentId}/edit`)} /><ActionButton action="complete" showLabel label={isArabic ? "نشر" : "Publish"} onClick={() => setPublishing(true)} /></>}
    </AdminPageActions>} />

    <section className="relative min-h-40" aria-busy={loading}>
      <LoadingOverlay show={loading} />
      {error && <div className="flex flex-wrap items-center gap-app-3">
        <ErrorOverlay show message={error} className="flex-1" />
        <ActionButton action="retry" size="sm" showLabel onClick={loadDocument} />
      </div>}

      {!loading && !error && !document && <div role="status" className="rounded-app border border-line bg-surface-muted p-app-6 text-center text-sm leading-body text-content-muted">
        {isArabic ? "لا تتوفر بيانات لهذا المستند القانوني." : "No data is available for this legal document."}
      </div>}

      {document && <article className="rounded-app-lg border border-line bg-surface shadow-app">
        <div className="space-y-app-6 p-app-4 md:p-app-6">
          <dl className="grid grid-cols-1 gap-app-3 md:grid-cols-2">
            <Detail label={isArabic ? "نوع المستند" : "Document type"} value={legalTypeLabel(document.documentType, isArabic)} />
            <Detail label={isArabic ? "القسم" : "Section"} value={legalSectionLabel(document.sectionCode, isArabic)} />
            <Detail label={isArabic ? "الإصدار" : "Version"} value={document.version} />
            <Detail label={isArabic ? "فترة السريان" : "Effective period"} value={`${legalDateLabel(document.effectiveFrom, isArabic)} — ${document.effectiveUntil ? legalDateLabel(document.effectiveUntil, isArabic) : (isArabic ? "مستمر" : "Ongoing")}`} />
            <Detail label={isArabic ? "الحالة" : "Status"}>
              <StatusBadge value={legalPublicationStatus(document).toLowerCase()} label={legalPublicationLabel(document, isArabic)} tone={legalPublicationTone(document)} isArabic={isArabic} />
            </Detail>
            <Detail label={isArabic ? "تاريخ النشر" : "Published at"} value={legalDateLabel(document.publishedAt, isArabic)} />
          </dl>

          {snapshot && <section className="rounded-app border border-line bg-surface-muted p-app-4" aria-label={isArabic ? "السياسة المالية الملتقطة" : "Captured financial policy"}>
            <h2 className="m-0 text-base font-semibold leading-heading text-content">{isArabic ? "السياسة المالية الملتقطة" : "Captured financial policy"}</h2>
            <dl className="mt-app-4 grid grid-cols-1 gap-app-3 md:grid-cols-2">
              <Detail label={isArabic ? "السياسة" : "Policy"} value={isArabic ? snapshot.nameAr : snapshot.nameEn} />
              <Detail label={isArabic ? "الكود والإصدار" : "Code and version"} value={`${snapshot.code} v${snapshot.version}`} />
              <Detail label={isArabic ? "الخدمة" : "Service"} value={snapshot.serviceType} />
              <Detail label={isArabic ? "مرجع الوقت" : "Time anchor"} value={snapshot.anchor} />
            </dl>
          </section>}

          <div className="grid gap-app-4 xl:grid-cols-2">
            <section dir="rtl" className="min-w-0 rounded-app border border-line bg-surface-muted p-app-4">
              <h2 className="m-0 text-base font-semibold leading-heading text-content">{document.titleAr || "—"}</h2>
              <div className="mt-app-3 whitespace-pre-wrap break-words text-sm leading-8 text-content">{document.contentAr || "—"}</div>
            </section>
            <section dir="ltr" className="min-w-0 rounded-app border border-line bg-surface-muted p-app-4">
              <h2 className="m-0 text-base font-semibold leading-heading text-content">{document.titleEn || "—"}</h2>
              <div className="mt-app-3 whitespace-pre-wrap break-words text-sm leading-7 text-content">{document.contentEn || "—"}</div>
            </section>
          </div>
        </div>
      </article>}
    </section>
    <ConfirmDialog show={publishing} loading={publishLoading} onHide={() => setPublishing(false)} onConfirm={async () => {
      if (!document || publishLoading) return;
      setPublishLoading(true);
      try {
        const published = await dispatch(publishLegalDocument(document._id)).unwrap();
        setDocument(published);
        setPublishing(false);
        toast.success(isArabic ? "تم نشر المستند القانوني" : "Legal document published");
      } catch (requestError) {
        toast.error(requestError?.message || (isArabic ? "تعذر نشر المستند القانوني" : "Unable to publish the legal document"));
      } finally {
        setPublishLoading(false);
      }
    }} title={isArabic ? "نشر المستند" : "Publish document"} message={isArabic ? "سيصبح هذا الإصدار متاحًا للمستخدمين وفق تاريخ سريانه. هل تريد المتابعة؟" : "This version will become available to users according to its effective date. Do you want to continue?"} confirmText={isArabic ? "نشر المستند" : "Publish document"} variant="success" />
  </main>;
}

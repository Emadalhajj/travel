import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router-dom";

import ActionButton from "../../../Components/common/buttons/ActionButton";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import {
  ensurePublicDraftBooking,
  selectPublicDraftBooking,
  selectPublicDraftError,
  selectPublicDraftLoading,
} from "../../../redux/public/bookingSlice";

const documentContent = (document, isArabic) =>
  isArabic ? document?.contentAr || document?.textAr : document?.contentEn || document?.textEn;

export default function PublicBookingLegalTermsPage() {
  const { draftId } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const draftBooking = useSelector(selectPublicDraftBooking);
  const loading = useSelector(selectPublicDraftLoading);
  const error = useSelector(selectPublicDraftError);
  const isArabic = (localStorage.getItem("lang") || "ar") === "ar";

  useEffect(() => {
    if (draftId) dispatch(ensurePublicDraftBooking(draftId));
  }, [dispatch, draftId]);

  if (loading) return <LoadingOverlay show overlay={false} />;
  if (error) return <ErrorOverlay error={error} onRetry={() => dispatch(ensurePublicDraftBooking(draftId, { force: true }))} />;

  const contract = draftBooking?.policyContract;
  const legalDocuments = contract?.legalDocuments || {};
  const policies = contract?.componentCancellationPolicies || [];
  const sectionClass = "scroll-mt-6 rounded-3xl border border-[color:var(--border-default)] bg-[color:var(--surface-raised)] p-5 shadow-sm md:p-6";

  return (
    <main className="min-h-screen bg-[color:var(--surface-page)] px-4 py-8" dir={isArabic ? "rtl" : "ltr"}>
      <div className="mx-auto max-w-4xl">
        <div className="mb-4">
          <ActionButton
            action="back"
            showLabel
            onClick={() =>
              navigate(
                `/booking/payment/${draftId}${window.location.search}`,
              )
            }
          />
        </div>
        <PageHeader
          eyebrowAr="المستندات القانونية"
          eyebrowEn="Legal documents"
          titleAr="الشروط والسياسات الخاصة بالحجز"
          titleEn="Booking terms and policies"
          subtitleAr="هذه المستندات هي النسخ المعتمدة المعروضة لهذا الحجز."
          subtitleEn="These are the approved documents displayed for this booking."
        />
        <nav className="my-6 flex flex-wrap gap-3 text-sm font-bold" aria-label={isArabic ? "أقسام المستندات" : "Document sections"}>
          <a className="text-primary underline underline-offset-4" href="#cancellation">{isArabic ? "الإلغاء" : "Cancellation"}</a>
          <a className="text-primary underline underline-offset-4" href="#refund">{isArabic ? "الاسترداد" : "Refund"}</a>
          <a className="text-primary underline underline-offset-4" href="#terms">{isArabic ? "الشروط" : "Terms"}</a>
          <a className="text-primary underline underline-offset-4" href="#privacy">{isArabic ? "الخصوصية" : "Privacy"}</a>
        </nav>
        <div className="space-y-5 text-[color:var(--content-default)]">
          <section id="cancellation" className={sectionClass}>
            <h2 className="text-xl font-extrabold">{isArabic ? "سياسة الإلغاء" : "Cancellation policy"}</h2>
            <div className="mt-4 space-y-4 whitespace-pre-wrap text-sm leading-7">
              {policies.map(({ sourceType, sourceId, labelAr, labelEn, policy, legalDisplay }) => (
                <article key={`${sourceType}:${sourceId}:${policy?.policyCode}`}>
                  <h3 className="font-bold">{(isArabic ? labelAr : labelEn) || (isArabic ? legalDisplay?.titleAr : legalDisplay?.titleEn)}</h3>
                  {policy?.version && <p className="mt-1 text-xs text-[color:var(--content-muted)]">{isArabic ? `إصدار السياسة: ${policy.version}` : `Policy version: ${policy.version}`}</p>}
                  <p className="mt-1">{isArabic ? legalDisplay?.contentAr : legalDisplay?.contentEn}</p>
                </article>
              ))}
              {documentContent(legalDocuments.cancellationNotice, isArabic) && <article><p className="text-xs text-[color:var(--content-muted)]">{isArabic ? `إصدار المستند: ${legalDocuments.cancellationNotice.version}` : `Document version: ${legalDocuments.cancellationNotice.version}`}</p><p className="mt-1">{documentContent(legalDocuments.cancellationNotice, isArabic)}</p></article>}
            </div>
          </section>
          <section id="refund" className={sectionClass}>
            <h2 className="text-xl font-extrabold">{isArabic ? "سياسة الاسترداد" : "Refund policy"}</h2>
            {legalDocuments.refundNotice?.version && <p className="mt-2 text-xs text-[color:var(--content-muted)]">{isArabic ? `إصدار المستند: ${legalDocuments.refundNotice.version}` : `Document version: ${legalDocuments.refundNotice.version}`}</p>}
            <p className="mt-4 whitespace-pre-wrap text-sm leading-7">{documentContent(legalDocuments.refundNotice, isArabic) || (isArabic ? "تسري قواعد الاسترداد المبينة في سياسة الإلغاء أعلاه." : "The refund rules stated in the cancellation policy above apply.")}</p>
          </section>
          <section id="terms" className={sectionClass}>
            <h2 className="text-xl font-extrabold">{isArabic ? legalDocuments.terms?.titleAr || "الشروط والأحكام" : legalDocuments.terms?.titleEn || "Terms & Conditions"}</h2>
            {legalDocuments.terms?.version && <p className="mt-2 text-xs text-[color:var(--content-muted)]">{isArabic ? `إصدار المستند: ${legalDocuments.terms.version}` : `Document version: ${legalDocuments.terms.version}`}</p>}
            <p className="mt-4 whitespace-pre-wrap text-sm leading-7">{documentContent(legalDocuments.terms, isArabic)}</p>
          </section>
          <section id="privacy" className={sectionClass}>
            <h2 className="text-xl font-extrabold">{isArabic ? legalDocuments.privacy?.titleAr || "سياسة الخصوصية" : legalDocuments.privacy?.titleEn || "Privacy Policy"}</h2>
            {legalDocuments.privacy?.version && <p className="mt-2 text-xs text-[color:var(--content-muted)]">{isArabic ? `إصدار المستند: ${legalDocuments.privacy.version}` : `Document version: ${legalDocuments.privacy.version}`}</p>}
            <p className="mt-4 whitespace-pre-wrap text-sm leading-7">{documentContent(legalDocuments.privacy, isArabic)}</p>
          </section>
        </div>
      </div>
    </main>
  );
}

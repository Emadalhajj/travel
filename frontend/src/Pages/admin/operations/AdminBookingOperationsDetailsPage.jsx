import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";

import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import EmptyState from "../../../Components/shared/common/EmptyState";
import CustomerBookingTimeline from "../../../Components/shared/booking/CustomerBookingTimeline";
import BookingFulfillmentTimeline from "../../../Components/shared/booking/BookingFulfillmentTimeline";
import {
  getFulfillmentStepLabel,
  isTerminalFulfillmentStatus,
} from "../../../config/bookingFulfillment";
import {
  apiDeliverBookingServiceDocuments,
  apiGetBookingOperationsDetails,
  apiRecordCancellationCostEvidence,
  apiRecalculatePendingCancellationEntitlement,
  apiUpdateBookingFulfillment,
  apiUploadBookingServiceDocuments,
} from "../../../services/api/admin/operations";
import FileAttachmentUploader from "../../../Components/common/FileAttachmentUploader";
import AttachmentPreviewCard from "../../../Components/shared/attachments/AttachmentPreviewCard";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import {
  apiApproveCancellationReview,
  apiRejectCancellationReview,
} from "../../../services/api/admin/operations";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import { getAdminDisplayLabel } from "../../../Utils/adminDisplayLabels";

const formatDate = (value, lang) =>
  value
    ? new Date(value).toLocaleString(lang.startsWith("ar") ? "ar-SA" : "en-US")
    : "—";
const actorName = (actor) =>
  actor
    ? [actor.firstName, actor.lastName].filter(Boolean).join(" ") ||
      actor.username ||
      actor.email ||
      "—"
    : "—";
const safeJson = (value) =>
  value == null ? "—" : JSON.stringify(value, null, 2);
const costServiceLabel = (serviceType, isArabic) =>
  ({
    VISA: isArabic ? "التأشيرة" : "Visa",
    EXTRA_SERVICE: isArabic ? "الخدمة الإضافية" : "Extra service",
    HOTEL: isArabic ? "الفندق" : "Hotel",
    TRIP: isArabic ? "الرحلة" : "Trip",
  })[serviceType] ||
  serviceType ||
  "—";
export const cancellationCostOperationKey = (bookingId, component) =>
  `cancellation:${bookingId}:cost:${component.sourceType}:${component.sourceId}`;
export const isCancellationApprovalAllowed = (decision) =>
  Boolean(decision?.eligible && !decision?.blockedReason);
export const hasExplicitNonNegativeCosts = (form = {}) =>
  [form.externalFees, form.supplierCosts].every(
    (value) =>
      value !== "" &&
      value != null &&
      Number.isFinite(Number(value)) &&
      Number(value) >= 0,
  );

export default function AdminBookingOperationsDetailsPage() {
  const { bookingId } = useParams();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fulfillmentSaving, setFulfillmentSaving] = useState(false);
  const [fulfillmentReason, setFulfillmentReason] = useState("");
  const [showFailureConfirmation, setShowFailureConfirmation] = useState(false);
  const [serviceDocumentForm, setServiceDocumentForm] = useState({
    documents: [],
    documentType: "ticket",
    titleAr: "",
    titleEn: "",
    note: "",
    sendEmail: true,
    sendWhatsapp: false,
  });
  const [documentSaving, setDocumentSaving] = useState(false);
  const [deliveryMessage, setDeliveryMessage] = useState("");
  const [cancellationAction, setCancellationAction] = useState("");
  const [cancellationSaving, setCancellationSaving] = useState(false);
  const [costEvidenceTarget, setCostEvidenceTarget] = useState(null);
  const [costEvidenceSaving, setCostEvidenceSaving] = useState(false);
  const [costEvidenceMessage, setCostEvidenceMessage] = useState("");

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const response = await apiGetBookingOperationsDetails(bookingId);
        if (active) setDetails(response.data?.data || null);
      } catch (requestError) {
        if (active)
          setError(
            requestError.response?.data?.message ||
              requestError.message ||
              (isArabic
                ? "تعذر تحميل تفاصيل الحجز"
                : "Unable to load booking details"),
          );
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [bookingId, isArabic]);

  const paymentColumns = useMemo(
    () => [
      {
        header: isArabic ? "المرجع" : "Reference",
        accessor: "paymentReference",
      },
      { header: isArabic ? "الطريقة" : "Method", render: (row) => getAdminDisplayLabel(row.methodCode, isArabic) },
      { header: isArabic ? "المزود" : "Provider", accessor: "providerCode" },
      {
        header: isArabic ? "المبلغ" : "Amount",
        render: (row) =>
          `${Number(row.amount || 0).toLocaleString()} ${row.currency || "SAR"}`,
      },
      { header: isArabic ? "الحالة" : "Status", render: (row) => getAdminDisplayLabel(row.status, isArabic) },
      {
        header: isArabic ? "تحقق بواسطة" : "Verified by",
        render: (row) => actorName(row.verifiedBy),
      },
      {
        header: isArabic ? "التاريخ" : "Date",
        render: (row) => formatDate(row.createdAt, lang),
      },
    ],
    [isArabic, lang],
  );
  const pilgrimColumns = useMemo(
    () => [
      {
        header: isArabic ? "الاسم" : "Name",
        render: (row) =>
          isArabic
            ? [row.firstNameAr, row.secondNameAr, row.lastNameAr]
                .filter(Boolean)
                .join(" ")
            : [row.firstNameEn, row.secondNameEn, row.lastNameEn]
                .filter(Boolean)
                .join(" "),
      },
      { header: isArabic ? "الجواز" : "Passport", accessor: "passportNumber" },
      { header: isArabic ? "الجنسية" : "Nationality", accessor: "nationality" },
      { header: isArabic ? "الجنس" : "Gender", accessor: "gender" },
    ],
    [isArabic],
  );

  const booking = details?.booking;
  const latestPayment = details?.payments?.at(-1);
  const fulfillmentSteps = booking?.fulfillment?.workflow || [];
  const fulfillmentIndex = fulfillmentSteps.indexOf(
    booking?.fulfillment?.currentStep,
  );
  const nextFulfillmentStep =
    fulfillmentSteps[
      Math.min(Math.max(fulfillmentIndex + 1, 0), fulfillmentSteps.length - 1)
    ];
  const fulfillmentTerminal = isTerminalFulfillmentStatus(
    booking?.fulfillment?.status,
  );
  const cancellationDecision = booking?.cancellationDecision;
  const blockedCostComponents =
    cancellationDecision?.reviewStatus === "PENDING_REVIEW"
      ? (cancellationDecision.breakdown || []).filter(
          (item) =>
            item.blockedReason === "COST_ASSESSMENT_REQUIRED" &&
            ["VISA", "EXTRA_SERVICE"].includes(item.serviceType),
        )
      : [];
  const evidenceFor = (component) =>
    (booking?.cancellationCostEvidence || []).find(
      (item) =>
        String(item.sourceType) === String(component.sourceType) &&
        String(item.sourceId) === String(component.sourceId),
    );
  const approvalAllowed = isCancellationApprovalAllowed(cancellationDecision);
  const updateFulfillment = async ({ currentStep, status = "in_progress" }) => {
    setFulfillmentSaving(true);
    setError("");
    try {
      await apiUpdateBookingFulfillment(bookingId, {
        currentStep,
        status,
        actionRequiredReason: fulfillmentReason,
      });
      const response = await apiGetBookingOperationsDetails(bookingId);
      setDetails(response.data?.data || null);
      if (status !== "action_required") setFulfillmentReason("");
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          requestError.message ||
          (isArabic
            ? "تعذر تحديث تنفيذ الخدمة"
            : "Unable to update fulfillment"),
      );
    } finally {
      setFulfillmentSaving(false);
    }
  };
  const reloadDetails = async () => {
    const response = await apiGetBookingOperationsDetails(bookingId);
    setDetails(response.data?.data || null);
  };
  const uploadServiceDocuments = async () => {
    if (!serviceDocumentForm.documents.length) return;
    setDocumentSaving(true);
    setError("");
    setDeliveryMessage("");
    try {
      const response = await apiUploadBookingServiceDocuments(
        bookingId,
        serviceDocumentForm,
      );
      const delivery = response.data?.data?.delivery || {};
      const failed = Object.entries(delivery).filter(
        ([, value]) => value?.status === "failed",
      );
      setDeliveryMessage(
        failed.length
          ? isArabic
            ? `تم حفظ المستند، وتعذر الإرسال عبر: ${failed.map(([key]) => key).join("، ")}`
            : `Document saved; delivery failed via: ${failed.map(([key]) => key).join(", ")}`
          : isArabic
            ? "تم حفظ المستند وإرساله عبر القنوات المحددة."
            : "Document saved and delivered through the selected channels.",
      );
      setServiceDocumentForm((current) => ({
        ...current,
        documents: [],
        titleAr: "",
        titleEn: "",
        note: "",
      }));
      await reloadDetails();
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          requestError.message ||
          (isArabic
            ? "تعذر رفع مستند الخدمة"
            : "Unable to upload service document"),
      );
    } finally {
      setDocumentSaving(false);
    }
  };
  const redeliverDocument = async (documentId, channel) => {
    setDocumentSaving(true);
    setError("");
    try {
      const response = await apiDeliverBookingServiceDocuments(bookingId, {
        documentIds: [documentId],
        channels: [channel],
      });
      const result = response.data?.data?.delivery?.[channel];
      setDeliveryMessage(
        result?.status === "sent"
          ? isArabic
            ? "تم إرسال المستند بنجاح."
            : "Document sent successfully."
          : result?.error ||
              (isArabic ? "تعذر إرسال المستند." : "Document delivery failed."),
      );
      await reloadDetails();
    } catch (requestError) {
      setError(requestError.response?.data?.message || requestError.message);
    } finally {
      setDocumentSaving(false);
    }
  };
  return (
    <div className="position-relative space-y-6" dir={isArabic ? "rtl" : "ltr"}>
      <PageHeader
        eyebrowAr="Booking 360°"
        eyebrowEn="Booking 360°"
        titleAr={booking?.bookingNumber || "تفاصيل الحجز التشغيلية"}
        titleEn={booking?.bookingNumber || "Booking operations details"}
        subtitleAr="الحجز، الدفع، سجل الأحداث، التدقيق والمخزون في عرض موحد."
        subtitleEn="Booking, payments, timeline, audit and inventory in one view."
        actions={<ActionButton action="back" showLabel />}
      />
      <LoadingOverlay
        show={loading}
        text={
          isArabic ? "جاري تحميل Booking 360°..." : "Loading Booking 360°..."
        }
      />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!loading && !error && !details && (
        <EmptyState
          title={isArabic ? "الحجز غير موجود" : "Booking not found"}
        />
      )}

      {details && (
        <>
          {details.attentionRequired && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 font-bold text-rose-800">
              {isArabic
                ? "هذا الحجز يحتاج إلى تدخل أو مراجعة تشغيلية."
                : "This booking requires operational attention or review."}
            </div>
          )}

          <PublicSectionCard
            title={
              isArabic ? "رحلة الحجز المبسطة" : "Simplified booking journey"
            }
          >
            <CustomerBookingTimeline
              bookingStatus={booking.bookingStatus}
              paymentStatus={booking.paymentStatus}
              latestPaymentStatus={latestPayment?.status}
              isArabic={isArabic}
            />
          </PublicSectionCard>

          {booking.cancellationDecision && (
            <PublicSectionCard
              title={isArabic ? "مراجعة طلب الإلغاء" : "Cancellation review"}
            >
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <b>{isArabic ? "حالة المراجعة" : "Review status"}</b>
                  <p>{booking.cancellationDecision.reviewStatus || "—"}</p>
                </div>
                <div>
                  <b>{isArabic ? "المبلغ المدفوع" : "Paid"}</b>
                  <p>
                    {booking.cancellationDecision.grossPaid}{" "}
                    {booking.cancellationDecision.currency}
                  </p>
                </div>
                <div>
                  <b>{isArabic ? "الاسترداد المحسوب" : "Calculated refund"}</b>
                  <p>
                    {booking.cancellationDecision.calculatedRefundAmount ??
                      booking.cancellationDecision.refundNow}{" "}
                    {booking.cancellationDecision.currency}
                  </p>
                </div>
                <div>
                  <b>{isArabic ? "الغرامات" : "Penalties"}</b>
                  <p>{booking.cancellationDecision.penalties}</p>
                </div>
                <div>
                  <b>{isArabic ? "الرسوم الخارجية" : "External fees"}</b>
                  <p>{booking.cancellationDecision.externalFees}</p>
                </div>
                <div>
                  <b>{isArabic ? "تكاليف المورد" : "Supplier costs"}</b>
                  <p>{booking.cancellationDecision.supplierCosts}</p>
                </div>
                <div>
                  <b>{isArabic ? "المبلغ المحتجز" : "Retained amount"}</b>
                  <p>
                    {booking.cancellationDecision.retainedAmount}{" "}
                    {booking.cancellationDecision.currency}
                  </p>
                </div>
                <div>
                  <b>{isArabic ? "الأهلية" : "Eligibility"}</b>
                  <p>
                    {booking.cancellationDecision.eligible
                      ? isArabic
                        ? "مؤهل"
                        : "Eligible"
                      : isArabic
                        ? "غير مؤهل"
                        : "Not eligible"}
                  </p>
                </div>
                <div>
                  <b>{isArabic ? "سبب الحجب" : "Blocking reason"}</b>
                  <p>{booking.cancellationDecision.blockedReason || "—"}</p>
                </div>
              </div>
              <p className="mt-3">
                <b>{isArabic ? "سبب العميل" : "Customer reason"}:</b>{" "}
                {booking.cancellationDecision.reason || "—"}
              </p>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="p-2">
                        {isArabic ? "المكون" : "Component"}
                      </th>
                      <th className="p-2">{isArabic ? "المدفوع" : "Paid"}</th>
                      <th className="p-2">
                        {isArabic ? "الاسترداد" : "Refund"}
                      </th>
                      <th className="p-2">
                        {isArabic ? "المحتجز" : "Retained"}
                      </th>
                      <th className="p-2">{isArabic ? "الحالة" : "Status"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(booking.cancellationDecision.breakdown || []).map(
                      (item) => (
                        <tr
                          className="border-b"
                          key={`${item.sourceType}-${item.sourceId}`}
                        >
                          <td className="p-2">
                            {costServiceLabel(item.serviceType, isArabic)}
                            <small className="block text-slate-500">
                              {getAdminDisplayLabel(item.sourceType, isArabic)}
                            </small>
                          </td>
                          <td className="p-2">
                            {item.grossPaid} {item.currency}
                          </td>
                          <td className="p-2">
                            {item.refundableAmount} {item.currency}
                          </td>
                          <td className="p-2">
                            {item.retainedAmount} {item.currency}
                          </td>
                          <td className="p-2">
                            {item.blockedReason ||
                              (item.eligible
                                ? isArabic
                                  ? "مؤهل"
                                  : "Eligible"
                                : isArabic
                                  ? "غير مؤهل"
                                  : "Not eligible")}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              {blockedCostComponents.length > 0 && (
                <section className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
                  <h3 className="font-bold text-amber-950">
                    {isArabic
                      ? "تقييم تكاليف الإلغاء مطلوب"
                      : "Cancellation cost assessment required"}
                  </h3>
                  <p className="mt-1 text-sm text-amber-900">
                    {isArabic
                      ? "يتطلب حساب مبلغ الاسترداد النهائي تأكيد الرسوم أو تكاليف المورد لهذا المكون."
                      : "The final refund calculation requires confirmed external fees or supplier costs for this component."}
                  </p>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {blockedCostComponents.map((component) => {
                      const evidence = evidenceFor(component);
                      return (
                        <article
                          key={`${component.sourceType}-${component.sourceId}`}
                          className="rounded-lg border border-amber-200 bg-white p-3"
                        >
                          <h4 className="font-bold">
                            {costServiceLabel(component.serviceType, isArabic)}
                          </h4>
                          <p className="text-xs text-slate-500">
                            {getAdminDisplayLabel(component.sourceType, isArabic)} · {component.sourceId}
                          </p>
                          <p className="mt-2 text-sm">
                            {isArabic
                              ? "التخصيص المدفوع"
                              : "Gross paid allocation"}
                            :{" "}
                            <b>
                              {component.grossPaid} {component.currency}
                            </b>
                          </p>
                          <p className="text-sm">
                            {isArabic ? "حالة التقييم" : "Assessment status"}:{" "}
                            <b>
                              {evidence?.assessmentStatus ||
                                (isArabic ? "غير مسجل" : "Not recorded")}
                            </b>
                          </p>
                          {evidence?.assessmentStatus === "CONFIRMED" &&
                            Number(evidence.externalFees) === 0 &&
                            Number(evidence.supplierCosts) === 0 && (
                              <p className="mt-2 text-sm font-semibold text-emerald-700">
                                {isArabic
                                  ? "تم التحقق من عدم وجود رسوم أو تكاليف مستحقة."
                                  : "No payable fees or costs were verified."}
                              </p>
                            )}
                          <div className="mt-3">
                            <ActionButton
                              action="edit"
                              showLabel
                              label={
                                isArabic
                                  ? "تسجيل تقييم التكلفة"
                                  : "Record cost assessment"
                              }
                              onClick={() => setCostEvidenceTarget(component)}
                            />
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
              {costEvidenceMessage && (
                <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
                  {costEvidenceMessage}
                </p>
              )}
              {booking.cancellationDecision.reviewStatus ===
                "PENDING_REVIEW" && (
                <div className="mt-4 flex gap-2">
                  <ActionButton
                    action="complete"
                    showLabel
                    disabled={!approvalAllowed}
                    label={isArabic ? "موافقة" : "Approve"}
                    onClick={() =>
                      approvalAllowed && setCancellationAction("approve")
                    }
                  />
                  <ActionButton
                    action="cancel"
                    showLabel
                    label={isArabic ? "رفض" : "Reject"}
                    onClick={() => setCancellationAction("reject")}
                  />
                </div>
              )}
              {booking.cancellationDecision.reviewStatus === "APPROVED" &&
                ["REFUND_PENDING", "REFUND_FAILED"].includes(
                  booking.cancellationDecision.settlementStatus,
                ) && (
                  <div className="mt-4">
                    <ActionButton
                      action="refresh"
                      showLabel
                      label={isArabic ? "استئناف التسوية" : "Resume settlement"}
                      onClick={async () => {
                        setCancellationSaving(true);
                        try {
                          await apiApproveCancellationReview(bookingId, {});
                          await reloadDetails();
                        } catch (requestError) {
                          setError(
                            requestError.response?.data?.message ||
                              requestError.message,
                          );
                        } finally {
                          setCancellationSaving(false);
                        }
                      }}
                    />
                  </div>
                )}
            </PublicSectionCard>
          )}

          <PublicSectionCard
            title={isArabic ? "تنفيذ الخدمة" : "Service fulfillment"}
          >
            <BookingFulfillmentTimeline
              fulfillment={booking.fulfillment}
              serviceType={booking.serviceType}
              isArabic={isArabic}
            />

            {booking.fulfillment?.customerAction?.status === "submitted" && (
              <section className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-emerald-950">
                      {isArabic ? "استجابة العميل" : "Customer response"}
                    </h3>
                    <p className="mt-1 text-xs text-emerald-800">
                      {isArabic ? "تاريخ الإرسال:" : "Submitted at:"}{" "}
                      {formatDate(
                        booking.fulfillment.customerAction.submittedAt,
                        lang,
                      )}
                    </p>
                  </div>
                  <StatusBadge
                    value={booking.fulfillment.customerAction.status}
                    isArabic={isArabic}
                  />
                </div>

                <div className="mt-4 rounded-lg border border-emerald-100 bg-white p-3">
                  <p className="text-xs font-semibold text-slate-500">
                    {isArabic ? "رسالة العميل" : "Customer message"}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                    {booking.fulfillment.customerAction.note ||
                      (isArabic
                        ? "لم يرفق العميل رسالة."
                        : "The customer did not include a message.")}
                  </p>
                </div>

                {booking.fulfillment.customerAction.documents?.length > 0 ? (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {booking.fulfillment.customerAction.documents.map(
                      (document, index) => (
                        <AttachmentPreviewCard
                          key={document.url || `${document.name}-${index}`}
                          label={
                            document.name ||
                            `${isArabic ? "مرفق العميل" : "Customer attachment"} ${index + 1}`
                          }
                          value={document.url}
                          isArabic={isArabic}
                        />
                      ),
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-600">
                    {isArabic
                      ? "لم يرفق العميل ملفات."
                      : "The customer did not attach files."}
                  </p>
                )}
              </section>
            )}

            <div className="mt-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
              <input
                className="rounded-lg border border-slate-300 px-3 py-2"
                value={fulfillmentReason}
                onChange={(event) => setFulfillmentReason(event.target.value)}
                placeholder={
                  isArabic
                    ? "سبب الإجراء المطلوب من العميل"
                    : "Reason for customer action"
                }
              />
              <ActionButton
                action="apply"
                disabled={
                  fulfillmentSaving ||
                  fulfillmentTerminal ||
                  !fulfillmentReason.trim()
                }
                onClick={() =>
                  updateFulfillment({
                    currentStep:
                      booking.fulfillment?.currentStep || fulfillmentSteps[0],
                    status: "action_required",
                  })
                }
                label={isArabic ? "طلب إجراء" : "Require action"}
              />
              <ActionButton
                action="save"
                disabled={
                  fulfillmentSaving ||
                  fulfillmentTerminal ||
                  !nextFulfillmentStep
                }
                loading={fulfillmentSaving}
                onClick={() =>
                  updateFulfillment({ currentStep: nextFulfillmentStep })
                }
                label={
                  fulfillmentSaving
                    ? isArabic
                      ? "جارٍ الحفظ..."
                      : "Saving..."
                    : `${isArabic ? "الانتقال إلى" : "Move to"} ${getFulfillmentStepLabel(nextFulfillmentStep, isArabic)}`
                }
              />
              <ActionButton
                action="cancel"
                disabled={
                  fulfillmentSaving ||
                  fulfillmentTerminal ||
                  !fulfillmentReason.trim()
                }
                onClick={() => setShowFailureConfirmation(true)}
                label={
                  isArabic
                    ? "تسجيل تعذر تنفيذ الخدمة"
                    : "Mark service fulfillment failed"
                }
              />
            </div>
          </PublicSectionCard>

          <PublicSectionCard
            title={
              isArabic
                ? "مستندات الخدمة والتسليم"
                : "Service documents and delivery"
            }
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <select
                  className="w-full rounded-lg border p-2"
                  value={serviceDocumentForm.documentType}
                  onChange={(event) =>
                    setServiceDocumentForm((current) => ({
                      ...current,
                      documentType: event.target.value,
                    }))
                  }
                >
                  <option value="ticket">
                    {isArabic ? "تذكرة" : "Ticket"}
                  </option>
                  <option value="visa">{isArabic ? "تأشيرة" : "Visa"}</option>
                  <option value="voucher">Voucher</option>
                  <option value="confirmation">
                    {isArabic ? "تأكيد حجز" : "Confirmation"}
                  </option>
                  <option value="other">{isArabic ? "أخرى" : "Other"}</option>
                </select>
                <input
                  className="w-full rounded-lg border p-2"
                  placeholder={isArabic ? "العنوان بالعربية" : "Arabic title"}
                  value={serviceDocumentForm.titleAr}
                  onChange={(event) =>
                    setServiceDocumentForm((current) => ({
                      ...current,
                      titleAr: event.target.value,
                    }))
                  }
                />
                <input
                  className="w-full rounded-lg border p-2"
                  placeholder={
                    isArabic ? "العنوان بالإنجليزية" : "English title"
                  }
                  value={serviceDocumentForm.titleEn}
                  onChange={(event) =>
                    setServiceDocumentForm((current) => ({
                      ...current,
                      titleEn: event.target.value,
                    }))
                  }
                />
                <textarea
                  className="w-full rounded-lg border p-2"
                  placeholder={isArabic ? "ملاحظة للعميل" : "Customer note"}
                  value={serviceDocumentForm.note}
                  onChange={(event) =>
                    setServiceDocumentForm((current) => ({
                      ...current,
                      note: event.target.value,
                    }))
                  }
                />
                <FileAttachmentUploader
                  labelAr="المستندات المنجزة"
                  labelEn="Completed documents"
                  name="documents"
                  maxFiles={5}
                  maxSizeMB={10}
                  acceptedTypes=".jpg,.jpeg,.png,.webp,.pdf"
                  initialFiles={serviceDocumentForm.documents}
                  onChange={(documents) =>
                    setServiceDocumentForm((current) => ({
                      ...current,
                      documents: documents.filter(
                        (item) => item instanceof File,
                      ),
                    }))
                  }
                />
                <div className="flex flex-wrap gap-4 text-sm">
                  <label>
                    <input
                      type="checkbox"
                      className="me-2"
                      checked={serviceDocumentForm.sendEmail}
                      onChange={(event) =>
                        setServiceDocumentForm((current) => ({
                          ...current,
                          sendEmail: event.target.checked,
                        }))
                      }
                    />
                    {isArabic ? "إرسال بالبريد" : "Send by email"}
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      className="me-2"
                      checked={serviceDocumentForm.sendWhatsapp}
                      onChange={(event) =>
                        setServiceDocumentForm((current) => ({
                          ...current,
                          sendWhatsapp: event.target.checked,
                        }))
                      }
                    />
                    {isArabic ? "إرسال بواتساب" : "Send by WhatsApp"}
                  </label>
                </div>
                <ActionButton
                  action="save"
                  disabled={
                    documentSaving || !serviceDocumentForm.documents.length
                  }
                  loading={documentSaving}
                  onClick={uploadServiceDocuments}
                  label={
                    documentSaving
                      ? isArabic
                        ? "جارٍ الحفظ والإرسال..."
                        : "Saving and sending..."
                      : isArabic
                        ? "حفظ وإرسال"
                        : "Save and deliver"
                  }
                />
                {deliveryMessage && (
                  <p className="text-sm font-semibold text-slate-700">
                    {deliveryMessage}
                  </p>
                )}
              </div>
              <div className="space-y-3">
                {(booking.serviceDocuments || []).map((document) => (
                  <div
                    key={document.id}
                    className="rounded-xl border border-slate-200 p-3"
                  >
                    <AttachmentPreviewCard
                      label={
                        (isArabic ? document.titleAr : document.titleEn) ||
                        document.originalName
                      }
                      value={document.url}
                      isArabic={isArabic}
                    />
                    {document.note && (
                      <p className="mt-2 text-sm text-slate-600">
                        {document.note}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      <span>
                        {isArabic ? "البريد الإلكتروني:" : "Email:"}{" "}
                        {getAdminDisplayLabel(document.delivery?.email?.status || "not_requested", isArabic)}
                      </span>
                      <span>
                        {isArabic ? "واتساب:" : "WhatsApp:"}{" "}
                        {getAdminDisplayLabel(document.delivery?.whatsapp?.status || "not_requested", isArabic)}
                      </span>
                    </div>
                    {document.delivery?.email?.status === "failed" &&
                      document.delivery.email.error && (
                        <p className="mt-2 rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">
                          {isArabic ? "البريد الإلكتروني:" : "Email:"} {document.delivery.email.error}
                        </p>
                      )}
                    {document.delivery?.whatsapp?.status === "failed" &&
                      document.delivery.whatsapp.error && (
                        <p className="mt-2 rounded bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">
                          {isArabic ? "واتساب:" : "WhatsApp:"} {document.delivery.whatsapp.error}
                        </p>
                      )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <ActionButton
                        action="retry"
                        disabled={documentSaving}
                        loading={documentSaving}
                        onClick={() => redeliverDocument(document.id, "email")}
                        label={
                          isArabic ? "إعادة إرسال بالبريد" : "Resend by email"
                        }
                      />
                      <ActionButton
                        action="retry"
                        disabled={documentSaving}
                        loading={documentSaving}
                        onClick={() =>
                          redeliverDocument(document.id, "whatsapp")
                        }
                        label={
                          isArabic
                            ? "إعادة إرسال بواتساب"
                            : "Resend by WhatsApp"
                        }
                      />
                    </div>
                  </div>
                ))}
                {!booking.serviceDocuments?.length && (
                  <p className="text-sm text-slate-400">
                    {isArabic
                      ? "لم تُرفع مستندات نهائية بعد."
                      : "No final documents uploaded yet."}
                  </p>
                )}
              </div>
            </div>
          </PublicSectionCard>

          <div className="grid gap-6 xl:grid-cols-2">
            <PublicSectionCard
              title={isArabic ? "بيانات الحجز" : "Booking information"}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  [
                    isArabic ? "رقم الحجز" : "Booking number",
                    booking.bookingNumber,
                  ],
                  [
                    isArabic ? "تاريخ ووقت الحجز" : "Booking date and time",
                    formatDate(booking.createdAt, lang),
                  ],
                  [
                    isArabic ? "حالة الحجز" : "Booking status",
                    <StatusBadge
                      value={booking.bookingStatus}
                      isArabic={isArabic}
                    />,
                  ],
                  [
                    isArabic ? "حالة الدفع" : "Payment status",
                    <StatusBadge
                      value={booking.paymentStatus}
                      type="payment"
                      isArabic={isArabic}
                    />,
                  ],
                  [
                    isArabic ? "طريقة الدفع" : "Payment method",
                    booking.paymentMethod || "—",
                  ],
                  [
                    isArabic ? "الإجمالي" : "Total",
                    `${Number(booking.pricing?.totalPrice || 0).toLocaleString()} ${booking.pricing?.currency || "SAR"}`,
                  ],
                  [
                    isArabic ? "المدفوع" : "Paid",
                    Number(booking.paidAmount || 0).toLocaleString(),
                  ],
                  [
                    isArabic ? "أنشأه" : "Created by",
                    actorName(booking.createdBy),
                  ],
                  [
                    isArabic ? "آخر تحديث" : "Updated",
                    formatDate(booking.updatedAt, lang),
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-slate-50 p-3">
                    <p className="text-xs font-semibold text-slate-500">
                      {label}
                    </p>
                    <div className="mt-1 font-bold text-slate-900">{value}</div>
                  </div>
                ))}
              </div>
            </PublicSectionCard>
            <PublicSectionCard
              title={isArabic ? "العميل والبرنامج" : "Customer and program"}
            >
              <div className="space-y-3 text-sm">
                <p>
                  <strong>{isArabic ? "العميل:" : "Customer:"}</strong>{" "}
                  {booking.customer?.name || "—"}
                </p>
                <p>
                  <strong>{isArabic ? "البريد:" : "Email:"}</strong>{" "}
                  {booking.customer?.email || "—"}
                </p>
                <p>
                  <strong>{isArabic ? "الجوال:" : "Phone:"}</strong>{" "}
                  {booking.customer?.phone || "—"}
                </p>
                <p>
                  <strong>{isArabic ? "البرنامج:" : "Program:"}</strong>{" "}
                  {(isArabic
                    ? booking.program?.nameAr
                    : booking.program?.nameEn) ||
                    booking.program?.nameAr ||
                    booking.program?.nameEn ||
                    "—"}
                </p>
                <p>
                  <strong>{isArabic ? "الفترة:" : "Period:"}</strong>{" "}
                  {formatDate(booking.program?.startDate, lang)} —{" "}
                  {formatDate(booking.program?.endDate, lang)}
                </p>
              </div>
            </PublicSectionCard>
          </div>

          <PublicSectionCard
            title={isArabic ? "المعتمرون" : "Travelers"}
            className="overflow-hidden"
          >
            <UniversalTable
              columns={pilgrimColumns}
              data={booking.pilgrims || []}
              lang={lang}
              emptyMessage={isArabic ? "لا يوجد معتمرون" : "No travelers"}
            />
          </PublicSectionCard>

          <PublicSectionCard
            title={isArabic ? "معاملات الدفع" : "Payment transactions"}
            className="overflow-hidden"
          >
            <UniversalTable
              columns={paymentColumns}
              data={details.payments || []}
              lang={lang}
              emptyMessage={
                isArabic ? "لا توجد معاملات دفع" : "No payment transactions"
              }
            />
          </PublicSectionCard>

          <div className="grid gap-6 xl:grid-cols-2">
            <PublicSectionCard
              title={isArabic ? "الخط الزمني التشغيلي" : "Operational timeline"}
            >
              <div className="space-y-3">
                {(details.timeline || []).map((entry) => (
                  <article
                    key={entry.id || `${entry.action}-${entry.createdAt}`}
                    className="border-s-4 border-emerald-500 bg-slate-50 p-4"
                  >
                    <div className="flex justify-between gap-3">
                      <strong>
                        {isArabic
                          ? entry.messageAr || entry.action
                          : entry.messageEn || entry.action}
                      </strong>
                      <small>{formatDate(entry.createdAt, lang)}</small>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {actorName(entry.performedBy)}
                    </p>
                  </article>
                ))}
                {!details.timeline?.length && (
                  <p className="text-sm text-slate-400">
                    {isArabic ? "لا توجد أحداث" : "No timeline events"}
                  </p>
                )}
              </div>
            </PublicSectionCard>
            <PublicSectionCard
              title={isArabic ? "حجز المخزون" : "Inventory hold"}
            >
              {details.inventory?.hold ? (
                <div className="space-y-3 text-sm">
                  <p>
                    <strong>{isArabic ? "الحالة:" : "Status:"}</strong>{" "}
                    {getAdminDisplayLabel(details.inventory.hold.status, isArabic)}
                  </p>
                  <p>
                    <strong>{isArabic ? "ينتهي:" : "Expires:"}</strong>{" "}
                    {formatDate(details.inventory.hold.expiresAt, lang)}
                  </p>
                  <p>
                    <strong>{isArabic ? "تم الالتزام:" : "Committed:"}</strong>{" "}
                    {formatDate(details.inventory.hold.committedAt, lang)}
                  </p>
                  <p>
                    <strong>{isArabic ? "الحجوزات:" : "Reservations:"}</strong>{" "}
                    {details.inventory.reservations?.length || 0}
                  </p>
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  {isArabic ? "لا يوجد Hold مرتبط" : "No linked hold"}
                </p>
              )}
            </PublicSectionCard>
          </div>

          <PublicSectionCard
            title={isArabic ? "سجل التدقيق المرتبط" : "Linked audit history"}
          >
            <div className="space-y-4">
              {(details.audit || []).map((entry) => (
                <details
                  key={entry.id || `${entry.entity}-${entry.createdAt}`}
                  className="rounded-xl border border-slate-200 p-4"
                >
                  <summary className="cursor-pointer font-bold">
                    {entry.entity} · {entry.action} ·{" "}
                    {formatDate(entry.createdAt, lang)} ·{" "}
                    {actorName(entry.performedBy)}
                  </summary>
                  <div className="mt-4 grid gap-4 lg:grid-cols-2">
                    <pre className="overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100">
                      {safeJson(entry.before)}
                    </pre>
                    <pre className="overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-100">
                      {safeJson(entry.after)}
                    </pre>
                  </div>
                </details>
              ))}
              {!details.audit?.length && (
                <p className="text-sm text-slate-400">
                  {isArabic
                    ? "لا توجد سجلات تدقيق مرتبطة"
                    : "No linked audit entries"}
                </p>
              )}
            </div>
          </PublicSectionCard>
        </>
      )}
      <UniversalFormModal
        show={Boolean(costEvidenceTarget)}
        onHide={() => setCostEvidenceTarget(null)}
        titleAr="تسجيل تقييم تكلفة الإلغاء"
        titleEn="Record cancellation cost assessment"
        config={{
          commonFields: [
            {
              name: "assessmentStatus",
              type: "select",
              required: true,
              labelAr: "حالة التقييم",
              labelEn: "Assessment status",
              col: 12,
              options: [
                { value: "CONFIRMED", labelAr: "مؤكد", labelEn: "Confirmed" },
                {
                  value: "PENDING",
                  labelAr: "قيد التقييم",
                  labelEn: "Pending",
                },
              ],
            },
            {
              name: "externalFees",
              type: "number",
              required: true,
              min: 0,
              labelAr: "الرسوم الخارجية",
              labelEn: "External fees",
              helpTextAr:
                costEvidenceTarget?.serviceType === "VISA"
                  ? "الرسوم الخارجية الفعلية مثل رسوم التأشيرة غير القابلة للاسترداد."
                  : "أدخل صفرًا صراحةً عند عدم وجود رسوم خارجية.",
              helpTextEn:
                costEvidenceTarget?.serviceType === "VISA"
                  ? "Actual external fees such as non-refundable visa fees."
                  : "Enter zero explicitly when there are no external fees.",
              col: 6,
            },
            {
              name: "supplierCosts",
              type: "number",
              required: true,
              min: 0,
              labelAr: "تكاليف المورد",
              labelEn: "Supplier costs",
              helpTextAr:
                costEvidenceTarget?.serviceType === "EXTRA_SERVICE"
                  ? "تكلفة المورد الفعلية التي لا يمكن استردادها."
                  : "أدخل صفرًا صراحةً عند عدم وجود تكاليف مورد.",
              helpTextEn:
                costEvidenceTarget?.serviceType === "EXTRA_SERVICE"
                  ? "Actual irreversible supplier cost."
                  : "Enter zero explicitly when there are no supplier costs.",
              col: 6,
            },
            {
              name: "currency",
              type: "text",
              required: true,
              readOnly: true,
              labelAr: "العملة",
              labelEn: "Currency",
              col: 4,
            },
            {
              name: "evidenceReference",
              type: "textarea",
              labelAr: "مرجع الدليل",
              labelEn: "Evidence reference",
              col: 8,
            },
          ],
          conditionalFields: {},
        }}
        initialData={{
          assessmentStatus: "CONFIRMED",
          externalFees: 0,
          supplierCosts: 0,
          currency:
            costEvidenceTarget?.currency ||
            booking?.cancellationDecision?.currency ||
            "SAR",
          evidenceReference: "",
        }}
        loading={costEvidenceSaving}
        onSave={async (form) => {
          if (!hasExplicitNonNegativeCosts(form)) {
            setError(
              isArabic
                ? "يجب إدخال الرسوم الخارجية وتكاليف المورد صراحةً، والصفر قيمة صحيحة."
                : "External fees and supplier costs must be explicit; zero is valid.",
            );
            return;
          }
          setCostEvidenceSaving(true);
          setError("");
          setCostEvidenceMessage("");
          try {
            await apiRecordCancellationCostEvidence(bookingId, {
              sourceType: costEvidenceTarget.sourceType,
              sourceId: costEvidenceTarget.sourceId,
              assessmentStatus: form.assessmentStatus,
              externalFees: Number(form.externalFees),
              supplierCosts: Number(form.supplierCosts),
              currency: costEvidenceTarget.currency,
              evidenceReference: form.evidenceReference || "",
              operationKey: cancellationCostOperationKey(
                bookingId,
                costEvidenceTarget,
              ),
            });
            if (form.assessmentStatus === "CONFIRMED")
              await apiRecalculatePendingCancellationEntitlement(bookingId);
            setCostEvidenceTarget(null);
            await reloadDetails();
            setCostEvidenceMessage(
              form.assessmentStatus === "CONFIRMED" &&
                Number(form.externalFees) === 0 &&
                Number(form.supplierCosts) === 0
                ? isArabic
                  ? "تم التحقق من عدم وجود رسوم أو تكاليف مستحقة."
                  : "No payable fees or costs were verified."
                : isArabic
                  ? "تم حفظ تقييم التكلفة وإعادة حساب الاستحقاق."
                  : "Cost assessment saved and entitlement recalculated.",
            );
          } catch (requestError) {
            setError(
              requestError.response?.data?.message || requestError.message,
            );
          } finally {
            setCostEvidenceSaving(false);
          }
        }}
      />
      <UniversalFormModal
        show={cancellationAction === "approve"}
        onHide={() => setCancellationAction("")}
        titleAr="اعتماد طلب الإلغاء"
        titleEn="Approve cancellation request"
        config={{
          commonFields: [
            {
              name: "approvedRefundAmount",
              type: "number",
              labelAr: "مبلغ الاسترداد المعتمد (اتركه فارغًا لاعتماد المحسوب)",
              labelEn: "Approved refund (leave empty for calculated)",
              col: 12,
            },
            {
              name: "overrideReason",
              type: "textarea",
              labelAr: "سبب التجاوز عند اختلاف المبلغ",
              labelEn: "Override reason when amount differs",
              col: 12,
            },
            {
              name: "reviewNote",
              type: "textarea",
              labelAr: "ملاحظة المراجعة",
              labelEn: "Review note",
              col: 12,
            },
          ],
          conditionalFields: {},
        }}
        initialData={{
          approvedRefundAmount: "",
          overrideReason: "",
          reviewNote: "",
        }}
        loading={cancellationSaving}
        onSave={async (form) => {
          setCancellationSaving(true);
          setError("");
          try {
            const payload = { ...form };
            if (
              payload.approvedRefundAmount === "" ||
              payload.approvedRefundAmount == null
            )
              delete payload.approvedRefundAmount;
            else
              payload.approvedRefundAmount = Number(
                payload.approvedRefundAmount,
              );
            await apiApproveCancellationReview(bookingId, payload);
            setCancellationAction("");
            await reloadDetails();
          } catch (requestError) {
            setError(
              requestError.response?.data?.message || requestError.message,
            );
          } finally {
            setCancellationSaving(false);
          }
        }}
      />
      <UniversalFormModal
        show={cancellationAction === "reject"}
        onHide={() => setCancellationAction("")}
        titleAr="رفض طلب الإلغاء"
        titleEn="Reject cancellation request"
        config={{
          commonFields: [
            {
              name: "reviewNote",
              type: "textarea",
              required: true,
              labelAr: "سبب الرفض",
              labelEn: "Rejection reason",
              col: 12,
            },
          ],
          conditionalFields: {},
        }}
        initialData={{ reviewNote: "" }}
        loading={cancellationSaving}
        onSave={async (form) => {
          setCancellationSaving(true);
          setError("");
          try {
            await apiRejectCancellationReview(bookingId, form);
            setCancellationAction("");
            await reloadDetails();
          } catch (requestError) {
            setError(
              requestError.response?.data?.message || requestError.message,
            );
          } finally {
            setCancellationSaving(false);
          }
        }}
      />
      <ConfirmDialog
        show={showFailureConfirmation}
        onHide={() => setShowFailureConfirmation(false)}
        onConfirm={async () => {
          await updateFulfillment({
            currentStep: booking.fulfillment?.currentStep,
            status: "failed",
          });
          setShowFailureConfirmation(false);
        }}
        title={
          isArabic
            ? "تأكيد تعذر تنفيذ الخدمة"
            : "Confirm service fulfillment failure"
        }
        message={
          isArabic
            ? "سيتم تسجيل تعذر تنفيذ هذه الخدمة كحالة تشغيلية نهائية. هذا الإجراء لا يلغي الحجز ولا ينفذ استردادًا ماليًا تلقائيًا. هل تريد المتابعة؟"
            : "This will mark service fulfillment as a final operational failure. It will not cancel the booking or issue an automatic refund. Do you want to continue?"
        }
        confirmText={isArabic ? "تأكيد" : "Confirm"}
        cancelText={isArabic ? "تراجع" : "Cancel"}
        variant="warning"
        loading={fulfillmentSaving}
      />
    </div>
  );
}

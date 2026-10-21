import StatusBadge from "../common/StatusBadge";
import ActionButton from "../../common/buttons/ActionButton";
import { formatDate } from "../../../Utils/dateUtils";
import { DRAFT_STEP_LABELS } from "../../../Utils/draftResumePath";

export default function DraftBookingCard({
  draft,
  isArabic = true,
  t,
  onView,
  onResume,
}) {
  const stepLabel = DRAFT_STEP_LABELS[draft.currentStep];
  const programName = getProgramName(draft, isArabic);

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm border border-slate-100">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">
              {draft.customer?.name || draft._id}
            </h2>

            <StatusBadge value={draft.status || "draft"} isArabic={isArabic} />
          </div>

          <p className="mt-2 text-sm text-slate-500">
            {programName || t("draftBooking", "مسودة حجز")}
          </p>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
            <MiniInfo
              label={t("createdAt", "تاريخ الإنشاء")}
              value={formatDate(draft.createdAt, { isArabic })}
            />

            <MiniInfo
              label={t("currentStep", "الخطوة الحالية")}
              value={
                stepLabel
                  ? isArabic
                    ? stepLabel.ar
                    : stepLabel.en
                  : draft.currentStep
              }
            />

            <MiniInfo
              label={t("travelersCount", "عدد المعتمرين")}
              value={draft.travelersCount || 0}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {onResume && (
            <ActionButton
              action="edit"
              onClick={onResume}
              showLabel
              label={t("resumeBooking", "استكمال الحجز")}
              size="lg"
            />
          )}
          <ActionButton
            action="view"
            onClick={onView}
            showLabel
            label={t("viewDraft", "عرض المسودة")}
            size="lg"
          />
        </div>
      </div>
    </div>
  );
}

function MiniInfo({ label, value }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <p className="text-xs font-semibold text-slate-500">{label}</p>

      <p className="mt-1 font-bold text-slate-900">{value ?? "-"}</p>
    </div>
  );
}

function getProgramName(draft, isArabic) {
  return isArabic
    ? draft.program?.nameAr || draft.program?.nameEn
    : draft.program?.nameEn || draft.program?.nameAr;
}

export default function FinancialDataQualityNotice({ dataQuality, isArabic = true }) {
  if (!dataQuality || dataQuality.complete) return null;

  const details = [
    [dataQuality.pendingProvableCount, isArabic ? "أدلة مثبتة تنتظر الترحيل" : "proven evidence pending migration"],
    [dataQuality.manualReviewCount, isArabic ? "حالات تحتاج مراجعة" : "manual-review cases"],
    [dataQuality.invalidEvidenceCount, isArabic ? "أدلة غير صالحة" : "invalid evidence cases"],
    [dataQuality.unknownPeriodEvidenceCount, isArabic ? "حالات بفترة تاريخية غير معروفة" : "unknown historical periods"],
  ].filter(([count]) => Number(count) > 0);

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
      <p className="mb-1 font-bold">
        {isArabic
          ? "الأرقام المعروضة مؤكدة، لكن الاكتمال التاريخي غير مكتمل."
          : "Displayed amounts are confirmed, but historical completeness is incomplete."}
      </p>
      {details.length > 0 && (
        <p className="mb-0 text-xs">
          {details.map(([count, label]) => `${label}: ${count}`).join(" • ")}
        </p>
      )}
    </div>
  );
}

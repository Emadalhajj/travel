const toneStyles = {
  emerald: {
    card: "border-emerald-100 from-emerald-50 to-white",
    accent: "bg-emerald-500",
    icon: "bg-emerald-100 text-emerald-700",
    value: "text-emerald-950",
  },
  blue: {
    card: "border-blue-100 from-blue-50 to-white",
    accent: "bg-blue-500",
    icon: "bg-blue-100 text-blue-700",
    value: "text-blue-950",
  },
  amber: {
    card: "border-amber-100 from-amber-50 to-white",
    accent: "bg-amber-500",
    icon: "bg-amber-100 text-amber-700",
    value: "text-amber-950",
  },
  rose: {
    card: "border-rose-100 from-rose-50 to-white",
    accent: "bg-rose-500",
    icon: "bg-rose-100 text-rose-700",
    value: "text-rose-950",
  },
  slate: {
    card: "border-slate-200 from-slate-50 to-white",
    accent: "bg-slate-500",
    icon: "bg-slate-100 text-slate-700",
    value: "text-slate-950",
  },
  violet: {
    card: "border-violet-100 from-violet-50 to-white",
    accent: "bg-violet-500",
    icon: "bg-violet-100 text-violet-700",
    value: "text-violet-950",
  },
};

export default function ReportKpiCard({
  label,
  value,
  hint,
  tone = "emerald",
  icon: Icon,
  compact = false,
  className = "",
}) {
  const styles = toneStyles[tone] || toneStyles.slate;
  return (
    <article
      className={`relative flex ${compact ? "min-h-32 rounded-app p-3" : "min-h-44 rounded-3xl p-5"} flex-col overflow-hidden border bg-gradient-to-b shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${styles.card} ${className}`}
    >
      <span
        className={`absolute inset-x-0 top-0 ${compact ? "h-1" : "h-1.5"} ${styles.accent}`}
        aria-hidden="true"
      />
      <div className="flex items-start justify-between gap-3">
        <p
          className={`max-w-[75%] font-bold text-slate-600 ${compact ? "text-xs leading-5" : "text-sm leading-6"}`}
        >
          {label}
        </p>
        {Icon && (
          <span
            className={`${compact ? "rounded-lg p-1.5" : "rounded-2xl p-2.5"} ${styles.icon}`}
          >
            <Icon size={compact ? 17 : 20} aria-hidden="true" />
          </span>
        )}
      </div>
      <p
        className={`mt-auto font-black leading-tight tabular-nums ${compact ? "pt-3 text-lg" : "pt-6 text-xl sm:text-2xl"} ${styles.value}`}
        dir="ltr"
      >
        {value}
      </p>
      {hint && (
        <div className="mt-2 text-xs leading-5 text-slate-500">{hint}</div>
      )}
    </article>
  );
}

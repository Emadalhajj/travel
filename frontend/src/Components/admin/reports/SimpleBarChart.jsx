import { useTranslation } from "react-i18next";

export const normalizeChartData = (data = []) => {
  const safe = data.map((item) => ({
    label: String(item?.label || "-"),
    value: Number.isFinite(Number(item?.value)) ? Number(item.value) : 0,
  }));
  const max = Math.max(0, ...safe.map((item) => item.value));
  return safe.map((item) => ({ ...item, percentage: max ? (Math.max(0, item.value) / max) * 100 : 0 }));
};

const barColors = [
  "from-blue-500 to-cyan-400",
  "from-emerald-500 to-teal-400",
  "from-violet-500 to-fuchsia-400",
  "from-amber-500 to-orange-400",
  "from-rose-500 to-pink-400",
  "from-slate-600 to-slate-400",
];

export default function SimpleBarChart({
  data = [],
  emptyLabel = "No data",
  valueFormatter = String,
  variant = "bar",
}) {
  const { i18n } = useTranslation();
  const isArabic = (i18n.language || "ar").startsWith("ar");
  const rows = normalizeChartData(data);
  if (!rows.length || rows.every((row) => row.value === 0)) {
    return <div className="flex min-h-48 items-center justify-center text-sm text-slate-400">{emptyLabel}</div>;
  }

  if (variant === "donut") {
    const positiveRows = rows.filter((row) => row.value > 0);
    if (!positiveRows.length) {
      return <div className="flex min-h-48 items-center justify-center text-sm text-slate-400">{emptyLabel}</div>;
    }
    const total = positiveRows.reduce((sum, row) => sum + row.value, 0);
    let offset = 0;
    const stops = positiveRows.map((row, index) => {
      const start = offset;
      offset += (row.value / total) * 100;
      const color = ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#f43f5e", "#64748b"][index % 6];
      return `${color} ${start}% ${offset}%`;
    });
    return (
      <div className="grid min-h-48 items-center gap-5 sm:grid-cols-[11rem_1fr]" role="img" aria-label={isArabic ? "مخطط دائري" : "Donut chart"}>
        <div className="relative mx-auto grid h-40 w-40 place-items-center rounded-full" style={{ background: `conic-gradient(${stops.join(", ")})` }}>
          <div className="grid h-24 w-24 place-items-center rounded-full bg-white text-center shadow-inner">
            <strong className="text-xl text-slate-900">{valueFormatter(total)}</strong>
            <span className="text-[11px] font-semibold text-slate-500">{isArabic ? "الإجمالي" : "Total"}</span>
          </div>
        </div>
        <div className="grid gap-2">
          {positiveRows.map((row, index) => (
            <div key={row.label} className="flex items-center justify-between gap-3 text-sm text-slate-600">
              <span className="flex min-w-0 items-center gap-2"><i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#f43f5e", "#64748b"][index % 6] }} /><span className="truncate">{row.label}</span></span>
              <strong className="tabular-nums text-slate-900">{valueFormatter(row.value)}</strong>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "line") {
    const width = Math.max(320, rows.length * 68);
    const minValue = Math.min(0, ...rows.map((row) => row.value));
    const maxValue = Math.max(0, ...rows.map((row) => row.value));
    const range = maxValue - minValue || 1;
    const zeroY = 172 - ((0 - minValue) / range) * 132;
    const points = rows.map((row, index) => {
      const x = rows.length === 1 ? width / 2 : 20 + (index * (width - 40)) / (rows.length - 1);
      const y = 172 - ((row.value - minValue) / range) * 132;
      return { ...row, x, y };
    });
    return (
      <div className="overflow-x-auto" role="img" aria-label={isArabic ? "مخطط خطي" : "Line chart"}>
        <div className="min-w-max" style={{ width }}>
          <svg viewBox={`0 0 ${width} 200`} className="h-52 w-full" aria-hidden="true">
            <defs><linearGradient id="analytics-line" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#3b82f6" stopOpacity=".28" /><stop offset="1" stopColor="#3b82f6" stopOpacity="0" /></linearGradient></defs>
            {[40, 84, 128, 172].map((y) => <line key={y} x1="16" x2={width - 16} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="4 5" />)}
            <line x1="16" x2={width - 16} y1={zeroY} y2={zeroY} stroke="#94a3b8" strokeWidth="1.5" />
            <path d={`M ${points.map(({ x, y }) => `${x} ${y}`).join(" L ")} L ${points[points.length - 1].x} ${zeroY} L ${points[0].x} ${zeroY} Z`} fill="url(#analytics-line)" />
            <polyline points={points.map(({ x, y }) => `${x},${y}`).join(" ")} fill="none" stroke="#2563eb" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            {points.map(({ label, value, x, y }) => <g key={label}><circle cx={x} cy={y} r="4.5" fill="#fff" stroke="#2563eb" strokeWidth="3"><title>{`${label}: ${valueFormatter(value)}`}</title></circle><text x={x} y="194" textAnchor="middle" className="fill-slate-500 text-[10px] font-semibold">{label}</text></g>)}
          </svg>
          <div className="flex justify-between px-3 text-xs font-black text-slate-700">{points.map(({ label, value }) => <span key={`${label}-value`}>{valueFormatter(value)}</span>)}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto pb-1" role="img" aria-label={isArabic ? "مخطط أعمدة" : "Bar chart"}>
      <div className="flex min-h-64 min-w-max items-end gap-3 border-b border-slate-200 px-2 pt-8 sm:gap-5">
        {rows.map((row, index) => (
          <div key={row.label} className="flex w-20 flex-col items-center sm:w-24">
            <span className="mb-2 text-xs font-black text-slate-800">{valueFormatter(row.value)}</span>
            <div className="flex h-40 w-full items-end justify-center rounded-t-2xl bg-slate-50/80 px-2">
              <div
                className={`w-full rounded-t-xl bg-gradient-to-t shadow-sm transition-all duration-500 ${barColors[index % barColors.length]}`}
                style={{ height: row.value > 0 ? `${Math.max(row.percentage, 5)}%` : "0%" }}
                title={`${row.label}: ${valueFormatter(row.value)}`}
              />
            </div>
            <span className="mt-3 line-clamp-2 min-h-10 text-center text-xs font-semibold leading-5 text-slate-600">{row.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

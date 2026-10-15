import { formatNumber } from "../../../Utils/numberFormat";

export const normalizeCurrencyAmounts = (values = []) => (Array.isArray(values) ? values : [])
  .filter(({ currency, amount }) => currency && Number.isFinite(Number(amount)))
  .map(({ currency, amount }) => ({
    currency: String(currency).toUpperCase(),
    amount: Number(amount),
  }))
  .sort((left, right) => left.currency.localeCompare(right.currency));

export const formatCurrencyAmountsText = (values = []) => {
  const normalized = normalizeCurrencyAmounts(values);
  if (!normalized.length) return "—";
  return normalized
    .map(({ currency, amount }) =>
      `${formatNumber(amount, { maximumFractionDigits: 2 })} ${currency}`)
    .join(" | ");
};

export default function CurrencyAmounts({ values = [], className = "" }) {
  const normalized = normalizeCurrencyAmounts(values);
  if (!normalized.length) return <span className={className}>—</span>;

  return (
    <span className={`flex flex-col gap-1 ${className}`} dir="ltr">
      {normalized.map(({ currency, amount }) => (
        <span key={currency} className="flex items-baseline justify-between gap-3 whitespace-nowrap">
          <span>{formatNumber(amount, { maximumFractionDigits: 2 })}</span>
          <span className="text-xs font-bold text-slate-500">{currency}</span>
        </span>
      ))}
    </span>
  );
}

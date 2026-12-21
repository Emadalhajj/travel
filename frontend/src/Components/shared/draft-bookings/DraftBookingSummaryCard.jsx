import PublicButton from "../buttons/PublicButton";
import { formatPrice } from "../../../Utils/roundPrice";

const SERVICE_LABELS = {
  ROOM_TYPE: { ar: "الغرفة", en: "Room" },
  UMRAH_PROGRAM: { ar: "البرنامج", en: "Program" },
  EXTRA_SERVICE: { ar: "خدمة إضافية", en: "Extra service" },
  TRIP_DEPARTURE: { ar: "الرحلة", en: "Trip" },
  EXTERNAL_FLIGHT: { ar: "الرحلة الجوية", en: "Flight" },
  VISA: { ar: "التأشيرة", en: "Visa" },
  VEHICLE_RENTAL: { ar: "تأجير المركبة", en: "Vehicle rental" },
  TRANSPORT_RESOURCE: { ar: "النقل", en: "Transport" },
};

export function DraftPriceChangeNotice({ consent, pricing, isArabic, onAccept, onEdit, busy }) {
  if (!consent || consent.acceptedAt || !pricing) return null;
  const previous = consent.previousPricing || {};
  const oldLines = previous.lines || [];
  const newLines = pricing.lines || [];
  const mixed = (pricing.currencyTotals?.length || 0) > 1 || (previous.currencyTotals?.length || 0) > 1;
  const keys = [...new Set([...oldLines, ...newLines].map((line) => `${line.sourceType}:${line.sourceId}`))];
  return <div role="alert" className="my-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
    <strong>{isArabic ? "تغير سعر الحجز، يرجى مراجعة السعر الجديد." : "Your booking price has changed. Please review the new price."}</strong>
    {mixed ? [previous, pricing].map((quote, index) => <div key={index}>{isArabic ? (index ? "السعر الجديد" : "السعر السابق") : (index ? "New total" : "Previous total")}: {(quote.currencyTotals?.length ? quote.currencyTotals : quote.currency ? [quote] : []).map((item) => <p key={item.currency}>{item.total} {item.currency}</p>)}</div>) : <><p>{isArabic ? "السعر السابق" : "Previous total"}: {previous.total ?? "—"} {previous.currency || pricing.currency}</p>
    <p>{isArabic ? "السعر الجديد" : "New total"}: {pricing.total} {pricing.currency}</p>
    {previous.total != null && previous.currency === pricing.currency && <p>{isArabic ? "الفرق" : "Difference"}: {Number((Number(pricing.total) - Number(previous.total)).toFixed(2))} {pricing.currency}</p>}</>}
    {keys.map((key) => {
      const oldLine = oldLines.find((line) => `${line.sourceType}:${line.sourceId}` === key);
      const newLine = newLines.find((line) => `${line.sourceType}:${line.sourceId}` === key);
      const oldTotal = Number(oldLine?.total || 0);
      const newTotal = Number(newLine?.total || 0);
      if (oldTotal === newTotal && oldLine?.currency === newLine?.currency) return null;
      const oldCurrency = oldLine?.currency || previous.currency;
      const newCurrency = newLine?.currency || pricing.currency;
      return <p key={key}>{newLine?.sourceType || oldLine?.sourceType} ({newLine?.sourceId || oldLine?.sourceId}): {oldCurrency === newCurrency ? `${oldTotal} → ${newTotal} (${Number((newTotal - oldTotal).toFixed(2))} ${newCurrency})` : `${oldTotal} ${oldCurrency || ""} → ${newTotal} ${newCurrency || ""}`}</p>;
    })}
    <PublicButton onClick={onAccept} disabled={busy || !consent.pricingFingerprint} loading={busy}>{isArabic ? "أوافق على السعر الجديد" : "Accept the new price"}</PublicButton>{" "}
    {onEdit && <PublicButton variant="secondary" onClick={onEdit}>{isArabic ? "تعديل الاختيارات" : "Edit selections"}</PublicButton>}
  </div>;
}

export default function DraftBookingSummaryCard({
  title,
  rows = [],
  note,
  primaryAction,
  secondaryAction,
  pricing,
  draftBooking,
  isArabic = true,
  showPricingLines = true,
  children,
}) {
  return (
    <aside className="rounded-2xl bg-white p-6 shadow-sm border border-slate-100 h-fit">
      <h2 className="text-lg font-bold text-slate-900">
        {title}
      </h2>

      <div className="mt-5 space-y-3 text-sm">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-4"
          >
            <span className="text-slate-500">{row.label}</span>

            <strong className="text-end text-slate-900">
              {row.value ?? "-"}
            </strong>
          </div>
        ))}
      </div>

      {pricing !== undefined && <div className="mt-5 space-y-3 border-t border-slate-200 pt-4" dir={isArabic ? "rtl" : "ltr"} data-testid="booking-pricing-summary">
        {Number(pricing?.version) === 2 ? <>
          <h3 className="font-bold">{isArabic ? "الخدمات المختارة" : "Selected services"}</h3>
          {showPricingLines && (pricing.lines || []).map((line, index) => {
            const products = draftBooking?.data?.selectedProducts || draftBooking?.data?.selectedProductsList || [];
            const product = products.find((item) => String(item.productId || item.roomTypeId || item.departureId || item.refId || item._id || item.id || "") === String(line.sourceId || ""));
            const name = line.sourceType === "ROOM_TYPE" ? (isArabic ? draftBooking?.hotel?.roomTypeNameAr : draftBooking?.hotel?.roomTypeNameEn) || draftBooking?.hotel?.roomType : (isArabic ? product?.nameAr : product?.nameEn) || product?.name?.[isArabic ? "ar" : "en"] || (line.sourceType === "UMRAH_PROGRAM" ? (isArabic ? draftBooking?.program?.nameAr : draftBooking?.program?.nameEn) : "");
            const currency = line.currency || pricing.currency;
            const accommodation = line.breakdown?.type === "ACCOMMODATION_NIGHTLY";
            const unit = accommodation ? (isArabic ? "للغرفة لكل إقامة" : "per room per stay") : line.chargeType === "PER_TRAVELER" ? (isArabic ? "للشخص" : "per person") : line.chargeType === "PER_BOOKING" ? (isArabic ? "للحجز" : "per booking") : (isArabic ? "للوحدة" : "per unit");
            return <div key={`${line.sourceType}-${line.sourceId}-${index}`} className="rounded-xl bg-slate-50 p-3 text-sm">
              <strong>{name || SERVICE_LABELS[line.sourceType]?.[isArabic ? "ar" : "en"] || line.sourceType}</strong>
              <p>{isArabic ? "الكمية" : "Quantity"}: {line.quantity ?? "—"}</p>
              <p>{isArabic ? "سعر الوحدة" : "Unit price"}: {line.unitPrice == null ? "—" : formatPrice(line.unitPrice, currency)} {unit}</p>
              {accommodation && (line.breakdown.nightlyRates || []).map((night, nightIndex) => <p key={`${night.date}-${nightIndex}`}>{night.date}: {formatPrice(night.rate, currency)} / {isArabic ? "ليلة" : "night"}</p>)}
              <p>{isArabic ? "الإجمالي الفرعي للخدمة" : "Service subtotal"}: {line.subtotal == null ? "—" : formatPrice(line.subtotal, currency)}</p>
            </div>;
          })}
          {(pricing.currencyTotals?.length > 1 ? pricing.currencyTotals : [pricing]).map((currencyQuote) => [
            [isArabic ? "الإجمالي الفرعي" : "Subtotal", currencyQuote.subtotal],
            [isArabic ? "خصم المنتجات والإدارة" : "Product and admin discount", currencyQuote.adminDiscountAmount],
            [isArabic ? "خصم الكوبون" : "Coupon discount", currencyQuote.couponDiscountAmount],
            [currencyQuote.lines?.length && currencyQuote.lines.every((line) => line.tax?.enabled && Number(line.tax.rate) === 15) ? (isArabic ? "ضريبة القيمة المضافة 15%" : "VAT 15%") : (isArabic ? "الضريبة" : "Tax"), currencyQuote.taxAmount],
            [isArabic ? "الإجمالي النهائي" : "Final total", currencyQuote.total],
          ].map(([label, amount]) => <div key={`${currencyQuote.currency}-${label}`} className="flex justify-between gap-3 text-sm"><span>{label}</span><strong>{amount == null ? "—" : formatPrice(amount, currencyQuote.currency)}</strong></div>))}
        </> : <p>{isArabic ? "تفاصيل السعر من الخادم غير متاحة بعد." : "Server pricing details are not available yet."}</p>}
      </div>}

      {children}

      {(primaryAction || secondaryAction) && (
        <div className="mt-6 space-y-3">
          {primaryAction && (
            <PublicButton
              fullWidth
              variant={primaryAction.variant || "primary"}
              onClick={primaryAction.onClick}
              disabled={primaryAction.disabled}
              loading={primaryAction.loading}
            >
              {primaryAction.label}
            </PublicButton>
          )}

          {secondaryAction && (
            <PublicButton
              fullWidth
              variant={secondaryAction.variant || "dangerOutline"}
              onClick={secondaryAction.onClick}
              disabled={secondaryAction.disabled}
              loading={secondaryAction.loading}
            >
              {secondaryAction.label}
            </PublicButton>
          )}
        </div>
      )}

      {note && (
        <p className="mt-4 text-xs leading-6 text-slate-500">
          {note}
        </p>
      )}
    </aside>
  );
}

// import BookingStatusBadge from "./BookingStatusBadge";
import ActionButton from "../../common/buttons/ActionButton";
import { formatDateTime } from "../../../Utils/dateUtils";
import BookingFulfillmentTimeline from "../booking/BookingFulfillmentTimeline";
import StatusBadge from "../common/StatusBadge";

export default function BookingCard({ booking, onView, isArabic = true, t }) {
  const bookingNumber =
    booking?.bookingNumber || booking?.code || booking?._id || "-";

  const status = booking?.bookingStatus || booking?.status;

  const customerName =
    booking?.customer?.name ||
    booking?.customerName ||
    booking?.pilgrims?.[0]?.fullName ||
    "-";

  const total =
    booking?.pricing?.totalAmount ||
    booking?.pricing?.total ||
    booking?.totalAmount ||
    0;

  const currency = booking?.pricing?.currency || "SAR";
  const isFlight =
    booking?.bookingContext === "SERVICE" && booking?.serviceType === "FLIGHT";
  const flightRoute = booking?.flight?.route;

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h3 className="font-semibold text-gray-800">
              {t?.("bookingNumber", "رقم الحجز") || "رقم الحجز"} {bookingNumber}
            </h3>

            <StatusBadge
              value={booking.status}
              type="booking"
              isArabic={isArabic}
            />
          </div>

          <p className="text-sm text-gray-500 mt-2">
            {t?.("customer", "العميل") || "العميل"}: {customerName}
          </p>

          <p className="text-sm text-gray-500 mt-1">
            {t?.("createdAt", "تاريخ الإنشاء") || "تاريخ الإنشاء"}:{" "}
            {formatDateTime(booking?.createdAt, { isArabic })}
          </p>
          {isFlight && (
            <p className="text-sm font-semibold text-emerald-700 mt-1">
              {flightRoute?.origin || "-"} → {flightRoute?.destination || "-"}
              {booking?.flight?.bookingReference
                ? ` · ${booking.flight.bookingReference}`
                : ""}
            </p>
          )}
        </div>

        <div className="text-right">
          <div className="font-semibold text-gray-900">
            {total} {currency}
          </div>

          {onView && (
            <ActionButton
              action="view"
              showLabel
              label={t?.("viewDetails", "عرض التفاصيل") || "عرض التفاصيل"}
              onClick={() => onView(booking)}
              className="mt-3"
            />
          )}
        </div>
      </div>

      <div className="mt-5 border-t border-gray-100 pt-4">
        <h4 className="mb-3 text-sm font-bold text-gray-700">
          {t?.("serviceFulfillment", "حالة تنفيذ الخدمة") ||
            "حالة تنفيذ الخدمة"}
        </h4>
        <BookingFulfillmentTimeline
          fulfillment={booking?.fulfillment}
          serviceType={booking?.serviceType}
          isArabic={isArabic}
        />
      </div>
    </div>
  );
}

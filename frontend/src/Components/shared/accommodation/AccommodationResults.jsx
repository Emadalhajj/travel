import { useEffect, useState } from "react";
import { BedDouble, Star } from "lucide-react";

import UniversalCardsContainer from "../../common/cards/UniversalCardsContainer";
import ActionButton from "../../common/buttons/ActionButton";
import EntityDetailsModal from "../../common/cards/EntityDetailsModal";
import EmptyState from "../common/EmptyState";
import { formatImagePath } from "../../../Utils/imageUtils";
import { getProductSelectionId } from "../../../Utils/products/productSelection";
import HotelMap, { getGoogleMapsUrl } from "./HotelMap";
import { apiGetPublicHotelMap } from "../../../services/api/public/hotelMap";

export function groupRoomsByHotel(rooms = []) {
  const groups = new Map();
  rooms.forEach((room, index) => {
    const key = String(
      room.hotel?._id || room.hotelId || room._id || `room-${index}`,
    );
    if (!groups.has(key))
      groups.set(key, { hotel: room.hotel || {}, rooms: [] });
    groups.get(key).rooms.push(room);
  });
  return [...groups.values()];
}

export function groupNightlyRates(nightlyRates = [], currency) {
  return nightlyRates.reduce((groups, night) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(night.date || "")
      ? Date.parse(`${night.date}T00:00:00Z`)
      : NaN;
    const previous = groups[groups.length - 1];
    const nightCurrency = night.currency ?? currency;
    const periodType =
      night.periodType || (night.source === "base" ? "base" : "");
    if (
      previous &&
      Number.isFinite(date) &&
      date - previous.lastDate === 86400000 &&
      previous.rate === night.rate &&
      previous.periodType === periodType &&
      previous.currency === nightCurrency
    ) {
      previous.end = night.date;
      previous.lastDate = date;
      previous.nights += 1;
    } else {
      groups.push({
        start: night.date,
        end: night.date,
        lastDate: date,
        nights: 1,
        rate: night.rate,
        periodType,
        source: night.source,
        currency: nightCurrency,
      });
    }
    return groups;
  }, []);
}

const localized = (item, field, isArabic) =>
  item?.[`${field}${isArabic ? "Ar" : "En"}`] ||
  item?.[`${field}${isArabic ? "En" : "Ar"}`] ||
  "";

const FACILITY_LABELS_AR = {
  wifi: "واي فاي",
  tv: "تلفزيون",
  minibar: "ميني بار",
  safe: "خزنة",
  balcony: "شرفة",
  seaview: "إطلالة بحرية",
  cityview: "إطلالة مدينة",
  haramview: "إطلالة الحرم",
  qabahview: "إطلالة الكعبة",
  bathtub: "بانيو",
  jacuzzi: "جاكوزي",
  kitchenette: "مطبخ صغير",
  iron: "مكواة",
  hairdryer: "مجفف شعر",
  airconditioning: "تكييف",
  heating: "تدفئة",
  soundproof: "عازل للصوت",
  crib: "سرير أطفال",
  pool: "مسبح",
  restaurant: "مطعم",
  gym: "جيم",
  spa: "سبا",
  parking: "مواقف سيارات",
  roomservice: "خدمة الغرف",
};

const imagePath = (images = [], fallback = null) =>
  formatImagePath(images[0]?.url || images[0]?.src || images[0], { fallback });

const selectedCardClass = "!border-emerald-200 !bg-emerald-50/40";

const roomPrice = (room) => {
  const price = Number(
    room.stayPricing?.total ??
      room.price ??
      room.pricing?.finalPrice ??
      room.pricing?.basePrice,
  );
  return Number.isFinite(price) ? price : null;
};

const facilityLabel = (facility, isArabic) => {
  if (typeof facility === "string") {
    const key = facility
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, "");
    return isArabic ? FACILITY_LABELS_AR[key] || facility : facility;
  }
  return (
    localized(facility, "name", isArabic) ||
    facility?.label?.[isArabic ? "ar" : "en"] ||
    facility?.label?.ar ||
    facility?.label?.en ||
    ""
  );
};

const nightlyRatePeriodLabel = (period, isArabic) =>
  `${period.nights} ${isArabic ? "ليالٍ" : period.nights === 1 ? "night" : "nights"} · ${period.rate} ${period.currency} / ${isArabic ? "ليلة" : "night"} — ${period.periodType === "base" ? (isArabic ? "سعر عادي" : "Base rate") : period.periodType === "weekend" ? (isArabic ? "نهاية أسبوع" : "Weekend") : isArabic ? "فترة خاصة" : "Special period"}`;

const hotelId = (group, index) =>
  String(
    group.hotel?._id ||
      group.rooms?.[0]?.hotelId ||
      group.rooms?.[0]?._id ||
      index,
  );

const roomCapacity = (room) =>
  Number(
    room.totalOccupancy ||
      Number(room.capacity?.maxAdults || 0) +
        Number(room.capacity?.maxChildren || 0),
  );

const gridColumnCount = () => {
  if (typeof window === "undefined") return 3;
  if (window.innerWidth >= 1024) return 3;
  if (window.innerWidth >= 768) return 2;
  return 1;
};

export default function AccommodationResults({
  rooms = [],
  selectedItems = [],
  onSelect,
  onRemove,
  isArabic = true,
  optionLabels = {},
  canSelect = true,
  mapOnly = false,
}) {
  const [openedHotelId, setOpenedHotelId] = useState(null);
  const [details, setDetails] = useState(null);
  const [columns, setColumns] = useState(gridColumnCount);
  const [mapHotels, setMapHotels] = useState([]);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState("");
  const groups = groupRoomsByHotel(rooms);
  const selectedIds = new Set(
    selectedItems.map(getProductSelectionId).filter(Boolean).map(String),
  );

  useEffect(() => {
    const updateColumns = () => setColumns(gridColumnCount());
    window.addEventListener("resize", updateColumns);
    return () => window.removeEventListener("resize", updateColumns);
  }, []);

  useEffect(() => {
    if (!mapOnly) return undefined;
    let active = true;
    setMapLoading(true);
    setMapError("");
    apiGetPublicHotelMap()
      .then((response) => {
        if (active)
          setMapHotels(
            Array.isArray(response?.data)
              ? response.data.filter((hotel) =>
                  getGoogleMapsUrl(hotel.coordinates),
                )
              : [],
          );
      })
      .catch(() => {
        if (active)
          setMapError(
            isArabic
              ? "تعذر تحميل مواقع الفنادق. يرجى المحاولة لاحقًا."
              : "Unable to load hotel locations. Please try again later.",
          );
      })
      .finally(() => {
        if (active) setMapLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mapOnly, isArabic]);

  const defaultHotelId = groups.length ? hotelId(groups[0], 0) : "";
  const activeHotelId = groups.some(
    (group, index) => hotelId(group, index) === openedHotelId,
  )
    ? openedHotelId
    : openedHotelId === ""
      ? ""
      : defaultHotelId;
  const hotelRows = Array.from(
    { length: Math.ceil(groups.length / columns) },
    (_value, index) => groups.slice(index * columns, index * columns + columns),
  );
  const formatPrice = (room) => {
    const price = roomPrice(room);
    if (price === null || !canSelect)
      return isArabic
        ? "السعر بعد تحديد التواريخ"
        : "Price after selecting dates";
    return new Intl.NumberFormat(isArabic ? "ar-SA" : "en-US", {
      maximumFractionDigits: 2,
    }).format(price);
  };
  const openDetails = (type, item) => setDetails({ type, item });

  const renderRoomSection = (group, rowIndex) => {
    const hotel = group.hotel || {};
    const hotelName =
      localized(hotel, "name", isArabic) ||
      (isArabic ? "خيارات الغرف" : "Room options");
    return (
      <section
        key={`rooms-${hotelId(group, rowIndex)}`}
        className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-app sm:p-5"
        aria-label={
          isArabic
            ? `الغرف المتاحة في ${hotelName}`
            : `Available rooms at ${hotelName}`
        }
      >
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-line pb-3">
          <div>
            <h3 className="m-0 text-base font-bold text-content">
              {hotelName}
            </h3>
            <p className="m-0 mt-1 text-xs text-content-muted">
              {isArabic ? "اختر نوع الغرفة المناسب" : "Choose your room type"}
            </p>
          </div>
          <ActionButton
            action="toggle"
            expanded
            tooltip={isArabic ? "إخفاء الغرف" : "Hide rooms"}
            onClick={() => setOpenedHotelId("")}
          />
        </div>

        <UniversalCardsContainer
          items={group.rooms}
          lang={isArabic ? "ar" : "en"}
          gridClassName="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
          showStatus={false}
          variant="catalog"
          getKey={(room) => getProductSelectionId(room) || room._id}
          getTitle={(room) =>
            localized(room, "name", isArabic) || (isArabic ? "غرفة" : "Room")
          }
          getSubtitle={() => ""}
          getImage={(room) => imagePath(room.images)}
          getIcon={() => (
            <BedDouble size={40} strokeWidth={1.5} aria-hidden="true" />
          )}
          getPrice={formatPrice}
          getCurrency={(room) =>
            canSelect && roomPrice(room) !== null
              ? room.stayPricing?.currency ||
                room.currency ||
                room.pricing?.currency ||
                "SAR"
              : ""
          }
          getCardClassName={(room) =>
            selectedIds.has(String(getProductSelectionId(room)))
              ? selectedCardClass
              : ""
          }
          getMeta={(room) => {
            return [
              ...(canSelect && roomPrice(room) !== null
                ? [
                    {
                      key: "nightly-price",
                      label: room.stayPricing
                        ? isArabic
                          ? "إجمالي الإقامة"
                          : "Stay total"
                        : isArabic
                          ? "سعر الليلة الأولى"
                          : "First-night price",
                    },
                  ]
                : []),
            ];
          }}
          getFooter={(room) => {
            const selectionId = getProductSelectionId(room);
            const selected =
              selectionId != null && selectedIds.has(String(selectionId));
            const unavailable = room.availability?.available === false;
            const adults = Number(room.capacity?.maxAdults || 0);
            const children = Number(room.capacity?.maxChildren || 0);
            const bedType =
              optionLabels.bedType?.[room.bedType] ||
              room.bedType?.replaceAll("_", " ");
            const mealPlan =
              optionLabels.mealPlan?.[room.mealPlan] ||
              room.mealPlan?.replaceAll("_", " ");
            const availableCount =
              room.availableCount ?? room.availability?.availableCount;
            return (
              <div className="space-y-3">
                <div
                  className="grid grid-cols-2 gap-2 text-xs text-content-muted"
                  data-testid="room-card-details"
                >
                  <div className="mb-0 flex items-center rounded-app border border-line bg-surface-muted px-2 py-2">
                    <span className="flex-1 text-content">
                      <span className="font-semibold">
                        {isArabic ? "البالغون" : "Adults"}:
                      </span>{" "}
                      {adults || "-"}
                    </span>
                    <span
                      className="mx-2 h-5 border-s border-line"
                      aria-hidden="true"
                    />
                    <span className="flex-1 text-content">
                      <span className="font-semibold">
                        {isArabic ? "الأطفال" : "Children"}:
                      </span>{" "}
                      {children || "-"}
                    </span>
                  </div>
                  <p className="mb-0 rounded-app border border-line bg-surface-muted px-2 py-2">
                    <span className="font-semibold text-content">
                      {isArabic ? "نوع السرير" : "Bed type"}:
                    </span>{" "}
                    {bedType || "-"}
                  </p>
                  <p className="mb-0 rounded-app border border-line bg-surface-muted px-2 py-2">
                    <span className="font-semibold text-content">
                      {isArabic ? "الوجبات" : "Meals"}:
                    </span>{" "}
                    {mealPlan || "-"}
                  </p>
                  <p className="mb-0 rounded-app border border-line bg-surface-muted px-2 py-2">
                    <span className="font-semibold text-content">
                      {isArabic ? "المتاح" : "Available"}:
                    </span>{" "}
                    {availableCount ?? "-"}
                  </p>
                </div>
                {room.stayPricing?.lines?.[0]?.breakdown?.nightlyRates && (
                  <div className="space-y-1 text-sm text-content-muted">
                    <p>
                      {isArabic ? "الليالي" : "Nights"}:{" "}
                      {room.stayPricing.lines[0].breakdown.nights} ·{" "}
                      {isArabic ? "الغرف" : "Rooms"}:{" "}
                      {room.stayPricing.lines[0].breakdown.roomsCount}
                    </p>
                    {groupNightlyRates(
                      room.stayPricing.lines[0].breakdown.nightlyRates,
                      room.stayPricing.currency,
                    ).map((period, index) => (
                      <p
                        key={`${period.start}-${index}`}
                        className="break-words"
                      >
                        <span dir="ltr">
                          {period.start} → {period.end}
                        </span>{" "}
                        · {nightlyRatePeriodLabel(period, isArabic)}
                      </p>
                    ))}
                    <p>
                      {isArabic ? "خصم الغرفة" : "Room discount"}:{" "}
                      {room.stayPricing.productDiscountAmount ??
                        room.stayPricing.lines[0].adminDiscount?.amount ??
                        0}{" "}
                      {room.stayPricing.currency}
                    </p>
                    <p>
                      {isArabic ? "الضريبة" : "Tax"}:{" "}
                      {room.stayPricing.taxAmount} {room.stayPricing.currency}
                    </p>
                    <p>
                      {isArabic ? "الإجمالي" : "Total"}:{" "}
                      {room.stayPricing.total} {room.stayPricing.currency}
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    action="view"
                    showLabel
                    label={isArabic ? "عرض التفاصيل" : "View details"}
                    onClick={() => openDetails("room", room)}
                  />
                  <ActionButton
                    action={selected ? "delete" : "add"}
                    showLabel
                    label={
                      selected
                        ? isArabic
                          ? "إزالة الغرفة"
                          : "Remove room"
                        : isArabic
                          ? "اختيار الغرفة"
                          : "Select room"
                    }
                    onClick={() =>
                      selected ? onRemove?.(room) : onSelect?.(room)
                    }
                    disabled={!selected && (unavailable || !canSelect)}
                  />
                </div>
              </div>
            );
          }}
        />
      </section>
    );
  };

  const detailFields = (() => {
    if (!details) return [];
    const item = details.item;
    if (details.type === "hotel") {
      const facilities = (item.facilities || [])
        .map((value) => facilityLabel(value, isArabic))
        .filter(Boolean)
        .join(" • ");
      const city =
        item.location?.city?.[isArabic ? "ar" : "en"] ||
        item.location?.city?.ar ||
        item.location?.city?.en ||
        item.location?.city ||
        "";
      const country =
        item.location?.country?.[isArabic ? "ar" : "en"] ||
        item.location?.country?.ar ||
        item.location?.country?.en ||
        item.location?.country?.code ||
        "";
      const area =
        (isArabic ? item.location?.area : item.location?.areaEn) ||
        item.location?.area ||
        item.location?.areaEn ||
        "";
      return [
        {
          label: isArabic ? "الوصف" : "Description",
          value: localized(item, "description", isArabic),
          col: "col-12",
        },
        {
          label: isArabic ? "الموقع" : "Location",
          value: [city, country, area]
            .filter(Boolean)
            .join("، "),
        },
        {
          label: isArabic ? "التصنيف" : "Rating",
          value: item.stars
            ? `${item.stars} ${isArabic ? "نجوم" : "stars"}`
            : "",
        },
        {
          label: isArabic ? "المرافق" : "Facilities",
          value: facilities,
          col: "col-12",
        },
        {
          label: isArabic ? "تسجيل الوصول" : "Check-in",
          value: item.policies?.checkIn,
        },
        {
          label: isArabic ? "تسجيل المغادرة" : "Check-out",
          value: item.policies?.checkOut,
        },
      ];
    }
    const capacity = roomCapacity(item);
    const amenities = (item.amenities || [])
      .map((value) => facilityLabel(value, isArabic))
      .filter(Boolean)
      .join(" • ");
    const stayLine = item.stayPricing?.lines?.[0];
    const stayBreakdown = stayLine?.breakdown;
    const nightlyRatePeriods = stayBreakdown?.nightlyRates
      ? groupNightlyRates(stayBreakdown.nightlyRates, item.stayPricing.currency)
      : [];
    return [
      {
        label: isArabic ? "الوصف" : "Description",
        value: localized(item, "description", isArabic),
        col: "col-12",
      },
      {
        label: isArabic ? "السعة" : "Capacity",
        value: capacity ? `${capacity} ${isArabic ? "ضيوف" : "guests"}` : "",
      },
      {
        label: isArabic ? "البالغون" : "Adults",
        value: item.capacity?.maxAdults,
      },
      {
        label: isArabic ? "الأطفال" : "Children",
        value: item.capacity?.maxChildren,
      },
      {
        label: isArabic ? "نوع السرير" : "Bed type",
        value:
          optionLabels.bedType?.[item.bedType] ||
          item.bedType?.replaceAll("_", " "),
      },
      {
        label: isArabic ? "خطة الوجبات" : "Meal plan",
        value:
          optionLabels.mealPlan?.[item.mealPlan] ||
          item.mealPlan?.replaceAll("_", " "),
      },
      {
        label: isArabic ? "مساحة الغرفة" : "Room size",
        value: item.size ? `${item.size} ${isArabic ? "م²" : "m²"}` : "",
      },
      {
        label: item.stayPricing
          ? isArabic
            ? "إجمالي الإقامة"
            : "Stay total"
          : isArabic
            ? "السعر لليلة"
            : "Nightly price",
        value:
          roomPrice(item) === null
            ? ""
            : `${formatPrice(item)} ${item.stayPricing?.currency || item.currency || item.pricing?.currency || "SAR"}`,
      },
      { label: isArabic ? "المتاح" : "Available", value: item.availableCount },
      ...(item.availability?.checkIn && item.availability?.checkOut
        ? [
            {
              label: isArabic ? "فترة الإقامة" : "Stay period",
              value: `${item.availability.checkIn} → ${item.availability.checkOut}${item.availability.nights ? ` (${item.availability.nights} ${isArabic ? "ليالٍ" : "nights"})` : ""}`,
            },
          ]
        : []),
      ...(stayBreakdown
        ? [
            {
              label: isArabic ? "تفاصيل الإقامة" : "Stay details",
              value: `${stayBreakdown.nights ?? 0} ${isArabic ? "ليالٍ" : "nights"} · ${stayBreakdown.roomsCount ?? 0} ${isArabic ? "غرف" : Number(stayBreakdown.roomsCount) === 1 ? "room" : "rooms"}`,
            },
          ]
        : []),
      ...(nightlyRatePeriods.length
        ? [
            {
              label: isArabic ? "الأسعار حسب الفترات" : "Rates by period",
              col: "col-12",
              value: (
                <div className="space-y-1">
                  {nightlyRatePeriods.map((period, index) => (
                    <p
                      key={`${period.start}-${index}`}
                      className="mb-0 break-words"
                    >
                      <span dir="ltr">
                        {period.start} → {period.end}
                      </span>{" "}
                      · {nightlyRatePeriodLabel(period, isArabic)}
                    </p>
                  ))}
                </div>
              ),
            },
          ]
        : []),
      ...(item.stayPricing
        ? [
            {
              label: isArabic ? "خصم الغرفة" : "Room discount",
              value:
                `${item.stayPricing.productDiscountAmount ?? stayLine?.adminDiscount?.amount ?? 0} ${item.stayPricing.currency || ""}`.trim(),
            },
            {
              label: isArabic ? "الضريبة" : "Tax",
              value:
                `${item.stayPricing.taxAmount ?? 0} ${item.stayPricing.currency || ""}`.trim(),
            },
          ]
        : []),
      {
        label: isArabic ? "المرافق" : "Amenities",
        value: amenities,
        col: "col-12",
      },
    ];
  })();

  return (
    <div className="space-y-5" dir={isArabic ? "rtl" : "ltr"}>
      {!mapOnly && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ActionButton
            action="view"
            showLabel
            label={isArabic ? "عرض الفنادق على الخريطة" : "View hotels on map"}
            onClick={() => {
              const tab = window.open(
                "/services/hotels?accommodationMap=1",
                "_blank",
              );
              if (tab) tab.opener = null;
              else
                setMapError(
                  isArabic
                    ? "تعذر فتح الخريطة؛ تحقق من إعدادات النوافذ المنبثقة."
                    : "Unable to open the map; check your pop-up settings.",
                );
            }}
          />
        </div>
      )}
      {!mapOnly && mapError && <p role="alert">{mapError}</p>}

      {mapOnly ? (
        <section
          className="relative min-h-80 rounded-2xl border border-line bg-surface p-3 sm:p-4"
          aria-label={isArabic ? "خريطة الفنادق" : "Hotel map"}
        >
          {mapLoading && (
            <p role="status">
              {isArabic
                ? "جارٍ تحميل مواقع الفنادق..."
                : "Loading hotel locations..."}
            </p>
          )}
          {mapError && <p role="alert">{mapError}</p>}
          {!mapLoading && !mapError && mapHotels.length === 0 && (
            <EmptyState
              icon="🏨"
              title={
                isArabic
                  ? "لا توجد فنادق بمواقع مسجلة"
                  : "No hotels with recorded locations"
              }
            />
          )}
          {!mapLoading && !mapError && mapHotels.length > 0 && (
            <HotelMap
              hotels={mapHotels}
              fullPage
              isArabic={isArabic}
              onDetails={(hotel) =>
                setDetails({
                  type: "hotel",
                  item: {
                    ...hotel,
                    _id: hotel.id,
                    images: hotel.image ? [hotel.image] : [],
                  },
                })
              }
            />
          )}
        </section>
      ) : !groups.length ? (
        <EmptyState
          icon="🏨"
          title={
            isArabic
              ? "لا توجد أماكن إقامة مطابقة"
              : "No matching accommodation"
          }
        />
      ) : (
        hotelRows.map((row, rowIndex) => {
          const openedGroup = row.find(
            (group, index) =>
              hotelId(group, rowIndex * columns + index) === activeHotelId,
          );
          return (
            <div
              key={`hotel-row-${rowIndex}`}
              className="space-y-5"
              data-testid={`hotel-row-${rowIndex}`}
            >
              <UniversalCardsContainer
                items={row}
                lang={isArabic ? "ar" : "en"}
                gridClassName={`grid grid-cols-1 gap-4 ${columns >= 2 ? "md:grid-cols-2" : ""} ${columns >= 3 ? "lg:grid-cols-3" : ""}`}
                showStatus={false}
                variant="catalog"
                getKey={(group, index) =>
                  hotelId(group, rowIndex * columns + index)
                }
                getTitle={(group) =>
                  localized(group.hotel, "name", isArabic) ||
                  (isArabic ? "مكان إقامة" : "Accommodation")
                }
                getSubtitle={(group) =>
                  localized(group.hotel, "description", isArabic) ||
                  group.hotel?.location?.city?.[isArabic ? "ar" : "en"] ||
                  group.hotel?.location?.city?.ar ||
                  group.hotel?.location?.city?.en ||
                  group.hotel?.location?.city ||
                  ""
                }
                getImage={(group) => imagePath(group.hotel?.images || [])}
                getIcon={() => (
                  <BedDouble size={40} strokeWidth={1.5} aria-hidden="true" />
                )}
                getCardClassName={(group, index) =>
                  hotelId(group, rowIndex * columns + index) === activeHotelId
                    ? selectedCardClass
                    : ""
                }
                getMeta={(group) => {
                  const stars = Math.max(
                    0,
                    Math.min(5, Number(group.hotel?.stars) || 0),
                  );
                  return [
                    {
                      key: "rooms",
                      label: `${group.rooms.length} ${isArabic ? "نوع غرفة" : "room options"}`,
                      icon: <BedDouble size={16} aria-hidden="true" />,
                    },
                    ...(stars
                      ? [
                          {
                            key: "stars",
                            label: `${stars} ${isArabic ? "نجوم" : "stars"}`,
                            icon: <Star size={16} aria-hidden="true" />,
                          },
                        ]
                      : []),
                  ];
                }}
                getFooter={(group, index) => {
                  const id = hotelId(group, rowIndex * columns + index);
                  const isOpen = id === activeHotelId;
                  return (
                    <div className="flex flex-wrap gap-2">
                      <ActionButton
                        action="view"
                        showLabel
                        label={isArabic ? "عرض التفاصيل" : "View details"}
                        onClick={() => openDetails("hotel", group.hotel)}
                      />
                      {getGoogleMapsUrl(group.hotel?.location?.coordinates) && (
                        <a
                          href={getGoogleMapsUrl(
                            group.hotel.location.coordinates,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-app border border-line bg-surface px-3 py-2 text-sm"
                        >
                          {isArabic
                            ? "عرض على Google Maps"
                            : "View on Google Maps"}
                        </a>
                      )}
                      <ActionButton
                        action="toggle"
                        expanded={isOpen}
                        showLabel
                        label={
                          isOpen
                            ? isArabic
                              ? "إخفاء الغرف"
                              : "Hide rooms"
                            : isArabic
                              ? "عرض الغرف والأسعار"
                              : "View rooms and prices"
                        }
                        onClick={() => setOpenedHotelId(isOpen ? "" : id)}
                      />
                    </div>
                  );
                }}
              />
              {openedGroup && renderRoomSection(openedGroup, rowIndex)}
            </div>
          );
        })
      )}

      <EntityDetailsModal
        show={Boolean(details)}
        onHide={() => setDetails(null)}
        title={
          details
            ? localized(details.item, "name", isArabic) ||
              (isArabic ? "التفاصيل" : "Details")
            : ""
        }
        images={details?.item?.images || []}
        fields={detailFields}
      />
    </div>
  );
}

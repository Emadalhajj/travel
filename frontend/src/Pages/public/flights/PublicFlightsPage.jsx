import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector, useStore } from "react-redux";
import { useTranslation } from "react-i18next";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import DraftBookingSummaryCard from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";
import EntityFilter from "../../../Components/common/EntityFilter";
import PublicFiltersDrawer from "../../../Components/shared/filters/PublicFiltersDrawer";
import UniversalCardsContainer from "../../../Components/common/cards/UniversalCardsContainer";
import { Plane } from "lucide-react";
import {
  apiSearchPublicFlights,
  apiCreatePublicFlightDraft,
} from "../../../services/api/public/flightApi";
import { getRiyadhDate } from "../../../Utils/dateUtils";

const today = getRiyadhDate();
const initialCriteria = {
  origin: "",
  destination: "",
  departureDate: "",
  returnDate: "",
  adults: 1,
  children: 0,
  infants: 0,
  cabinClass: "ECONOMY",
};

const createFlightFilterConfig = (isArabic, departureDate) => ({
  search: { hidden: true },
  origin: {
    type: "text",
    label: isArabic ? "من (رمز المطار)" : "From (airport code)",
    placeholder: isArabic ? "من (رمز المطار)" : "From (airport code)",
    required: true,
  },
  destination: {
    type: "text",
    label: isArabic ? "إلى (رمز المطار)" : "To (airport code)",
    placeholder: isArabic ? "إلى (رمز المطار)" : "To (airport code)",
    required: true,
  },
  departureDate: {
    type: "date",
    label: isArabic ? "تاريخ المغادرة" : "Departure date",
    placeholder: isArabic ? "تاريخ المغادرة" : "Departure date",
    min: today,
    required: true,
  },
  returnDate: {
    type: "date",
    label: isArabic ? "تاريخ العودة (اختياري)" : "Return date (optional)",
    placeholder: isArabic
      ? "تاريخ العودة (اختياري)"
      : "Return date (optional)",
    min: departureDate || today,
  },
  adults: {
    type: "number",
    label: isArabic ? "البالغون" : "Adults",
    placeholder: isArabic ? "البالغون" : "Adults",
    min: 1,
    max: 9,
    required: true,
  },
  children: {
    type: "number",
    label: isArabic ? "الأطفال" : "Children",
    placeholder: isArabic ? "الأطفال" : "Children",
    min: 0,
    max: 9,
  },
  infants: {
    type: "number",
    label: isArabic ? "الرضع" : "Infants",
    placeholder: isArabic ? "الرضع" : "Infants",
    min: 0,
    max: 9,
  },
  cabinClass: {
    type: "select",
    label: isArabic ? "درجة السفر" : "Cabin class",
    placeholder: isArabic ? "درجة السفر" : "Cabin class",
    showAllOption: false,
    options: [
      { value: "ECONOMY", labelAr: "اقتصادية", labelEn: "Economy" },
      {
        value: "PREMIUM_ECONOMY",
        labelAr: "اقتصادية ممتازة",
        labelEn: "Premium economy",
      },
      { value: "BUSINESS", labelAr: "رجال الأعمال", labelEn: "Business" },
      { value: "FIRST", labelAr: "الأولى", labelEn: "First" },
    ],
  },
});

const normalizeFlightCriteria = (criteria) => ({
  ...criteria,
  origin: String(criteria.origin || "").toUpperCase(),
  destination: String(criteria.destination || "").toUpperCase(),
  adults: Number(criteria.adults),
  children: Number(criteria.children),
  infants: Number(criteria.infants),
});

const validateFlightCriteria = (criteria, isArabic) => {
  const passengerCounts = [
    Number(criteria.adults),
    Number(criteria.children),
    Number(criteria.infants),
  ];
  const hasInvalidPassengerCounts = passengerCounts.some(
    (count) => !Number.isFinite(count) || count < 0 || count > 9,
  );

  if (
    !criteria.origin.trim() ||
    !criteria.destination.trim() ||
    !criteria.departureDate ||
    passengerCounts[0] < 1 ||
    hasInvalidPassengerCounts
  ) {
    return isArabic
      ? "أكمل حقول البحث المطلوبة وتحقق من أعداد المسافرين."
      : "Complete the required search fields and check passenger counts.";
  }

  return "";
};

const mapFlightOfferToCard = (offer, isArabic) => ({
  id: offer.offerId,
  sourceOffer: offer,
  image: offer.airline?.logoUrl || null,
  title:
    offer.airline?.name ||
    offer.airline?.iataCode ||
    (isArabic ? "رحلة جوية" : "Flight"),
  subtitle: `${offer.origin?.code || "-"} → ${offer.destination?.code || "-"}`,
  badges: [
    {
      key: "trip-type",
      label:
        offer.slices?.length > 1
          ? isArabic
            ? "ذهاب وعودة"
            : "Round trip"
          : isArabic
            ? "ذهاب فقط"
            : "One way",
    },
    {
      key: "cabin",
      label: `${isArabic ? "الدرجة" : "Cabin"}: ${offer.cabinClass || "-"}`,
    },
  ],
  meta: (offer.slices || []).map((slice, index) => ({
    key: slice.id || `slice-${index}`,
    label: `${slice.origin?.code || "-"} → ${slice.destination?.code || "-"} · ${(slice.segmentIds?.length || 1) - 1} ${isArabic ? "توقف" : "stops"} · ${slice.duration || "-"}`,
  })),
  price: Number.isFinite(Number(offer.pricing?.total))
    ? Number(offer.pricing.total)
    : null,
  currency: offer.pricing?.currency || "SAR",
});

const getErrorMessage = (error, fallback) =>
  error?.response?.data?.message || error?.message || fallback;

const createFlightSelection = (offer, criteria) => {
  const origin = offer.origin?.code || criteria.origin;
  const destination = offer.destination?.code || criteria.destination;
  const passengers = {
    adults: Number(criteria.adults),
    children: Number(criteria.children),
    infants: Number(criteria.infants),
    total:
      Number(criteria.adults) +
      Number(criteria.children) +
      Number(criteria.infants),
  };
  return {
    type: "FLIGHT_OFFER",
    offerId: offer.offerId,
    expected: {
      route: { origin, destination },
      pricing: offer.pricing,
      passengers,
    },
    route: `${origin} → ${destination}`,
    nameAr: offer.airline?.name || "رحلة جوية",
    nameEn: offer.airline?.name || "Flight",
    total: Number(offer.pricing?.total),
    currency: offer.pricing?.currency || "SAR",
  };
};

export default function PublicFlightsPage() {
  const navigate = useNavigate();
  const store = useStore();
  const { i18n } = useTranslation();
  const isArabic = i18n.language?.startsWith("ar");
  const currentUser = useSelector((state) => state.auth?.currentUser);
  const authBootstrapStatus = useSelector(
    (state) => state.auth?.bootstrapStatus,
  );
  const userId = String(currentUser?._id || currentUser?.id || "");
  const [criteria, setCriteria] = useState(initialCriteria);
  const [offers, setOffers] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState("");
  const [expandedOfferId, setExpandedOfferId] = useState("");
  const [error, setError] = useState("");
  const [selection, setSelection] = useState(null);
  const selectionLock = useRef(false);
  const filterConfig = useMemo(
    () => createFlightFilterConfig(isArabic, criteria.departureDate),
    [criteria.departureDate, isArabic],
  );
  const cardItems = useMemo(
    () => offers.map((offer) => mapFlightOfferToCard(offer, isArabic)),
    [offers, isArabic],
  );

  const changeFilters = (nextFilters) => {
    setCriteria((previous) => {
      const next =
        typeof nextFilters === "function" ? nextFilters(previous) : nextFilters;
      return normalizeFlightCriteria(next);
    });
  };

  const search = async () => {
    setError("");
    setSelection(null);
    const validationMessage = validateFlightCriteria(criteria, isArabic);
    if (validationMessage) {
      setError(validationMessage);
      return;
    }

    setLoading(true);
    setHasSearched(true);
    try {
      const response = await apiSearchPublicFlights(criteria);
      setOffers(Array.isArray(response?.data) ? response.data : []);
    } catch (searchError) {
      setOffers([]);
      setError(
        getErrorMessage(
          searchError,
          isArabic ? "تعذر البحث عن الرحلات" : "Unable to search flights",
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const selectOffer = async (offer) => {
    if (selectionLock.current) return;
    selectionLock.current = true;
    setError("");
    setSelection(null);
    setSelectingId(offer.offerId);
    try {
      if (!userId) {
        navigate(`/authpage?returnTo=${encodeURIComponent("/services/flights")}`);
        return;
      }
      const item = createFlightSelection(offer, criteria);
      const response = await apiCreatePublicFlightDraft({ offerId: item.offerId, expected: item.expected });
      const owner = store.getState().auth?.currentUser;
      if (String(owner?._id || owner?.id || "") !== userId) return;
      const draftId = response?.data?._id;
      if (!draftId) throw new Error(isArabic ? "تعذر إنشاء مسودة الرحلة." : "Unable to create the flight draft.");
      setSelection({ owner: userId, draft: response.data, criteria: JSON.stringify(criteria) });
    } catch (selectError) {
      setError(
        getErrorMessage(
          selectError,
          isArabic
            ? "تعذر حجز الرحلة؛ أعد البحث وحاول مجددًا."
            : "Unable to book this flight. Search again and retry.",
        ),
      );
    } finally {
      selectionLock.current = false;
      setSelectingId("");
    }
  };

  return (
    <PublicPageLayout containerClassName="!w-full !max-w-none">
      <PageHeader
        eyebrowAr="خدمات الطيران"
        eyebrowEn="Flight services"
        titleAr="ابحث واحجز رحلتك"
        titleEn="Search and book your flight"
        subtitleAr="يتم التحقق من السعر والتوفر مرة أخرى قبل إنشاء المسودة وقبل الدفع."
        subtitleEn="Price and availability are revalidated before draft creation and payment."
      />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <div
        className="grid gap-6 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)_minmax(0,19rem)]"
        dir={isArabic ? "rtl" : "ltr"}
      >
        <PublicFiltersDrawer
          title={isArabic ? "البحث والفلاتر" : "Search and filters"}
        >
          <EntityFilter
            filters={criteria}
            setFilters={changeFilters}
            config={filterConfig}
            initialFilters={initialCriteria}
            showSearchButton
            searchButtonLoading={loading}
            searchButtonLabel={isArabic ? "بحث عن الرحلات" : "Search flights"}
            onSearch={search}
            layout="vertical"
            className="!mb-0 !rounded-none !bg-transparent !p-0 !shadow-none"
          />
        </PublicFiltersDrawer>
        <div className="min-w-0 space-y-5">
          <LoadingOverlay
            show={loading}
            text={isArabic ? "جارٍ البحث عن الرحلات..." : "Searching flights..."}
            overlay={false}
            size="sm"
          />
          {(cardItems.length > 0 || (!error && !loading)) && (
            <UniversalCardsContainer
              items={cardItems}
              lang={isArabic ? "ar" : "en"}
              emptyMessageAr={
                hasSearched
                  ? "لا توجد رحلات متاحة."
                  : "استخدم الفلاتر لعرض الرحلات المتاحة."
              }
              emptyMessageEn={
                hasSearched
                  ? "No flights were found."
                  : "Use the filters to see available flights."
              }
              emptyIcon={Plane}
              variant="catalog"
              gridClassName="grid grid-cols-1 gap-4 min-[1200px]:grid-cols-2"
              showStatus={false}
              getKey={(item) => item.id}
              getImage={(item) => item.image}
              getIcon={() => (
                <Plane size={40} strokeWidth={1.5} aria-hidden="true" />
              )}
              getTitle={(item) => item.title}
              getSubtitle={(item) => item.subtitle}
              getBadges={(item) => item.badges}
              getMeta={(item) => item.meta}
              getPrice={(item) => item.price}
              getCurrency={(item) => item.currency}
              getFooter={(item) => (
                <div className="space-y-3">
                  {expandedOfferId === item.id && (
                    <div className="space-y-2 rounded-app border border-line bg-surface p-3 text-sm text-content">
                      {(item.sourceOffer.segments || []).map((segment) => (
                        <div
                          key={segment.id}
                          className="border-b border-line pb-2 last:border-0 last:pb-0"
                        >
                          <strong>
                            {segment.origin?.code || "-"} →{" "}
                            {segment.destination?.code || "-"}
                          </strong>
                          <span>
                            {" "}
                            ·{" "}
                            {segment.departureAt
                              ? new Date(segment.departureAt).toLocaleString(
                                  isArabic ? "ar-SA" : "en-US",
                                )
                              : "-"}
                          </span>
                          <span> · {segment.flightNumber || "-"}</span>
                          {segment.baggage?.length > 0 && (
                            <span>
                              {" "}
                              · {isArabic ? "الأمتعة" : "Baggage"}:{" "}
                              {segment.baggage
                                .map((item) => `${item.quantity} ${item.type}`)
                                .join(", ")}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mb-0 text-xs text-amber-700">
                    {isArabic
                      ? "السعر والتوفر قابلان للتغير حتى الدفع"
                      : "Price and availability may change until payment"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <PublicButton
                      variant="secondary"
                      onClick={() =>
                        setExpandedOfferId((current) =>
                          current === item.id ? "" : item.id,
                        )
                      }
                    >
                      {expandedOfferId === item.id
                        ? isArabic
                          ? "إخفاء التفاصيل"
                          : "Hide details"
                        : isArabic
                          ? "التفاصيل"
                          : "Details"}
                    </PublicButton>
                    <PublicButton
                      onClick={() => selectOffer(item.sourceOffer)}
                      loading={selectingId === item.id}
                      disabled={
                        selectingId === item.id ||
                        authBootstrapStatus !== "resolved"
                      }
                    >
                      {isArabic
                        ? "حجز الرحلة"
                        : "Book flight"}
                    </PublicButton>
                  </div>
                </div>
              )}
            />
          )}
        </div>
        <aside className="min-w-0 lg:sticky lg:top-24" aria-label={isArabic ? "ملخص الحجز" : "Booking summary"}>
          {selection?.owner === userId && selection.draft?._id ? (
            <DraftBookingSummaryCard
              title={isArabic ? "ملخص الحجز" : "Booking summary"}
              isArabic={isArabic}
              draftBooking={selection.draft}
              pricing={selection.draft.pricing}
              rows={[
                { label: isArabic ? "الرحلة" : "Flight", value: `${selection.draft.trip?.fromCity || "—"} → ${selection.draft.trip?.toCity || "—"}` },
                { label: isArabic ? "المغادرة" : "Departure", value: selection.draft.trip?.departureAt ? new Date(selection.draft.trip.departureAt).toLocaleString(isArabic ? "ar-SA" : "en-US") : "—" },
                { label: isArabic ? "المسافرون" : "Travelers", value: selection.draft.trip?.external?.passengers?.total ?? "—" },
              ]}
              primaryAction={{
                label: isArabic ? "متابعة وحجز" : "Continue booking",
                disabled: Boolean(selectingId) || selection.criteria !== JSON.stringify(criteria) || Number(selection.draft.pricing?.version) !== 2,
                onClick: () => {
                  const owner = store.getState().auth?.currentUser;
                  const expiresAt = selection.draft.trip?.external?.expiresAt || selection.draft.expiresAt;
                  if (String(owner?._id || owner?.id || "") !== selection.owner || (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()))) {
                    setError(isArabic ? "انتهت صلاحية العرض أو تغير الحساب؛ أعد البحث." : "The offer expired or the account changed; search again.");
                    return;
                  }
                  navigate(`/booking/draft/${selection.draft._id}/details`);
                },
              }}
            >
              {selection.criteria !== JSON.stringify(criteria) && <p role="alert" className="mt-3 text-sm text-amber-800">{isArabic ? "تغيرت بيانات البحث؛ اختر عرضًا مجددًا." : "Search details changed; select an offer again."}</p>}
            </DraftBookingSummaryCard>
          ) : <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">{selectingId ? (isArabic ? "جاري التحقق من العرض..." : "Checking the offer...") : (isArabic ? "اختر رحلة لعرض تفاصيلها وسعرها المعتمد." : "Select a flight to see its details and confirmed price.")}</div>}
        </aside>
      </div>
    </PublicPageLayout>
  );
}

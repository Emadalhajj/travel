import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import EntityFilter from "../../../Components/common/EntityFilter";
import PublicFiltersDrawer from "../../../Components/shared/filters/PublicFiltersDrawer";
import UniversalCardsContainer from "../../../Components/common/cards/UniversalCardsContainer";
import { Plane } from "lucide-react";
import {
  apiSearchPublicFlights,
} from "../../../services/api/public/flightApi";
import {
  apiAcceptDraftPriceChange,
  apiCreateDraftBooking,
  apiGetDraftBookingById,
  apiUpdateDraftCart,
} from "../../../services/api/public/bookingApi";
import DraftBookingSummaryCard, {
  DraftPriceChangeNotice,
} from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";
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

const createFlightCartItem = (offer, criteria) => {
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

const getCartItemsFromDraft = (draft) => {
  if (
    draft?.data?.selectedPackage ||
    draft?.program?.programId ||
    draft?.transport ||
    draft?.vehicleRental
  ) {
    throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
  }
  const source =
    draft?.data?.selectedProducts ||
    draft?.data?.selectedProductsList ||
    [];
  if (!Array.isArray(source)) throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
  const items = [];
  for (const product of source) {
    if (!product || typeof product !== "object" || Array.isArray(product)) {
      throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
    }
    const type = String(product.category || product.type || "")
      .replace(/[^a-z]/gi, "")
      .toLowerCase();
    if (["extras", "extraservice", "extraservices"].includes(type)) {
      const productId = product.productId || product.refId || product._id;
      if (!productId) throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
      items.push({ type: "EXTRA_SERVICE", productId: String(productId) });
      continue;
    }
    if (
      [
        "trip",
        "trips",
        "flight",
        "flights",
        "ticket",
        "ziyarat",
        "ziyarats",
      ].includes(type)
    ) {
      if (!draft.trip?.departureId && !draft.trip?.external?.offerId) {
        throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
      }
      continue;
    }
    if (
      ["room", "rooms", "roomtype", "roomtypes", "hotel", "hotels"].includes(
        type,
      )
    ) {
      const productId = product.roomTypeId || product.refId || product.productId;
      if (
        !draft.hotel?.roomTypeId ||
        String(productId || "") !== String(draft.hotel.roomTypeId)
      ) {
        throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
      }
      continue;
    }
    throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
  }
  if (draft.hotel?.roomTypeId) {
    items.push({
      type: "ROOM_TYPE",
      productId: String(draft.hotel.roomTypeId),
    });
  }
  if (draft.trip?.departureId && draft.trip.source === "MANUAL") {
    items.push({
      type: "TRIP_DEPARTURE",
      productId: String(draft.trip.departureId),
      tripId: String(draft.trip.tripId || ""),
    });
  } else if (draft.trip?.departureId && !draft.trip.external) {
    throw new Error("DRAFT_UNSUPPORTED_COMBINATION");
  }
  return items;
};

export default function PublicFlightsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { i18n } = useTranslation();
  const isArabic = i18n.language?.startsWith("ar");
  const currentUser = useSelector((state) => state.auth?.currentUser);
  const authBootstrapStatus = useSelector(
    (state) => state.auth?.bootstrapStatus,
  );
  const userId = String(currentUser?._id || currentUser?.id || "");
  const cartStorageKey = userId ? `travel.extra-cart.${userId}` : "";
  const editingDraftId = searchParams.get("draftId") || "";
  const [criteria, setCriteria] = useState(initialCriteria);
  const [offers, setOffers] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState("");
  const [expandedOfferId, setExpandedOfferId] = useState("");
  const [error, setError] = useState("");
  const [cartDraft, setCartDraft] = useState(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [guestCartState, setGuestCartState] = useState(() => {
    try {
      const stored = JSON.parse(
        sessionStorage.getItem("travel.guest-cart") || "{}",
      );
      return {
        owner: "",
        items: Array.isArray(stored.items) ? stored.items : [],
        criteria: stored.criteria || {},
      };
    } catch {
      return { owner: "", items: [], criteria: {} };
    }
  });
  useEffect(() => { window.dispatchEvent(new Event("travel:cart-changed")); }, [guestCartState, cartDraft]);
  const guestCart =
    guestCartState.owner === userId
      ? guestCartState
      : { items: [], criteria: {} };
  const filterConfig = useMemo(
    () => createFlightFilterConfig(isArabic, criteria.departureDate),
    [criteria.departureDate, isArabic],
  );
  const passengerTotal = useMemo(
    () =>
      Number(criteria.adults) +
      Number(criteria.children) +
      Number(criteria.infants),
    [criteria.adults, criteria.children, criteria.infants],
  );
  const cardItems = useMemo(
    () => offers.map((offer) => mapFlightOfferToCard(offer, isArabic)),
    [offers, isArabic],
  );

  useEffect(() => {
    try {
      const stored = JSON.parse(
        sessionStorage.getItem(
          userId ? `travel.guest-cart.${userId}` : "travel.guest-cart",
        ) || "{}",
      );
      setGuestCartState({
        owner: userId,
        items: Array.isArray(stored.items) ? stored.items : [],
        criteria: stored.criteria || {},
      });
    } catch {
      setGuestCartState({ owner: userId, items: [], criteria: {} });
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setCartDraft(null);
      setCartLoading(false);
      return undefined;
    }
    const draftId =
      editingDraftId ||
      sessionStorage.getItem(cartStorageKey) ||
      sessionStorage.getItem(`${cartStorageKey}.pending`) ||
      "";
    if (!draftId) {
      setCartDraft(null);
      setCartLoading(false);
      return undefined;
    }
    let cancelled = false;
    setCartLoading(true);
    apiGetDraftBookingById(draftId)
      .then((response) => {
        if (cancelled) return;
        const draft = response?.data;
        if (!draft?._id || !Number.isSafeInteger(draft.__v)) {
          throw new Error("DRAFT_BOOKING_UNAVAILABLE");
        }
        setCartDraft(draft);
        sessionStorage.setItem(cartStorageKey, draft._id);
        sessionStorage.removeItem(`${cartStorageKey}.pending`);
      })
      .catch((cartError) => {
        if (!cancelled) {
          setCartDraft(null);
          setError(
            getErrorMessage(
              cartError,
              isArabic
                ? "تعذر استعادة السلة الموحدة."
                : "Unable to restore the unified cart.",
            ),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cartStorageKey, editingDraftId, isArabic, userId]);

  const changeFilters = (nextFilters) => {
    setCriteria((previous) => {
      const next =
        typeof nextFilters === "function" ? nextFilters(previous) : nextFilters;
      return normalizeFlightCriteria(next);
    });
  };

  const search = async () => {
    setError("");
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

  const addOfferToCart = async (offer) => {
    if (authBootstrapStatus !== "resolved") {
      throw new Error(
        isArabic
          ? "انتظر حتى يكتمل التحقق من تسجيل الدخول."
          : "Wait for sign-in status to finish loading.",
      );
    }
    const flightItem = createFlightCartItem(offer, criteria);
    if (!userId) {
      const currentFlights = guestCart.items.filter(
        (item) => item.type === "FLIGHT_OFFER",
      );
      if (
        guestCart.items.some((item) => item.type === "VISA") ||
        guestCart.items.some((item) => item.type === "TRIP_DEPARTURE") ||
        currentFlights.some(
          (item) => String(item.offerId) !== String(flightItem.offerId),
        )
      ) {
        throw new Error(
          isArabic
            ? "لا يمكن جمع الرحلة الجوية مع تأشيرة أو رحلة يدوية أو عرض طيران آخر."
            : "A flight offer cannot be combined with a visa, a manual trip or another flight offer.",
        );
      }
      if (
        guestCart.items.length &&
        Number(guestCart.criteria?.travelersCount || 1) !== passengerTotal
      ) {
        throw new Error(
          isArabic
            ? "عدد المسافرين مختلف عن السلة؛ راجعه قبل إضافة الرحلة."
            : "The passenger count differs from the cart; review it before adding the flight.",
        );
      }
      const items = currentFlights.length
        ? guestCart.items
        : [...guestCart.items, flightItem];
      const next = {
        owner: "",
        items,
        criteria: {
          ...guestCart.criteria,
          travelersCount: passengerTotal,
          startDate: guestCart.criteria?.startDate || "",
          endDate: guestCart.criteria?.endDate || "",
        },
      };
      sessionStorage.setItem("travel.guest-cart", JSON.stringify(next));
      setGuestCartState(next);
      return;
    }

    if (guestCart.items.some((item) => ["VISA", "TRIP_DEPARTURE"].includes(item.type))) {
      throw new Error(isArabic ? "تعارض اختيارات سلة الزائر عرض الطيران؛ راجع السلة أولًا." : "Pending visa or manual trip selections conflict with this flight; review the cart first.");
    }
    if (cartLoading) {
      throw new Error(
        isArabic
          ? "انتظر استعادة السلة قبل إضافة الرحلة."
          : "Wait for the cart to restore before adding the flight.",
      );
    }
    let current = cartDraft;
    const storedId =
      editingDraftId ||
      sessionStorage.getItem(cartStorageKey) ||
      sessionStorage.getItem(`${cartStorageKey}.pending`);
    if (!current && storedId) {
      throw new Error(
        isArabic
          ? "تعذر تحميل السلة المحفوظة؛ أعد تحميل الصفحة."
          : "Unable to load the saved cart; reload the page.",
      );
    }
    const replacingFlight = Boolean(current?.trip?.external?.offerId && String(current.trip.external.offerId) !== String(flightItem.offerId));
    if (!current) {
      const created = await apiCreateDraftBooking({});
      current = created?.data;
      if (!current?._id || !Number.isSafeInteger(current.__v)) {
        throw new Error(
          isArabic
            ? "تعذر إنشاء مسودة السلة الموحدة."
            : "Unable to create the unified cart draft.",
        );
      }
      sessionStorage.setItem(`${cartStorageKey}.pending`, current._id);
    }
    const items = [
      ...getCartItemsFromDraft(current),
      {
        type: flightItem.type,
        offerId: flightItem.offerId,
        expected: flightItem.expected,
      },
    ];
    const criteriaForCart = current.data?.searchCriteria || {};
    const response = await apiUpdateDraftCart(current._id, {
      expectedVersion: current.__v,
      ...(replacingFlight ? { removeComponents: ["FLIGHT_OFFER"] } : {}),
      items,
      travelersCount: passengerTotal,
      startDate: criteriaForCart.startDate || null,
      endDate: criteriaForCart.endDate || null,
    });
    const updated = response?.data;
    if (!updated?._id || !Number.isSafeInteger(updated.__v)) {
      throw new Error(
        isArabic
          ? "لم يتم حفظ الرحلة في السلة؛ أعد المحاولة."
          : "The flight was not saved to the cart; please retry.",
      );
    }
    setCartDraft(updated);
    sessionStorage.setItem(cartStorageKey, updated._id);
    sessionStorage.removeItem(`${cartStorageKey}.pending`);
  };

  const selectOffer = async (offer) => {
    setError("");
    setSelectingId(offer.offerId);
    try {
      await addOfferToCart(offer);
    } catch (selectError) {
      setError(
        getErrorMessage(
          selectError,
          isArabic
            ? "تعذر إضافة العرض إلى السلة؛ أعد البحث وحاول مجددًا."
            : "Unable to add this offer to the cart. Search again and retry.",
        ),
      );
    } finally {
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
        className="grid gap-6 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]"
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
                        (userId && cartLoading) ||
                        authBootstrapStatus !== "resolved"
                      }
                    >
                      {isArabic
                        ? "إضافة الرحلة إلى السلة"
                        : "Add flight to unified cart"}
                    </PublicButton>
                  </div>
                </div>
              )}
            />
          )}
          {cartLoading && (
            <LoadingOverlay
              show
              text={isArabic ? "جارٍ استعادة السلة..." : "Restoring cart..."}
              overlay={false}
              size="sm"
            />
          )}
          {cartDraft && (
            <DraftBookingSummaryCard
              title={isArabic ? "السلة الموحدة" : "Unified cart"}
              isArabic={isArabic}
              draftBooking={cartDraft}
              pricing={cartDraft.pricing}
              primaryAction={{
                label: isArabic ? "متابعة إلى المراجعة" : "Continue to review",
                onClick: () =>
                  navigate(`/booking/draft/${cartDraft._id}/details`),
                disabled: cartLoading || !cartDraft._id,
              }}
            >
              <DraftPriceChangeNotice
                consent={cartDraft.priceChangeConsent}
                pricing={cartDraft.pricing}
                isArabic={isArabic}
                busy={selectingId === "cart-price"}
                onAccept={async () => {
                  if (!cartDraft.priceChangeConsent?.pricingFingerprint) return;
                  setSelectingId("cart-price");
                  setError("");
                  try {
                    await apiAcceptDraftPriceChange({
                      draftId: cartDraft._id,
                      pricingFingerprint:
                        cartDraft.priceChangeConsent.pricingFingerprint,
                    });
                    const latest = await apiGetDraftBookingById(cartDraft._id);
                    setCartDraft(latest.data);
                  } catch (acceptError) {
                    setError(
                      getErrorMessage(
                        acceptError,
                        isArabic
                          ? "تعذر قبول السعر؛ حدّث السلة وحاول مجددًا."
                          : "Unable to accept the price. Refresh the cart and retry.",
                      ),
                    );
                  } finally {
                    setSelectingId("");
                  }
                }}
              />
            </DraftBookingSummaryCard>
          )}
        </div>
      </div>
    </PublicPageLayout>
  );
}

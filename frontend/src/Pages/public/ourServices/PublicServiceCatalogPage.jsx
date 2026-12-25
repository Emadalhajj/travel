import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { SERVICE_CONFIG } from "./serviceCatalogConfig";

import {
  updatePublicDraftBooking,
  selectPublicDraftBooking,
  selectPublicBookingSubmitError,
} from "../../../redux/public/bookingSlice";

import useAvailableProducts from "../../../hooks/products/useAvailableProducts";
import useDraftCartActions from "../../../hooks/public-booking/useDraftCartActions";
import useCustomPackageBuilder from "../../../hooks/public-booking/useCustomPackageBuilder";

import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import DraftBookingSummaryCard from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";
import ProductCategoryPanel from "../../../Components/shared/products/ProductCategoryPanel";
import AccommodationResults from "../../../Components/shared/accommodation/AccommodationResults";

import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import EntityFilter from "../../../Components/common/EntityFilter";

import {
  getProductSelectionId,
  getProductPrice,
} from "../../../Utils/products/productSelection";
import {
  getRiyadhDate,
  isValidCalendarDate,
  nextCalendarDate,
} from "../../../Utils/dateUtils";
// Service-specific fields; the shared EntityFilter keeps its global default layout.
const HOTEL_OPTION_LABELS = {
  hotelType: {
    hotel: "فندق",
    resort: "منتجع",
    apartment: "شقة فندقية",
    hostel: "نزل",
    villa: "فيلا",
    ryokan: "ريوكان",
    motel: "موتيل",
  },
  bedType: {
    single: "مفرد",
    twin: "سريران منفصلان",
    double: "مزدوج",
    queen: "كوين",
    king: "كينغ",
    triple: "ثلاثي",
    quad: "رباعي",
    family: "عائلي",
    suite: "جناح",
  },
  mealPlan: {
    room_only: "غرفة فقط",
    breakfast: "إفطار",
    half_board: "نصف إقامة",
    full_board: "إقامة كاملة",
    all_inclusive: "شامل جميع الوجبات",
  },
};

// Default values for the existing shared filter reset.
const INITIAL_FILTER_VALUES = {
  adults: 1,
  children: 0,
  roomsCount: 1,
  travelersCount: 1,
  stars: [],
  hotelType: [],
  bedType: [],
  mealPlan: [],
  facilities: [],
  distanceFromHaram: [],
  area: [],
  page: 1,
  limit: 10,
};

const TEXT_FILTER_KEYS = ["search", "city", "country"];

function pickFieldValues(fields, values) {
  return Object.fromEntries(
    fields.map(({ name }) => [name, values?.[name] ?? ""]),
  );
}

export default function PublicServiceCatalogPage({ serviceType }) {
  const dispatch = useDispatch();
  const { createCart, assertCartAccepted } = useDraftCartActions();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";
  const lang = isArabic ? "ar" : "en";
  const service = SERVICE_CONFIG[serviceType];
  const isAccommodation = service?.serviceType === "ACCOMMODATION";
  const isTrip = service?.serviceType === "TRIP";
  const isVisa = service?.serviceType === "VISA";
  const mapOnly =
    isAccommodation && searchParams.get("accommodationMap") === "1";

  const submitError = useSelector(selectPublicBookingSubmitError);
  const draftBooking = useSelector(selectPublicDraftBooking);
  const currentUser = useSelector((state) => state.auth?.currentUser);
  const authBootstrapStatus = useSelector(
    (state) => state.auth?.bootstrapStatus,
  );
  const userId = currentUser?._id || currentUser?.id || "";
  const [cartBusy, setCartBusy] = useState(false);
  const [validationError, setValidationError] = useState("");
  const [selection, setSelection] = useState(null);
  const cartLock = useRef(false);
  const { formData, handleFormChange } = useCustomPackageBuilder();

  const cartMessage = useCallback(
    (error) => {
      const code = error?.response?.data?.code || error?.code;
      if (code === "DRAFT_CONCURRENT_UPDATE")
        return isArabic
          ? "تغيرت المسودة في صفحة أخرى. راجعها وأعد المحاولة."
          : "The draft changed elsewhere. Review it and retry.";
      if (code === "PRICE_CHANGED")
        return isArabic
          ? "تغير السعر. راجع السعر الجديد ووافق عليه قبل المتابعة."
          : "The price changed. Review and accept the new price before continuing.";
      if (code === "DRAFT_PAYMENT_IN_PROGRESS")
        return isArabic
          ? "يوجد طلب دفع قيد المعالجة؛ لا يمكن تعديل السلة حاليًا."
          : "A payment is in progress; the cart cannot be changed now.";
      if (code === "DRAFT_UNSUPPORTED_COMBINATION")
        return isArabic
          ? "لا تدعم السلة هذه الخدمات أو كوبونًا مطبقًا حاليًا."
          : "This cart does not currently support these services or an applied coupon.";
      if (code === "EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED")
        return isArabic
          ? "اختر تاريخ بداية ونهاية صالحين للخدمة المحدودة."
          : "Select valid start and end dates for the limited service.";
      return (
        error?.response?.data?.message ||
        error?.message ||
        (isArabic
          ? "تعذر تحديث السلة. حاول مجددًا."
          : "Unable to update the cart. Please try again.")
      );
    },
    [isArabic],
  );

  const {
    availableProducts,
    accommodationFilterOptions,
    loadingProducts,
    productsError,
    productsPagination,
    fetchProductsByDate,
  } = useAvailableProducts();

  // Search text is debounced; dates, guest counts and select filters stay immediate.
  const [debouncedTextFilters, setDebouncedTextFilters] = useState(() =>
    Object.fromEntries(TEXT_FILTER_KEYS.map((key) => [key, ""])),
  );

  const { search: searchText, city: cityText, country: countryText } = formData;
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTextFilters({
        search: searchText ?? "",
        city: cityText ?? "",
        country: countryText ?? "",
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [searchText, cityText, countryText]);

  // Keep every configured field (including sort) in the shared EntityFilter.
  const searchFields = useMemo(() => {
    const fields = service?.fields || [];
    if (!isVisa) return fields;
    return [
      ...fields,
      {
        name: "startDate",
        labelAr: "تاريخ البداية",
        labelEn: "Start date",
        type: "date",
        col: 6,
      },
      {
        name: "endDate",
        labelAr: "تاريخ النهاية",
        labelEn: "End date",
        type: "date",
        col: 6,
      },
    ];
  }, [service, isVisa]);
  const today = getRiyadhDate();
  const filterConfig = useMemo(() => {
    const result = {};
    for (const field of searchFields) {
      const label = (isArabic ? field.labelAr : field.labelEn) || field.name;
      const options = field.dynamicOptions
        ? accommodationFilterOptions[field.name] || []
        : field.options || [];
      result[field.name] = {
        type: field.type,
        label,
        placeholder: label,
        min: field.min,
        max: field.max,
        required: field.required,
        options: options.map((option) => {
          const fallbackLabel = isArabic
            ? HOTEL_OPTION_LABELS[field.name]?.[option.value] ||
              String(option.value)
            : String(option.value).replaceAll("_", " ");
          return {
            ...option,
            label:
              (isArabic ? option.labelAr : option.labelEn) ||
              option.label ||
              fallbackLabel,
          };
        }),
      };
    }
    if (isAccommodation) {
      if (result.startDate) result.startDate.min = today;
      if (result.endDate)
        result.endDate.min = nextCalendarDate(
          formData.startDate >= today ? formData.startDate : today,
        );
    }
    if (!result.search) result.search = { hidden: true };
    return result;
  }, [
    searchFields,
    isArabic,
    isAccommodation,
    today,
    formData.startDate,
    accommodationFilterOptions,
  ]);

  // The filter only updates its own fields; pagination and booking state are preserved.
  const filterValues = pickFieldValues(searchFields, formData);
  const initialFilterValues = pickFieldValues(
    searchFields,
    INITIAL_FILTER_VALUES,
  );

  const hasCompleteDates = Boolean(formData.startDate && formData.endDate);
  const validArrival =
    !isAccommodation ||
    !formData.startDate ||
    (isValidCalendarDate(formData.startDate) && formData.startDate >= today);
  const hasValidDates =
    validArrival &&
    (!hasCompleteDates ||
      ((!isAccommodation ||
        (isValidCalendarDate(formData.startDate) &&
          isValidCalendarDate(formData.endDate))) &&
        new Date(formData.endDate).getTime() >
          new Date(formData.startDate).getTime()));
  const stayNights =
    hasCompleteDates && hasValidDates
      ? Math.round(
          (new Date(formData.endDate) - new Date(formData.startDate)) /
            86400000,
        )
      : 0;
  const travelersCount = isAccommodation
    ? Math.max(1, Number(formData.adults || 1) + Number(formData.children || 0))
    : Math.max(1, Number(formData.travelersCount || 1));

  useEffect(() => {
    if (mapOnly || !service || !hasValidDates) return;

    fetchProductsByDate({
      startDate: hasCompleteDates ? formData.startDate : undefined,
      endDate: hasCompleteDates ? formData.endDate : undefined,
      adults: formData.adults,
      children: formData.children,
      roomsCount: formData.roomsCount,
      search: debouncedTextFilters.search,
      city: debouncedTextFilters.city,
      country: debouncedTextFilters.country,
      minPrice: formData.minPrice,
      maxPrice: formData.maxPrice,
      stars: formData.stars,
      hotelType: formData.hotelType,
      bedType: formData.bedType,
      mealPlan: formData.mealPlan,
      facilities: formData.facilities,
      distanceFromHaram: formData.distanceFromHaram,
      area: formData.area,
      sort: formData.sort,
      page: formData.page,
      limit: formData.limit,
      pilgrimsCount: travelersCount,
      category: service.categoryKey,
      mode: hasCompleteDates ? "availability" : "browse",
      publicOnly: true,
    });
  }, [
    service,
    mapOnly,
    hasCompleteDates,
    hasValidDates,
    formData.startDate,
    formData.endDate,
    formData.adults,
    formData.children,
    formData.roomsCount,
    formData.travelersCount,
    formData.minPrice,
    formData.maxPrice,
    formData.stars,
    formData.hotelType,
    formData.bedType,
    formData.mealPlan,
    formData.facilities,
    formData.distanceFromHaram,
    formData.area,
    formData.sort,
    formData.page,
    formData.limit,
    debouncedTextFilters,
    travelersCount,
    fetchProductsByDate,
  ]);

  const products = useMemo(() => {
    const pageItems = availableProducts?.[service?.categoryKey] || [];
    // Transport resources have no sellable pricing contract yet. Do not offer
    // them as bookable until the backend supports authoritative pricing.
    if (service?.serviceType === "TRANSPORT") return [];
    // Hotel filters/pagination are server-side. Never filter a paginated hotel
    // page again on the client: that would make counts and pages inconsistent.
    if (isAccommodation) return pageItems;

    // Preserve client-side route filters for service APIs that do not support them.
    const search = String(formData.search || "")
      .trim()
      .toLowerCase();
    const pickup = String(formData.pickupLocation || "")
      .trim()
      .toLowerCase();
    const dropoff = String(formData.dropoffLocation || "")
      .trim()
      .toLowerCase();
    const min =
      formData.minPrice === "" || formData.minPrice == null
        ? null
        : Number(formData.minPrice);
    const max =
      formData.maxPrice === "" || formData.maxPrice == null
        ? null
        : Number(formData.maxPrice);

    const filtered = pageItems.filter((product) => {
      const searchable = [
        product.nameAr,
        product.nameEn,
        product.hotel?.nameAr,
        product.hotel?.nameEn,
        product.fromCity,
        product.toCity,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const origins = [
        product.fromCity,
        product.origin,
        product.pickupLocation,
        product.route?.origin,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const destinations = [
        product.toCity,
        product.destination,
        product.dropoffLocation,
        product.route?.destination,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      const price = getProductPrice(product, null);
      return (
        (!search || searchable.includes(search)) &&
        (!pickup || origins.includes(pickup)) &&
        (!dropoff || destinations.includes(dropoff)) &&
        (min === null || (price !== null && price >= min)) &&
        (max === null || (price !== null && price <= max))
      );
    });

    if (formData.sort === "priceAsc") {
      return [...filtered].sort(
        (a, b) =>
          (getProductPrice(a, null) ?? Infinity) -
          (getProductPrice(b, null) ?? Infinity),
      );
    }
    if (formData.sort === "priceDesc") {
      return [...filtered].sort(
        (a, b) =>
          (getProductPrice(b, null) ?? -Infinity) -
          (getProductPrice(a, null) ?? -Infinity),
      );
    }
    return filtered;
  }, [
    availableProducts,
    service?.categoryKey,
    service?.serviceType,
    isAccommodation,
    formData.search,
    formData.pickupLocation,
    formData.dropoffLocation,
    formData.minPrice,
    formData.maxPrice,
    formData.sort,
  ]);

  if (!service) {
    return (
      <PublicPageLayout>
        <ErrorOverlay
          show
          message={isArabic ? "نوع الخدمة غير معروف." : "Unknown service type."}
        />
      </PublicPageLayout>
    );
  }

  function updateField(name, value, resetPage = false) {
    setValidationError("");
    if (resetPage && formData.page !== 1) handleFormChange("page", 1);
    handleFormChange(name, value);
  }

  function updateFilterGroup(nextFilters, fields) {
    const current = pickFieldValues(fields, formData);
    const next =
      typeof nextFilters === "function" ? nextFilters(current) : nextFilters;
    if (!next || typeof next !== "object") return;

    const changed = fields.filter(
      ({ name }) =>
        Object.prototype.hasOwnProperty.call(next, name) &&
        next[name] !== current[name],
    );
    if (!changed.length) return;
    setValidationError("");
    if (formData.page !== 1) handleFormChange("page", 1);
    changed.forEach(({ name }) => handleFormChange(name, next[name]));
  }

  async function handleAddItem(item) {
    if (cartLock.current) return;
    if (authBootstrapStatus !== "resolved") {
      setValidationError(
        isArabic
          ? "انتظر اكتمال التحقق من تسجيل الدخول."
          : "Wait for sign-in status to finish loading.",
      );
      return;
    }
    if (!userId) {
      navigate(
        `/authpage?returnTo=${encodeURIComponent(`/services/${serviceType}`)}`,
      );
      return;
    }
    if ((service.requiresDates && !hasCompleteDates) || !hasValidDates) {
      setValidationError(
        isArabic
          ? "حدد تواريخ صالحة قبل الحجز."
          : "Select valid dates before booking.",
      );
      return;
    }
    if (service.serviceType === "TRANSPORT") {
      setValidationError(
        isArabic
          ? "موارد النقل غير متاحة للحجز المباشر؛ يلزم اختيار خدمة تأجير مسعّرة."
          : "Transport resources cannot be booked directly; a priced vehicle rental is required.",
      );
      return;
    }

    const raw = item.raw || item;
    const isDeparture = isTrip || service.serviceType === "ZIYARAT";
    const productId = String(
      isDeparture
        ? raw.departureId || item.departureId || raw._id || item._id || ""
        : isAccommodation
          ? item.roomTypeId ||
            raw.roomTypeId ||
            getProductSelectionId(item) ||
            ""
          : getProductSelectionId(item) || "",
    );
    const tripId = raw.tripId || item.tripId;
    if (
      !productId ||
      (isDeparture &&
        (!tripId ||
          String(raw.source || item.source || "").toUpperCase() === "API"))
    ) {
      setValidationError(
        isArabic
          ? "بيانات الخدمة غير مكتملة أو غير مدعومة."
          : "The service details are incomplete or unsupported.",
      );
      return;
    }

    const selection = { category: service.categoryKey, productId };
    if (isDeparture) selection.departureId = productId;
    const criteria = { ...formData, travelersCount: Number(travelersCount) };
    const payload = {
      bookingContext: "SERVICE",
      serviceType: service.serviceType,
      currentStep: "customer_info",
      data: {
        packageType: "SERVICE",
        serviceType: service.serviceType,
        selectedProducts: [selection],
        selectedProductsByCategory: { [service.categoryKey]: [selection] },
        searchCriteria: criteria,
        ...(isAccommodation ? { accommodationPricingPending: true } : {}),
      },
    };
    if (isAccommodation) {
      payload.hotel = {
        roomTypeId: productId,
        checkIn: formData.startDate,
        checkOut: formData.endDate,
        roomsCount: Math.max(1, Number(formData.roomsCount || 1)),
        adults: Math.max(1, Number(formData.adults || 1)),
        children: Math.max(0, Number(formData.children || 0)),
      };
      selection.quantity = payload.hotel.roomsCount;
    }
    if (isDeparture) {
      payload.trip = {
        tripId,
        departureId: productId,
        source: raw.source || item.source || "MANUAL",
        departureAt: raw.departureAt || item.departureAt || null,
        arrivalAt: raw.arrivalAt || item.arrivalAt || null,
      };
    }
    cartLock.current = true;
    setCartBusy(true);
    setSelection(null);
    setValidationError("");
    try {
      const created = await createCart({}, userId);
      const draft = assertCartAccepted(created, userId).data;
      const response = await dispatch(
        updatePublicDraftBooking({
          draftId: draft._id,
          structuredErrors: true,
          data: { ...payload, expectedVersion: draft.__v },
        }),
      ).unwrap();
      assertCartAccepted(response, userId, draft._id);
      setSelection({ draftId: String(draft._id), owner: String(userId), item, criteria: JSON.stringify({ startDate: formData.startDate || "", endDate: formData.endDate || "", travelersCount, roomsCount: formData.roomsCount, adults: formData.adults, children: formData.children }) });
    } catch (error) {
      setValidationError(cartMessage(error));
    } finally {
      cartLock.current = false;
      setCartBusy(false);
    }
  }

  if (mapOnly) {
    return (
      <PublicPageLayout containerClassName="!w-full !max-w-none">
        <AccommodationResults mapOnly isArabic={isArabic} />
      </PublicPageLayout>
    );
  }

  const category = {
    key: service.categoryKey,
    labelAr: service.categoryLabelAr,
    labelEn: service.categoryLabelEn,
  };
  const visibleProducts = isTrip
    ? products.filter(
        (product) =>
          String(product.source || product.raw?.source || "").toUpperCase() !==
          "API",
      )
    : products;
  const selectionCriteria = JSON.stringify({ startDate: formData.startDate || "", endDate: formData.endDate || "", travelersCount, roomsCount: formData.roomsCount, adults: formData.adults, children: formData.children });
  const selectedDraft = selection && selection.owner === String(userId) && selection.draftId === String(draftBooking?._id || "") ? draftBooking : null;
  const selectionChanged = Boolean(selection && selection.criteria !== selectionCriteria);
  const selectedCriteria = selection ? JSON.parse(selection.criteria) : {};

  return (
    <PublicPageLayout containerClassName="!w-full !max-w-none">
      <PageHeader
        eyebrowAr="الخدمات"
        eyebrowEn="Services"
        titleAr={service.titleAr}
        titleEn={service.titleEn}
        subtitleAr={service.subtitleAr}
        subtitleEn={service.subtitleEn}
        actions={
          <PublicButton
            variant="secondary"
            onClick={() => navigate("/services")}
          >
            {isArabic ? "العودة للخدمات" : "Back to Services"}
          </PublicButton>
        }
      />

      <div className="w-full min-w-0 pb-12" dir={isArabic ? "rtl" : "ltr"}>
        <ErrorOverlay
          show={Boolean(submitError)}
          message={
            typeof submitError === "string" ? submitError : submitError?.message
          }
        />
        <ErrorOverlay show={Boolean(productsError)} message={productsError} />
        <ErrorOverlay
          show={Boolean(validationError)}
          message={validationError}
        />
        {/* RTL: filters on the right, results in the middle, selections on the left.
            EntityFilter remains unchanged in all other pages. */}
        <div className="grid min-w-0 grid-cols-1 items-start gap-2 xl:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)_minmax(0,19rem)] 2xl:gap-6">
          <aside
            className="w-full min-w-0 xl:sticky xl:top-24"
            aria-label={
              isArabic ? "بحث وتصفية الخدمات" : "Service search and filters"
            }
          >
            <EntityFilter
              filters={filterValues}
              setFilters={(next) => updateFilterGroup(next, searchFields)}
              config={filterConfig}
              initialFilters={initialFilterValues}
              layout="vertical"
              className="!mb-0 w-full min-w-0"
            />
          </aside>

          <section
            className="min-w-0 space-y-5"
            aria-label={isArabic ? "نتائج الخدمات" : "Service results"}
          >
            {isAccommodation && stayNights > 0 && (
              <p className="text-sm font-medium text-emerald-700" role="status">
                {stayNights}{" "}
                {isArabic
                  ? stayNights === 1
                    ? "ليلة"
                    : "ليالٍ"
                  : stayNights === 1
                    ? "night"
                    : "nights"}
              </p>
            )}
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-slate-900">
                    {isAccommodation
                      ? isArabic
                        ? "الفنادق والغرف المتاحة"
                        : "Hotels and rooms"
                      : isArabic
                        ? "الخدمات المتاحة"
                        : "Available services"}
                  </h2>
                  <p className="text-sm text-slate-500" aria-live="polite">
                    {loadingProducts
                      ? isArabic
                        ? "جاري تحديث النتائج..."
                        : "Updating results..."
                      : `${products.length} ${isArabic ? "نتيجة معروضة في الصفحة" : "results shown on this page"}`}
                  </p>
                </div>
              </div>
              {service.requiresDates && !hasCompleteDates && (
                <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                  {isArabic
                    ? "يمكنك تصفح النتائج الآن. أدخل تاريخ البداية والنهاية للتحقق من التوفر قبل اختيار الخدمة."
                    : "Browse results now. Select both dates to check availability before choosing."}
                </p>
              )}
              {isTrip && (
                <p role="status" className="mt-3 text-sm text-slate-600">
                  {isArabic
                    ? "تتوفر الرحلات اليدوية للحجز المباشر."
                    : "Manual trips are available for direct booking."}
                </p>
              )}
              {!hasValidDates && (
                <p
                  className="mt-3 text-sm font-medium text-red-700"
                  role="alert"
                >
                  {isAccommodation
                    ? isArabic
                      ? "يجب أن يكون الوصول اليوم أو لاحقًا، والمغادرة بعد الوصول."
                      : "Check-in must be today or later, and check-out after check-in."
                    : isArabic
                      ? "تاريخ النهاية يجب أن يكون بعد البداية."
                      : "End date must be after start date."}
                </p>
              )}
            </div>

            <LoadingOverlay
              show={loadingProducts && products.length === 0}
              overlay={false}
            />

            {!productsError && (
              <>
                {isAccommodation ? (
                  <AccommodationResults
                    rooms={products}
                    selectedItems={[]}
                    onSelect={handleAddItem}
                    selectLabel={isArabic ? "اختيار" : "Select"}
                    isArabic={isArabic}
                    optionLabels={isArabic ? HOTEL_OPTION_LABELS : undefined}
                    canSelect={hasCompleteDates && hasValidDates && !cartBusy}
                  />
                ) : (
                  <ProductCategoryPanel
                    category={category}
                    products={visibleProducts}
                    selectedItems={[]}
                    onAddItem={handleAddItem}
                    addLabel={isArabic ? "اختيار" : "Select"}
                    lang={lang}
                    mode="public"
                    travelersCount={travelersCount}
                    layout="catalog"
                  />
                )}

                {isAccommodation && (
                  <div className="pt-1">
                    <PaginationComponent
                      {...productsPagination}
                      onPageChange={(page) => updateField("page", page)}
                      onLimitChange={(limit) => {
                        updateField("limit", limit);
                        if (formData.page !== 1) handleFormChange("page", 1);
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </section>
          <aside className="min-w-0 xl:sticky xl:top-24" aria-label={isArabic ? "ملخص الحجز" : "Booking summary"}>
            {selectedDraft ? (
              <DraftBookingSummaryCard
                title={isArabic ? "ملخص الحجز" : "Booking summary"}
                isArabic={isArabic}
                draftBooking={selectedDraft}
                pricing={selectedDraft.pricing}
                rows={[
                  { label: isArabic ? "الخدمة" : "Service", value: (isArabic ? selection.item.nameAr : selection.item.nameEn) || selection.item.nameEn || selection.item.nameAr || service[isArabic ? "titleAr" : "titleEn"] },
                  ...(isAccommodation && selection.item.hotel ? [{ label: isArabic ? "الفندق" : "Hotel", value: (isArabic ? selection.item.hotel.nameAr : selection.item.hotel.nameEn) || selection.item.hotel.nameEn || selection.item.hotel.nameAr || "—" }] : []),
                  ...(isAccommodation ? [{ label: isArabic ? "عدد الغرف" : "Rooms", value: selectedCriteria.roomsCount || 1 }] : []),
                  ...(selectedDraft.trip?.fromCity || selectedDraft.trip?.toCity ? [{ label: isArabic ? "المسار" : "Route", value: `${selectedDraft.trip?.fromCity || "—"} → ${selectedDraft.trip?.toCity || "—"}` }] : []),
                  { label: isArabic ? "عدد المسافرين" : "Travelers", value: selectedCriteria.travelersCount },
                  ...(selectedCriteria.startDate ? [{ label: isArabic ? "البداية" : "Start", value: selectedCriteria.startDate }] : []),
                  ...(selectedCriteria.endDate ? [{ label: isArabic ? "النهاية" : "End", value: selectedCriteria.endDate }] : []),
                ]}
                primaryAction={{ label: isArabic ? "متابعة وحجز" : "Continue booking", disabled: cartBusy || selectionChanged || Number(selectedDraft.pricing?.version) !== 2, onClick: () => navigate(`/booking/draft/${selection.draftId}/details`) }}
              >
                {selectionChanged && <p role="alert" className="mt-3 text-sm text-amber-800">{isArabic ? "تغيرت بيانات البحث؛ اختر الخدمة مجددًا لتحديث السعر." : "Search details changed; select the service again to refresh its price."}</p>}
              </DraftBookingSummaryCard>
            ) : <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">{cartBusy ? (isArabic ? "جاري التحقق من السعر والتوفر..." : "Checking price and availability...") : (isArabic ? "اختر خدمة لعرض تفاصيلها وسعرها المعتمد." : "Select a service to see its details and confirmed price.")}</div>}
          </aside>
        </div>
      </div>
    </PublicPageLayout>
  );
}

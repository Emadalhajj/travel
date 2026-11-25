import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  createPublicDraftBooking,
  updatePublicDraftBooking,
  resetPublicBooking,
  ensurePublicDraftBooking,
  selectPublicDraftBooking,
  selectPublicBookingSubmitError,
  selectPublicBookingSubmitLoading,
} from "../../../redux/public/bookingSlice";

import useAvailableProducts from "../../../hooks/products/useAvailableProducts";
import useCustomPackageBuilder from "../../../hooks/public-booking/useCustomPackageBuilder";

import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import ProductCategoryPanel from "../../../Components/shared/products/ProductCategoryPanel";
import AccommodationResults from "../../../Components/shared/accommodation/AccommodationResults";

import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import EntityFilter from "../../../Components/common/EntityFilter";

import { getProductSelectionId } from "../../../Utils/products/productSelection";
import { ShoppingBag } from "lucide-react";
import ActionButton from "../../../Components/common/buttons/ActionButton";

// Service-specific fields; the shared EntityFilter keeps its global default layout.
const HOTEL_OPTION_LABELS = {
  hotelType: {
    hotel: "فندق",
    resort: "منتجع",
    apartment: "شقة فندقية",
    hostel: "نزل",
    villa: "فيلا",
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

const SERVICE_CONFIG = {
  trips: {
    categoryKey: "trips",
    serviceType: "TRIP",
    titleAr: "الرحلات البرية والبحرية",
    titleEn: "Land & Sea Trips",
    subtitleAr: "استعرض الرحلات المتاحة وحدد المسار والتاريخ المناسبين.",
    subtitleEn:
      "Browse available trips and choose the suitable route and dates.",
    categoryLabelAr: "الرحلات",
    categoryLabelEn: "Trips",
    requiresDates: true,
    fields: [
      {
        name: "search",
        labelAr: "اسم الرحلة",
        labelEn: "Trip name",
        type: "text",
        col: 12,
      },
      {
        name: "pickupLocation",
        labelAr: "مدينة الانطلاق",
        labelEn: "Origin",
        type: "text",
        col: 6,
      },
      {
        name: "dropoffLocation",
        labelAr: "مدينة الوصول",
        labelEn: "Destination",
        type: "text",
        col: 6,
      },
      {
        name: "startDate",
        labelAr: "من تاريخ",
        labelEn: "From date",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "endDate",
        labelAr: "إلى تاريخ",
        labelEn: "To date",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "travelersCount",
        labelAr: "عدد المسافرين",
        labelEn: "Travelers",
        type: "number",
        min: 1,
        col: 6,
        required: true,
      },
      {
        name: "sort",
        labelAr: "الترتيب",
        labelEn: "Sort",
        type: "select",
        col: 6,
        options: [
          {
            value: "priceAsc",
            labelAr: "الأقل سعرًا",
            labelEn: "Lowest price",
          },
          {
            value: "priceDesc",
            labelAr: "الأعلى سعرًا",
            labelEn: "Highest price",
          },
        ],
      },
    ],
  },
  hotels: {
    categoryKey: "roomTypes",

    serviceType: "ACCOMMODATION",

    titleAr: "الفنادق والإقامة",
    titleEn: "Hotels & Accommodation",

    subtitleAr: "اختر السكن المناسب خلال فترة إقامتك.",
    subtitleEn: "Choose the right accommodation for your selected stay dates.",

    categoryLabelAr: "الفنادق والإقامة",
    categoryLabelEn: "Hotels & Accommodation",
    requiresDates: true,
    fields: [
      {
        name: "search",
        labelAr: "اسم الفندق أو الغرفة",
        labelEn: "Hotel or room name",
        type: "text",
        col: 12,
      },
      {
        name: "city",
        labelAr: "المدينة",
        labelEn: "City",
        type: "text",
        col: 6,
      },
      {
        name: "country",
        labelAr: "الدولة",
        labelEn: "Country",
        type: "text",
        col: 6,
      },
      {
        name: "startDate",
        labelAr: "تاريخ الوصول",
        labelEn: "Check-in",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "endDate",
        labelAr: "تاريخ المغادرة",
        labelEn: "Check-out",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "adults",
        labelAr: "البالغون",
        labelEn: "Adults",
        type: "number",
        min: 1,
        col: 4,
        required: true,
      },
      {
        name: "children",
        labelAr: "الأطفال",
        labelEn: "Children",
        type: "number",
        min: 0,
        col: 4,
      },
      {
        name: "roomsCount",
        labelAr: "عدد الغرف",
        labelEn: "Rooms",
        type: "number",
        min: 1,
        col: 4,
        required: true,
      },
      {
        name: "stars",
        labelAr: "النجوم",
        labelEn: "Stars",
        type: "select",
        col: 4,
        options: [1, 2, 3, 4, 5].map((value) => ({
          value: String(value),
          labelAr: `${value} نجوم`,
          labelEn: `${value} stars`,
        })),
      },
      {
        name: "hotelType",
        labelAr: "نوع السكن",
        labelEn: "Property type",
        type: "select",
        col: 4,
        options: [
          "hotel",
          "resort",
          "apartment",
          "hostel",
          "villa",
          "motel",
        ].map((value) => ({
          value,
          labelAr: HOTEL_OPTION_LABELS.hotelType[value],
          labelEn: value,
        })),
      },
      {
        name: "bedType",
        labelAr: "نوع السرير",
        labelEn: "Bed type",
        type: "select",
        col: 4,
        options: [
          "single",
          "twin",
          "double",
          "queen",
          "king",
          "triple",
          "quad",
          "family",
          "suite",
        ].map((value) => ({
          value,
          labelAr: HOTEL_OPTION_LABELS.bedType[value],
          labelEn: value,
        })),
      },
      {
        name: "mealPlan",
        labelAr: "خطة الوجبات",
        labelEn: "Meal plan",
        type: "select",
        col: 6,
        options: [
          "room_only",
          "breakfast",
          "half_board",
          "full_board",
          "all_inclusive",
        ].map((value) => ({
          value,
          labelAr: HOTEL_OPTION_LABELS.mealPlan[value],
          labelEn: value.replaceAll("_", " "),
        })),
      },
      {
        name: "facilities",
        labelAr: "المرافق (مفصولة بفاصلة)",
        labelEn: "Facilities (comma separated)",
        type: "text",
        col: 6,
      },
      {
        name: "minPrice",
        labelAr: "أقل سعر",
        labelEn: "Minimum price",
        type: "number",
        min: 0,
        col: 4,
      },
      {
        name: "maxPrice",
        labelAr: "أعلى سعر",
        labelEn: "Maximum price",
        type: "number",
        min: 0,
        col: 4,
      },
      {
        name: "sort",
        labelAr: "الترتيب",
        labelEn: "Sort",
        type: "select",
        col: 6,
        options: [
          {
            value: "price_asc",
            labelAr: "الأقل سعرًا لليلة",
            labelEn: "Lowest nightly price",
          },
          {
            value: "price_desc",
            labelAr: "الأعلى سعرًا لليلة",
            labelEn: "Highest nightly price",
          },
          {
            value: "stars_desc",
            labelAr: "الأعلى نجومًا",
            labelEn: "Highest stars",
          },
          {
            value: "stars_asc",
            labelAr: "الأقل نجومًا",
            labelEn: "Lowest stars",
          },
          {
            value: "name_asc",
            labelAr: "الاسم تصاعديًا",
            labelEn: "Name ascending",
          },
          {
            value: "name_desc",
            labelAr: "الاسم تنازليًا",
            labelEn: "Name descending",
          },
        ],
      },
    ],
  },

  transports: {
    categoryKey: "transports",

    serviceType: "TRANSPORT",

    titleAr: "خدمات النقل",
    titleEn: "Transport Services",

    subtitleAr: "اختر وسيلة النقل المناسبة وحدد مسار الخدمة.",
    subtitleEn: "Choose the suitable transport and specify the service route.",

    categoryLabelAr: "النقل",
    categoryLabelEn: "Transport",
    requiresDates: false,
    fields: [
      {
        name: "pickupLocation",
        labelAr: "مكان الانطلاق",
        labelEn: "Pickup location",
        type: "text",
        col: 6,
      },
      {
        name: "dropoffLocation",
        labelAr: "مكان الوصول",
        labelEn: "Drop-off location",
        type: "text",
        col: 6,
      },
      {
        name: "travelersCount",
        labelAr: "عدد الركاب",
        labelEn: "Passengers",
        type: "number",
        min: 1,
        col: 6,
        required: true,
      },
    ],
  },

  visas: {
    categoryKey: "visas",

    serviceType: "VISA",

    titleAr: "التأشيرات",
    titleEn: "Visas",

    subtitleAr: "استعرض واختر خدمات التأشيرات المتاحة.",
    subtitleEn: "Browse and select from available visa services.",

    categoryLabelAr: "التأشيرات",
    categoryLabelEn: "Visas",
    requiresDates: false,
    fields: [
      {
        name: "search",
        labelAr: "ابحث عن التأشيرة",
        labelEn: "Search visas",
        type: "text",
        col: 6,
      },
      {
        name: "nationality",
        labelAr: "الجنسية",
        labelEn: "Nationality",
        type: "text",
        col: 6,
      },
      {
        name: "travelersCount",
        labelAr: "عدد المتقدمين",
        labelEn: "Applicants",
        type: "number",
        min: 1,
        col: 6,
        required: true,
      },
    ],
  },

  ziyarats: {
    categoryKey: "ziyarats",

    serviceType: "ZIYARAT",

    titleAr: "الزيارات",
    titleEn: "Ziyarats",

    subtitleAr: "اختر برامج الزيارات المناسبة خلال رحلتك.",
    subtitleEn: "Choose the ziyarat services that suit your trip.",

    categoryLabelAr: "الزيارات",
    categoryLabelEn: "Ziyarats",
    requiresDates: true,
    fields: [
      {
        name: "search",
        labelAr: "ابحث عن الزيارة",
        labelEn: "Search visits",
        type: "text",
        col: 12,
      },
      {
        name: "startDate",
        labelAr: "تاريخ البداية",
        labelEn: "Start date",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "endDate",
        labelAr: "تاريخ النهاية",
        labelEn: "End date",
        type: "date",
        col: 6,
        required: true,
      },
      {
        name: "travelersCount",
        labelAr: "عدد الزوار",
        labelEn: "Visitors",
        type: "number",
        min: 1,
        col: 6,
        required: true,
      },
    ],
  },

  extras: {
    categoryKey: "extraServices",

    serviceType: "EXTRA_SERVICE",

    titleAr: "الخدمات الإضافية",
    titleEn: "Extra Services",

    subtitleAr: "اختر الخدمات الإضافية المناسبة لرحلتك.",
    subtitleEn: "Choose additional services for your trip.",

    categoryLabelAr: "الخدمات الإضافية",
    categoryLabelEn: "Extra Services",
    requiresDates: false,
    fields: [
      {
        name: "search",
        labelAr: "ابحث عن خدمة",
        labelEn: "Search services",
        type: "text",
        col: 8,
      },
      {
        name: "travelersCount",
        labelAr: "الكمية / عدد المستفيدين",
        labelEn: "Quantity / beneficiaries",
        type: "number",
        min: 1,
        col: 4,
        required: true,
      },
      {
        name: "sort",
        labelAr: "الترتيب",
        labelEn: "Sort",
        type: "select",
        col: 6,
        options: [
          {
            value: "priceAsc",
            labelAr: "الأقل سعرًا",
            labelEn: "Lowest price",
          },
          {
            value: "priceDesc",
            labelAr: "الأعلى سعرًا",
            labelEn: "Highest price",
          },
        ],
      },
    ],
  },
};

// Default values for the existing shared filter reset.
const INITIAL_FILTER_VALUES = {
  adults: 1,
  children: 0,
  roomsCount: 1,
  travelersCount: 1,
  page: 1,
  limit: 10,
};

const TEXT_FILTER_KEYS = ["search", "city", "country", "facilities"];

function pickFieldValues(fields, values) {
  return Object.fromEntries(
    fields.map(({ name }) => [name, values?.[name] ?? ""]),
  );
}

function getProductPrice(product) {
  const value =
    product?.pricing?.finalPrice ??
    product?.pricing?.basePrice ??
    product?.price ??
    product?.basePrice;
  return value == null ? null : Number(value);
}

export default function PublicServiceCatalogPage({ serviceType }) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";
  const lang = isArabic ? "ar" : "en";
  const editingDraftId = searchParams.get("draftId") || "";
  const service = SERVICE_CONFIG[serviceType];
  const isAccommodation = service?.serviceType === "ACCOMMODATION";

  const submitLoading = useSelector(selectPublicBookingSubmitLoading);
  const submitError = useSelector(selectPublicBookingSubmitError);
  const draftBooking = useSelector(selectPublicDraftBooking);

  const [validationError, setValidationError] = useState("");

  // Reuse existing state, selection and booking payload logic.
  const {
    formData,
    selectedProductsList,
    handleFormChange,
    addProduct,
    removeProduct,
    buildDraftCreatePayload,
    buildDraftUpdatePayload,
    resetBuilder,
    hydrateAccommodationSelection,
  } = useCustomPackageBuilder();

  const {
    availableProducts,
    loadingProducts,
    productsError,
    productsPagination,
    fetchProductsByDate,
  } = useAvailableProducts();

  // Search text is debounced; dates, guest counts and select filters stay immediate.
  const [debouncedTextFilters, setDebouncedTextFilters] = useState(() =>
    Object.fromEntries(TEXT_FILTER_KEYS.map((key) => [key, ""])),
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTextFilters(
        Object.fromEntries(
          TEXT_FILTER_KEYS.map((key) => [key, formData[key] ?? ""]),
        ),
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [formData.search, formData.city, formData.country, formData.facilities]);

  // Keep every configured field (including sort) in the shared EntityFilter.
  const searchFields = useMemo(() => service?.fields || [], [service]);
  const filterConfig = useMemo(() => {
    const result = {};
    for (const field of searchFields) {
      const label = (isArabic ? field.labelAr : field.labelEn) || field.name;
      result[field.name] = {
        type: field.type,
        label,
        placeholder: label,
        min: field.min,
        max: field.max,
        required: field.required,
        options: field.options?.map((option) => ({
          ...option,
          label:
            (isArabic ? option.labelAr : option.labelEn) ||
            option.label ||
            String(option.value),
        })),
      };
    }
    if (!result.search) result.search = { hidden: true };
    return result;
  }, [searchFields, isArabic]);

  // The filter only updates its own fields; pagination and booking state are preserved.
  const filterValues = pickFieldValues(searchFields, formData);
  const initialFilterValues = pickFieldValues(
    searchFields,
    INITIAL_FILTER_VALUES,
  );

  const hasCompleteDates = Boolean(formData.startDate && formData.endDate);
  const hasValidDates =
    !hasCompleteDates ||
    new Date(formData.endDate).getTime() >
      new Date(formData.startDate).getTime();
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
  const hasSelectedProducts = selectedProductsList.length > 0;

  // Keep existing draft lifecycle, including edit-mode accommodation hydration.
  useEffect(() => {
    if (editingDraftId) dispatch(ensurePublicDraftBooking(editingDraftId));
    else dispatch(resetPublicBooking());
    return () => resetBuilder();
  }, [dispatch, editingDraftId, resetBuilder]);

  useEffect(() => {
    if (
      editingDraftId &&
      isAccommodation &&
      String(draftBooking?._id || "") === String(editingDraftId)
    ) {
      hydrateAccommodationSelection(draftBooking);
    }
  }, [
    draftBooking,
    editingDraftId,
    hydrateAccommodationSelection,
    isAccommodation,
  ]);

  useEffect(() => {
    if (!service || !hasValidDates) return;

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
      facilities: debouncedTextFilters.facilities,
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
    formData.sort,
    formData.page,
    formData.limit,
    debouncedTextFilters,
    travelersCount,
    fetchProductsByDate,
  ]);

  const products = useMemo(() => {
    const pageItems = availableProducts?.[service?.categoryKey] || [];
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
      const price = getProductPrice(product);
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
          (getProductPrice(a) ?? Infinity) - (getProductPrice(b) ?? Infinity),
      );
    }
    if (formData.sort === "priceDesc") {
      return [...filtered].sort(
        (a, b) =>
          (getProductPrice(b) ?? -Infinity) - (getProductPrice(a) ?? -Infinity),
      );
    }
    return filtered;
  }, [
    availableProducts,
    service?.categoryKey,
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

  function handleAddItem(item) {
    setValidationError("");
    if (service.requiresDates && !hasCompleteDates) {
      setValidationError(
        isArabic
          ? "حدد تاريخ البداية والنهاية للتحقق من التوفر قبل اختيار الخدمة."
          : "Select both dates to check availability before choosing a service.",
      );
      return;
    }
    if (!hasValidDates) {
      setValidationError(
        isArabic
          ? "يجب أن يكون تاريخ النهاية بعد تاريخ البداية."
          : "The end date must be after the start date.",
      );
      return;
    }
    addProduct(service.categoryKey, item);
  }

  function handleRemoveItem(item) {
    setValidationError("");
    const itemId = getProductSelectionId(item);
    if (itemId) removeProduct(service.categoryKey, itemId);
  }

  function validateSelection() {
    if (service.requiresDates && (!formData.startDate || !formData.endDate)) {
      setValidationError(
        isArabic
          ? "اختر تاريخ بداية الخدمة ونهايتها."
          : "Select the start and end dates.",
      );
      return false;
    }
    if (!hasValidDates) {
      setValidationError(
        isArabic
          ? "يجب أن يكون تاريخ النهاية بعد تاريخ البداية."
          : "The end date must be after the start date.",
      );
      return false;
    }
    if (travelersCount <= 0 || !hasSelectedProducts) {
      setValidationError(
        isArabic
          ? "اختر خدمة واحدة على الأقل للمتابعة."
          : "Select at least one service to continue.",
      );
      return false;
    }
    setValidationError("");
    return true;
  }

  async function handleContinue() {
    if (!validateSelection()) return;
    try {
      const created = editingDraftId
        ? null
        : await dispatch(
            createPublicDraftBooking(buildDraftCreatePayload()),
          ).unwrap();
      const draftId = editingDraftId || created?.data?._id || created?._id;
      if (!draftId) {
        throw new Error(
          isArabic
            ? "لم يتم استلام رقم مسودة الحجز."
            : "Draft booking ID was not returned.",
        );
      }
      await dispatch(
        updatePublicDraftBooking({
          draftId,
          data: buildDraftUpdatePayload({
            packageType: "SERVICE",
            serviceType: service.serviceType,
          }),
        }),
      ).unwrap();
      navigate(`/booking/draft/${draftId}/details`);
    } catch (error) {
      setValidationError(
        error?.message ||
          (isArabic ? "تعذر بدء الحجز." : "Unable to start booking."),
      );
    }
  }

  const category = {
    key: service.categoryKey,
    labelAr: service.categoryLabelAr,
    labelEn: service.categoryLabelEn,
  };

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
        <ErrorOverlay show={Boolean(submitError)} message={submitError} />
        <ErrorOverlay show={Boolean(productsError)} message={productsError} />
        <ErrorOverlay
          show={Boolean(validationError)}
          message={validationError}
        />

        {/* RTL: filters on the right, results in the middle, selections on the left.
            EntityFilter remains unchanged in all other pages. */}
        <div className="grid min-w-0 grid-cols-1 items-start gap-2 xl:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)_minmax(0,16.5rem)] 2xl:gap-6">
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
              {!hasValidDates && (
                <p
                  className="mt-3 text-sm font-medium text-red-700"
                  role="alert"
                >
                  {isArabic
                    ? "تاريخ المغادرة يجب أن يكون بعد الوصول."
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
                    selectedItems={selectedProductsList}
                    onSelect={handleAddItem}
                    onRemove={handleRemoveItem}
                    isArabic={isArabic}
                    optionLabels={isArabic ? HOTEL_OPTION_LABELS : undefined}
                    canSelect={hasCompleteDates && hasValidDates}
                  />
                ) : (
                  <ProductCategoryPanel
                    category={category}
                    products={products}
                    selectedItems={selectedProductsList}
                    onAddItem={handleAddItem}
                    onRemoveItem={handleRemoveItem}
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

          {/* Shared selection summary for all public service categories. */}
          <aside
            className="min-w-0 xl:sticky xl:top-24"
            aria-label={isArabic ? "الخدمات المختارة" : "Selected services"}
          >
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-app">
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4">
                <div className="flex items-center gap-2">
                  <ShoppingBag
                    size={20}
                    className="text-primary"
                    aria-hidden="true"
                  />
                  <h2 className="m-0 text-base font-bold text-content">
                    {isArabic ? "الخدمات المختارة" : "Selected services"}
                  </h2>
                </div>
                <span className="rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary">
                  {selectedProductsList.length}
                </span>
              </div>

              {hasSelectedProducts ? (
                <ul className="m-0 max-h-[45vh] list-none space-y-0 overflow-y-auto p-0">
                  {selectedProductsList.map((item, index) => {
                    const id = getProductSelectionId(item);
                    const name =
                      item[isArabic ? "nameAr" : "nameEn"] ||
                      item[isArabic ? "roomTypeNameAr" : "roomTypeNameEn"] ||
                      item[isArabic ? "hotelNameAr" : "hotelNameEn"] ||
                      item.nameAr ||
                      item.nameEn ||
                      (isArabic ? "خدمة مختارة" : "Selected service");
                    return (
                      <li
                        key={`${item.category}-${String(id ?? index)}`}
                        className="flex min-w-0 items-start justify-between gap-2 border-b border-line px-4 py-3 last:border-b-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="m-0 break-words text-sm font-semibold text-content">
                            {name}
                          </p>
                          {item.hotel?.[isArabic ? "nameAr" : "nameEn"] && (
                            <p className="m-0 mt-1 text-xs text-content-muted">
                              {item.hotel[isArabic ? "nameAr" : "nameEn"]}
                            </p>
                          )}
                        </div>
                        <ActionButton
                          action="delete"
                          onClick={() => handleRemoveItem(item)}
                          tooltip={
                            isArabic
                              ? "إزالة من الخدمات المختارة"
                              : "Remove selected service"
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="px-4 py-8 text-center">
                  <ShoppingBag
                    size={30}
                    className="mx-auto mb-3 text-content-subtle"
                    aria-hidden="true"
                  />
                  <p className="m-0 text-sm text-content-muted">
                    {isArabic
                      ? "لم تختر أي خدمة بعد"
                      : "No services selected yet"}
                  </p>
                </div>
              )}

              <div className="border-t border-line bg-surface-muted p-4">
                <p className="mb-3 text-xs leading-5 text-content-muted">
                  {isArabic
                    ? "يُحدد السعر النهائي والتوفر بواسطة النظام عند متابعة الحجز."
                    : "Final pricing and availability are verified when continuing the booking."}
                </p>
                <PublicButton
                  variant="primary"
                  onClick={handleContinue}
                  disabled={
                    submitLoading || loadingProducts || !hasSelectedProducts
                  }
                  className="w-full"
                >
                  {submitLoading
                    ? isArabic
                      ? "جاري إنشاء الحجز..."
                      : "Creating booking..."
                    : isArabic
                      ? "متابعة الحجز"
                      : "Continue booking"}
                </PublicButton>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </PublicPageLayout>
  );
}

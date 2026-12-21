import { useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { nanoid } from "@reduxjs/toolkit";

import {
  createPublicDraftBooking,
  updatePublicDraftBooking,
  resetPublicBooking,
  ensurePublicDraftBooking,
  fetchPublicDraftBookingById,
  resumePublicDraftBooking,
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

import {
  getProductSelectionId,
  readCartSelections,
} from "../../../Utils/products/productSelection";
import { ShoppingBag } from "lucide-react";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import {
  getRiyadhDate,
  isValidCalendarDate,
  nextCalendarDate,
} from "../../../Utils/dateUtils";
import DraftBookingSummaryCard, {
  DraftPriceChangeNotice,
} from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";
import {
  apiCreateDraftBooking,
  apiGetDraftBookingById,
  apiUpdateDraftCart,
  apiAcceptDraftPriceChange,
} from "../../../services/api/public/bookingApi";

const visaCartTestEnabled =
  (process.env.NODE_ENV !== "production" &&
    process.env.REACT_APP_VISA_CART_TEST_ENABLED === "true") ||
  (process.env.NODE_ENV === "production" &&
    process.env.REACT_APP_VISA_CART_ROLLOUT === "true");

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
        labelAr: "تصنيف مكان الإقامة",
        labelEn: "Accommodation rating",
        type: "checkboxes",
        col: 4,
        dynamicOptions: true,
      },
      {
        name: "hotelType",
        labelAr: "نوع مكان الإقامة",
        labelEn: "Accommodation type",
        type: "checkboxes",
        col: 4,
        dynamicOptions: true,
      },
      {
        name: "bedType",
        labelAr: "نوع السرير",
        labelEn: "Bed type",
        type: "checkboxes",
        col: 4,
        dynamicOptions: true,
      },
      {
        name: "mealPlan",
        labelAr: "خطة الوجبات",
        labelEn: "Meal plan",
        type: "checkboxes",
        col: 6,
        dynamicOptions: true,
      },
      {
        name: "facilities",
        labelAr: "المرافق",
        labelEn: "Facilities",
        type: "checkboxes",
        col: 6,
        dynamicOptions: true,
      },
      {
        name: "distanceFromHaram",
        labelAr: "يبعد عن الحرم",
        labelEn: "Distance from Haram",
        type: "checkboxes",
        col: 6,
        dynamicOptions: true,
      },
      {
        name: "area",
        labelAr: "المنطقة",
        labelEn: "Area",
        type: "checkboxes",
        col: 6,
        dynamicOptions: true,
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
        name: "startDate",
        labelAr: "بداية الخدمة (للخدمات المحدودة)",
        labelEn: "Service start (for limited services)",
        type: "date",
        col: 6,
      },
      {
        name: "endDate",
        labelAr: "نهاية الخدمة (للخدمات المحدودة)",
        labelEn: "Service end (for limited services)",
        type: "date",
        col: 6,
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

function getProductPrice(product) {
  const value =
    product?.pricing?.finalPrice ??
    product?.pricing?.basePrice ??
    product?.price ??
    product?.basePrice;
  return value == null ? null : Number(value);
}

export default function PublicServiceCatalogPage({
  serviceType,
  cartOnly = false,
}) {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";
  const lang = isArabic ? "ar" : "en";
  const editingDraftId = searchParams.get("draftId") || "";
  const service = SERVICE_CONFIG[serviceType];
  const isAccommodation = service?.serviceType === "ACCOMMODATION";
  const isTrip = service?.serviceType === "TRIP";
  const isExtraCart = service?.serviceType === "EXTRA_SERVICE";
  const isVisa = service?.serviceType === "VISA";
  const mapOnly =
    isAccommodation && searchParams.get("accommodationMap") === "1";

  const submitLoading = useSelector(selectPublicBookingSubmitLoading);
  const submitError = useSelector(selectPublicBookingSubmitError);
  const draftBooking = useSelector(selectPublicDraftBooking);
  const currentUser = useSelector((state) => state.auth?.currentUser);
  const authBootstrapStatus = useSelector(
    (state) => state.auth?.bootstrapStatus,
  );
  const userId = currentUser?._id || currentUser?.id || "";
  const cartStorageKey = userId ? `travel.extra-cart.${userId}` : "";
  const pendingGuestKeys = userId
    ? Object.keys(sessionStorage)
        .filter((key) => key.startsWith(`travel.guest-cart.${userId}.pending.`))
        .sort()
    : [];
  const [removeGuestItem, setRemoveGuestItem] = useState(null);
  const [removeCartItem, setRemoveCartItem] = useState(null);
  const [guestCartState, setGuestCart] = useState(() => {
    try {
      const stored = JSON.parse(
        sessionStorage.getItem(
          userId ? `travel.guest-cart.${userId}` : "travel.guest-cart",
        ) || "{}",
      );
      return {
        owner: String(userId),
        items: Array.isArray(stored.items) ? stored.items : [],
        criteria: stored.criteria || {},
      };
    } catch (_) {
      return { owner: String(userId), items: [], criteria: {} };
    }
  });
  const guestCart =
    guestCartState.owner === String(userId)
      ? guestCartState
      : { items: [], criteria: {} };
  useEffect(() => {
    setRemoveGuestItem(null);
    setRemoveCartItem(null);
    try {
      const stored = JSON.parse(
        sessionStorage.getItem(
          userId ? `travel.guest-cart.${userId}` : "travel.guest-cart",
        ) || "{}",
      );
      setGuestCart({
        owner: String(userId),
        items: Array.isArray(stored.items) ? stored.items : [],
        criteria: stored.criteria || {},
      });
    } catch (_) {
      setGuestCart({ owner: String(userId), items: [], criteria: {} });
    }
  }, [userId]);
  const [cartDraft, setCartDraft] = useState(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState("");
  const [cartUnavailable, setCartUnavailable] = useState(false);
  const cartRef = useRef(null);
  const cartOwnerRef = useRef("");
  const cartLock = useRef(false);
  const accommodationHydrationRef = useRef("");
  const [tripCart, setTripCart] = useState(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const key = userId
          ? `travel.guest-cart.${userId}`
          : "travel.guest-cart";
        const stored = JSON.parse(sessionStorage.getItem(key) || "{}");
        if (active)
          setGuestCart({
            owner: String(userId || ""),
            items: Array.isArray(stored.items) ? stored.items : [],
            criteria: stored.criteria || {},
          });
        const draftId =
          userId && sessionStorage.getItem(`travel.extra-cart.${userId}`);
        if (draftId) {
          const response = await apiGetDraftBookingById(draftId);
          if (active) {
            cartRef.current = response.data;
            cartOwnerRef.current = userId;
            setCartDraft(response.data);
            setTripCart(response.data);
          }
        }
      } catch (_) {
        if (active)
          setCartError(
            isArabic ? "تعذر تحديث السلة." : "Unable to refresh the cart.",
          );
      }
    };
    window.addEventListener("travel:header-cart-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("travel:header-cart-changed", refresh);
    };
  }, [userId, isArabic]);
  useEffect(() => {
    window.dispatchEvent(new Event("travel:cart-changed"));
  }, [guestCartState, cartDraft, tripCart]);
  const [tripCartOwner, setTripCartOwner] = useState("");
  const [tripCartError, setTripCartError] = useState(false);
  const [pendingTripCart, setPendingTripCart] = useState({ owner: "", id: "" });
  const pendingTripCartId =
    pendingTripCart.owner === String(userId) ? pendingTripCart.id : "";
  const tripCartId =
    isTrip || isAccommodation
      ? editingDraftId ||
        (cartStorageKey && sessionStorage.getItem(cartStorageKey)) ||
        (cartStorageKey &&
          sessionStorage.getItem(`${cartStorageKey}.pending`)) ||
        ""
      : "";
  const restoredTripCart =
    userId &&
    tripCartOwner === String(userId) &&
    tripCartId &&
    String(tripCart?._id || "") === String(tripCartId)
      ? tripCart
      : null;
  const tripCartLoading = Boolean(
    (isTrip || isAccommodation) &&
    ((!userId && ["idle", "loading"].includes(authBootstrapStatus)) ||
      ((editingDraftId || tripCartId) &&
        (!userId || (!restoredTripCart && !tripCartError)))),
  );

  const [validationError, setValidationError] = useState("");

  const cartMessage = (error) => {
    const code = error?.response?.data?.code || error?.code;
    if (code === "DRAFT_CONCURRENT_UPDATE")
      return isArabic
        ? "تغيرت السلة في صفحة أخرى. تم تحديث بياناتها؛ راجعها وأعد المحاولة."
        : "The cart changed elsewhere. It has been refreshed; review it and retry.";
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
  };

  useEffect(() => {
    if (!isExtraCart) return undefined;
    if (!userId) {
      cartRef.current = null;
      cartOwnerRef.current = "";
      setCartDraft(null);
      setCartUnavailable(Boolean(editingDraftId));
      return undefined;
    }
    const storedId = cartStorageKey
      ? sessionStorage.getItem(cartStorageKey) ||
        sessionStorage.getItem(`${cartStorageKey}.pending`)
      : "";
    const id = editingDraftId || storedId;
    if (!id) {
      if (cartOwnerRef.current !== userId) {
        cartRef.current = null;
        cartOwnerRef.current = userId;
        setCartDraft(null);
        setCartUnavailable(false);
        setCartError("");
      }
      return undefined;
    }
    if (
      cartOwnerRef.current === userId &&
      String(cartRef.current?._id || "") === String(id)
    )
      return undefined;
    let cancelled = false;
    cartRef.current = null;
    setCartDraft(null);
    setCartUnavailable(false);
    setCartError("");
    setCartBusy(true);
    (async () => {
      try {
        const response = await dispatch(resumePublicDraftBooking(id)).unwrap();
        if (cancelled) return;
        const draft = response.data;
        if (
          draft?.serviceType &&
          ![
            "EXTRA_SERVICE",
            "ACCOMMODATION",
            "HOTEL",
            "TRIP",
            "FLIGHT",
          ].includes(draft.serviceType)
        )
          throw new Error("unsupported");
        cartRef.current = draft;
        cartOwnerRef.current = userId;
        setCartDraft(draft);
        if (cartStorageKey) sessionStorage.setItem(cartStorageKey, id);
        if (!editingDraftId) {
          const params = new URLSearchParams(searchParams);
          params.set("draftId", id);
          setSearchParams(params, { replace: true });
        }
        const criteria = draft.data?.searchCriteria || {};
        handleFormChange("travelersCount", criteria.travelersCount || 1);
        handleFormChange("startDate", criteria.startDate || "");
        handleFormChange("endDate", criteria.endDate || "");
      } catch (error) {
        if (!cancelled) {
          setCartUnavailable(true);
          setCartError(
            error.message === "unsupported"
              ? isArabic
                ? "هذه المسودة ليست سلة خدمات إضافية."
                : "This draft is not an extra-service cart."
              : cartMessage(error),
          );
        }
      } finally {
        if (!cancelled) setCartBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dispatch, isExtraCart, editingDraftId, cartStorageKey, userId]);

  useEffect(() => {
    setPendingTripCart({
      owner: String(userId),
      id:
        isTrip && cartStorageKey
          ? sessionStorage.getItem(`${cartStorageKey}.pending`) || ""
          : "",
    });
  }, [isTrip, cartStorageKey, userId]);

  useEffect(() => {
    if ((!isTrip && !isAccommodation) || !userId || !tripCartId || mapOnly)
      return undefined;
    let cancelled = false;
    setTripCartError(false);
    dispatch(resumePublicDraftBooking(tripCartId))
      .unwrap()
      .then((response) => {
        if (!cancelled) {
          setTripCart(response.data);
          setTripCartOwner(String(userId));
          if (isTrip && pendingTripCartId === tripCartId && cartStorageKey) {
            sessionStorage.setItem(cartStorageKey, tripCartId);
            sessionStorage.removeItem(`${cartStorageKey}.pending`);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setTripCartError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [
    dispatch,
    isTrip,
    isAccommodation,
    userId,
    tripCartId,
    mapOnly,
    pendingTripCartId,
    cartStorageKey,
  ]);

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

  const guestCriteriaRestored = useRef(false);
  useEffect(() => {
    if (
      !isExtraCart ||
      userId ||
      guestCriteriaRestored.current ||
      !guestCart.items.length
    )
      return;
    guestCriteriaRestored.current = true;
    handleFormChange("travelersCount", guestCart.criteria.travelersCount || 1);
    handleFormChange("startDate", guestCart.criteria.startDate || "");
    handleFormChange("endDate", guestCart.criteria.endDate || "");
  }, [isExtraCart, userId, guestCart, handleFormChange]);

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

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTextFilters(
        Object.fromEntries(
          TEXT_FILTER_KEYS.map((key) => [key, formData[key] ?? ""]),
        ),
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [formData.search, formData.city, formData.country]);

  // Keep every configured field (including sort) in the shared EntityFilter.
  const searchFields = useMemo(() => service?.fields || [], [service]);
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
  const hasSelectedProducts = selectedProductsList.length > 0;

  // Keep existing draft lifecycle, including edit-mode accommodation hydration.
  useEffect(() => {
    if (mapOnly || isExtraCart) return undefined;
    if (isTrip || isAccommodation) return undefined;
    if (editingDraftId && !userId) return undefined;
    if (editingDraftId) dispatch(ensurePublicDraftBooking(editingDraftId));
    else dispatch(resetPublicBooking());
    return () => resetBuilder();
  }, [
    dispatch,
    editingDraftId,
    resetBuilder,
    mapOnly,
    isExtraCart,
    isTrip,
    isAccommodation,
    userId,
  ]);

  useEffect(() => {
    if (
      editingDraftId &&
      isAccommodation &&
      String(draftBooking?._id || "") === String(editingDraftId) &&
      accommodationHydrationRef.current !== `${userId}:${editingDraftId}`
    ) {
      accommodationHydrationRef.current = `${userId}:${editingDraftId}`;
      if (!selectedProductsList.length)
        hydrateAccommodationSelection(draftBooking);
    }
  }, [
    draftBooking,
    editingDraftId,
    hydrateAccommodationSelection,
    isAccommodation,
    selectedProductsList.length,
    userId,
  ]);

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

  const autoMergeAttempt = useRef("");
  useEffect(() => {
    if (!cartOnly || !userId || guestCartState.owner !== String(userId) || guestCart.items.length || cartBusy || cartUnavailable) return;
    const ownerKey = `travel.guest-cart.${userId}`;
    try {
      if (sessionStorage.getItem(ownerKey)) return;
      const nextKey = Object.keys(sessionStorage).filter((key) => key.startsWith(`${ownerKey}.pending.`)).sort()[0];
      if (!nextKey) return;
      const raw = sessionStorage.getItem(nextKey);
      const next = JSON.parse(raw);
      if (!Array.isArray(next?.items)) throw new Error("invalid guest cart");
      sessionStorage.setItem(ownerKey, raw);
      sessionStorage.removeItem(nextKey);
      setGuestCart({ owner: String(userId), items: next.items, criteria: next.criteria || {} });
    } catch (_) {
      setCartError(isArabic ? "تعذر استعادة اختيار مؤقت؛ لم تُحذف بياناته." : "Unable to restore a temporary selection; its data was retained.");
    }
  }, [cartOnly, userId, guestCartState, cartBusy, cartUnavailable, isArabic]);
  useEffect(() => {
    if (!cartOnly || !isExtraCart || !userId || guestCartState.owner !== String(userId) || !guestCart.items.length || cartBusy || cartUnavailable) return;
    const savedId = editingDraftId || (cartStorageKey && sessionStorage.getItem(cartStorageKey));
    if (savedId && (!cartRef.current || String(cartRef.current._id) !== String(savedId))) return;
    const criteria = guestCart.criteria || {};
    if (!cartRef.current && (Number(formData.travelersCount || 1) !== Number(criteria.travelersCount || 1) || String(formData.startDate || "") !== String(criteria.startDate || "") || String(formData.endDate || "") !== String(criteria.endDate || ""))) {
      handleFormChange("travelersCount", criteria.travelersCount || 1);
      handleFormChange("startDate", criteria.startDate || "");
      handleFormChange("endDate", criteria.endDate || "");
      return;
    }
    const attemptKey = `${userId}:${JSON.stringify(guestCart)}`;
    if (autoMergeAttempt.current === attemptKey) return;
    autoMergeAttempt.current = attemptKey;
    void mergeGuestCart();
  }, [cartOnly, isExtraCart, userId, guestCartState, cartDraft, cartBusy, cartUnavailable, editingDraftId, cartStorageKey, formData.travelersCount, formData.startDate, formData.endDate, handleFormChange]);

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

  async function synchronizeCartMutation(draftId, operation) {
    const requestId = nanoid();
    const args = { draftId };
    dispatch(updatePublicDraftBooking.pending(requestId, args));
    try {
      const response = await operation();
      dispatch(updatePublicDraftBooking.fulfilled(response, requestId, args));
      return response;
    } catch (error) {
      dispatch(updatePublicDraftBooking.rejected(error, requestId, args));
      throw error;
    }
  }

  async function refreshCart(draftId) {
    const requestId = nanoid();
    dispatch(fetchPublicDraftBookingById.pending(requestId, draftId));
    try {
      const response = await apiGetDraftBookingById(draftId);
      dispatch(
        fetchPublicDraftBookingById.fulfilled(response, requestId, draftId),
      );
      return response;
    } catch (error) {
      dispatch(fetchPublicDraftBookingById.rejected(error, requestId, draftId));
      throw error;
    }
  }

  async function saveCart(
    items,
    additionalItems = [],
    removeComponents = [],
    removeVisa = false,
  ) {
    if (cartLock.current || cartBusy || cartUnavailable) return;
    if (readCartSelections(cartRef.current).conflict) return;
    if (!userId) {
      if (
        guestCart.items.some(
          (item) =>
            item.type === "ROOM_TYPE" ||
            item.type === "TRIP_DEPARTURE" ||
            item.type === "FLIGHT_OFFER",
        ) &&
        Number(guestCart.criteria?.travelersCount || 1) !==
          Number(formData.travelersCount || 1)
      ) {
        setCartError(
          isArabic
            ? "عدد المسافرين مختلف عن الفندق أو الرحلة المحفوظة."
            : "The traveler count differs from the saved hotel or trip.",
        );
        return;
      }
      const next = {
        owner: "",
        items: [
          ...guestCart.items.filter(
            (item) =>
              item.type === "ROOM_TYPE" ||
              item.type === "TRIP_DEPARTURE" ||
              item.type === "FLIGHT_OFFER" ||
              item.type === "VISA",
          ),
          ...items.map((item) => ({
            type: "EXTRA_SERVICE",
            productId: String(
              item.productId || item.refId || getProductSelectionId(item),
            ),
            nameAr: item.nameAr || "",
            nameEn: item.nameEn || "",
          })),
        ],
        criteria: {
          travelersCount: Number(formData.travelersCount),
          startDate: formData.startDate || "",
          endDate: formData.endDate || "",
        },
      };
      sessionStorage.setItem("travel.guest-cart", JSON.stringify(next));
      setGuestCart(next);
      return true;
    }
    cartLock.current = true;
    setCartBusy(true);
    setCartError("");
    let current = cartRef.current;
    try {
      if (!current && editingDraftId) throw new Error("draft-unavailable");
      if (!current) {
        const created = await apiCreateDraftBooking({});
        if (String(cartOwnerRef.current) !== String(userId)) return false;
        current = created.data;
        if (!current?._id || !Number.isSafeInteger(current.__v))
          throw new Error("draft-unavailable");
        cartRef.current = current;
        cartOwnerRef.current = userId;
        setCartDraft(current);
        if (cartStorageKey) sessionStorage.setItem(cartStorageKey, current._id);
        const params = new URLSearchParams(searchParams);
        params.set("draftId", current._id);
        setSearchParams(params, { replace: true });
      }
      const response = await synchronizeCartMutation(current._id, () =>
        apiUpdateDraftCart(current._id, {
          expectedVersion: current.__v,
          ...(removeComponents.length ? { removeComponents } : {}),
          items: [
            ...items.map((item) => ({
              type: item.type === "VISA" ? "VISA" : "EXTRA_SERVICE",
              productId: String(
                item.productId || item.refId || getProductSelectionId(item),
              ),
            })),
            ...readCartSelections(current)
              .items.filter(
                (item) =>
                  !removeVisa &&
                  String(item.type || item.category || "").toLowerCase() ===
                    "visa",
              )
              .filter(
                (item) =>
                  !items.some(
                    (entry) =>
                      entry.type === "VISA" &&
                      String(entry.productId) === String(item.productId),
                  ),
              )
              .map((item) => ({
                type: "VISA",
                productId: String(item.productId || item.refId),
              })),
            ...additionalItems,
          ],
          travelersCount: Number(formData.travelersCount),
          startDate: formData.startDate || null,
          endDate: formData.endDate || null,
        }),
      );
      if (String(cartOwnerRef.current) !== String(userId)) return false;
      cartRef.current = response.data;
      setCartDraft(response.data);
      return true;
    } catch (error) {
      if (
        [
          "DRAFT_CONCURRENT_UPDATE",
          "PRICE_CHANGED",
          "DRAFT_PAYMENT_IN_PROGRESS",
        ].includes(error?.response?.data?.code) &&
        current?._id
      ) {
        try {
          const latest = await refreshCart(current._id);
          cartRef.current = latest.data;
          setCartDraft(latest.data);
        } catch (_) {
          cartRef.current = null;
          setCartDraft(null);
          setCartUnavailable(true);
        }
      }
      setCartError(
        error.message === "draft-unavailable"
          ? isArabic
            ? "تعذر تحميل المسودة؛ أعد تحميل الصفحة."
            : "Unable to load the draft; reload the page."
          : cartMessage(error),
      );
    } finally {
      cartLock.current = false;
      setCartBusy(false);
    }
  }

  async function acceptCartPrice() {
    const current = cartRef.current;
    if (
      !current ||
      cartLock.current ||
      readCartSelections(current).conflict ||
      !current.priceChangeConsent?.pricingFingerprint
    )
      return;
    cartLock.current = true;
    setCartBusy(true);
    setCartError("");
    try {
      const latest = await synchronizeCartMutation(current._id, async () => {
        await apiAcceptDraftPriceChange({
          draftId: current._id,
          pricingFingerprint: current.priceChangeConsent.pricingFingerprint,
        });
        return apiGetDraftBookingById(current._id);
      });
      cartRef.current = latest.data;
      setCartDraft(latest.data);
    } catch (error) {
      try {
        const latest = await refreshCart(current._id);
        cartRef.current = latest.data;
        setCartDraft(latest.data);
      } catch (_) {
        cartRef.current = null;
        setCartDraft(null);
        setCartUnavailable(true);
      }
      setCartError(cartMessage(error));
    } finally {
      cartLock.current = false;
      setCartBusy(false);
    }
  }

  async function handleAddItem(item) {
    const guestReplaceType = !userId ? searchParams.get("replaceGuest") : null;
    const guestReplaceId = !userId ? searchParams.get("replaceId") : null;
    const expectedGuestType = isTrip ? "TRIP_DEPARTURE" : isAccommodation ? "ROOM_TYPE" : null;
    const guestReplacing = Boolean(expectedGuestType && guestReplaceType === expectedGuestType && guestReplaceId);
    if (
      isVisa &&
      (!userId ||
        !visaCartTestEnabled ||
        !cartStorageKey ||
        !sessionStorage.getItem(cartStorageKey))
    ) {
      const productId = String(getProductSelectionId(item) || "");
      if (!productId) return;
      if (userId && cartStorageKey && sessionStorage.getItem(cartStorageKey)) {
        try {
          const draft = (
            await apiGetDraftBookingById(sessionStorage.getItem(cartStorageKey))
          ).data;
          if (draft?.trip?.external?.offerId || draft?.trip?.source === "API") {
            setValidationError(
              isArabic
                ? "لا يمكن جمع التأشيرة مع عرض طيران خارجي."
                : "A visa cannot be combined with an external flight offer.",
            );
            return;
          }
        } catch (_) {
          setValidationError(
            isArabic
              ? "تعذر التحقق من السلة المحفوظة."
              : "Unable to check the saved cart.",
          );
          return;
        }
      }
      if (guestCart.items.some((entry) => entry.type === "FLIGHT_OFFER")) {
        setValidationError(
          isArabic
            ? "لا يمكن جمع التأشيرة مع عرض طيران خارجي."
            : "A visa cannot be combined with an external flight offer.",
        );
        return;
      }
      if (
        guestCart.items.some(
          (entry) =>
            entry.type === "VISA" && String(entry.productId) === productId,
        )
      ) {
        setValidationError(
          isArabic
            ? "التأشيرة موجودة في السلة بالفعل."
            : "This visa is already in the cart.",
        );
        return;
      }
      const next = {
        ...guestCart,
        items: [
          ...guestCart.items,
          {
            type: "VISA",
            productId,
            nameAr: item.nameAr || item.name?.ar || "",
            nameEn: item.nameEn || item.name?.en || "",
          },
        ],
        criteria: guestCart.items.length
          ? guestCart.criteria
          : { travelersCount, startDate: "", endDate: "" },
      };
      sessionStorage.setItem(
        userId ? `travel.guest-cart.${userId}` : "travel.guest-cart",
        JSON.stringify(next),
      );
      setGuestCart(next);
      setValidationError(
        guestCart.items.some((entry) => entry.type === "VISA")
          ? isArabic
            ? "حُفظت التأشيرتان في السلة؛ يدعم الحجز حاليًا تأشيرة واحدة فقط."
            : "Both visas are saved in the cart; booking currently supports one visa only."
          : visaCartTestEnabled
            ? isArabic
              ? "حُفظت التأشيرة؛ سجّل الدخول لدمجها."
              : "Visa saved; sign in to merge it."
            : isArabic
              ? "حُفظت التأشيرة مؤقتًا؛ دمجها في الحجز غير متاح بعد."
              : "The visa is saved temporarily; merging it into a booking is not yet available.",
      );
      return;
    }
    if (
      isVisa &&
      userId &&
      visaCartTestEnabled &&
      cartStorageKey &&
      sessionStorage.getItem(cartStorageKey)
    ) {
      if (cartLock.current) return;
      cartLock.current = true;
      setCartBusy(true);
      try {
        const draftId = sessionStorage.getItem(cartStorageKey);
        const current = (await apiGetDraftBookingById(draftId)).data;
        const selections = readCartSelections(current);
        if (
          selections.conflict ||
          !current?.hotel?.roomTypeId ||
          !current?.trip?.departureId ||
          current.trip.external
        )
          throw new Error("visa-combination");
        if (
          selections.items.some((entry) =>
            /visa/i.test(entry.type || entry.category || ""),
          )
        )
          throw new Error("visa-exists");
        const items = selections.items
          .filter((entry) =>
            ["extras", "extraservice", "extraservices"].includes(
              String(entry.category || entry.type || "")
                .replace(/[^a-z]/gi, "")
                .toLowerCase(),
            ),
          )
          .map((entry) => ({
            type: "EXTRA_SERVICE",
            productId: String(
              entry.productId || entry.refId || getProductSelectionId(entry),
            ),
          }));
        const criteria = current.data?.searchCriteria || {};
        await synchronizeCartMutation(draftId, () =>
          apiUpdateDraftCart(draftId, {
            expectedVersion: current.__v,
            items: [
              ...items,
              {
                type: "VISA",
                productId: String(getProductSelectionId(item) || ""),
              },
            ],
            travelersCount: Number(criteria.travelersCount || 1),
            startDate: criteria.startDate || null,
            endDate: criteria.endDate || null,
          }),
        );
        window.dispatchEvent(new Event("travel:cart-changed"));
        navigate(`/cart?draftId=${draftId}`);
      } catch (error) {
        setValidationError(
          error.message === "visa-combination"
            ? isArabic
              ? "أضف فندقًا ورحلة يدوية قبل التأشيرة."
              : "Add a hotel and a manual trip before adding a visa."
            : error.message === "visa-exists"
              ? isArabic
                ? "تحتوي السلة على تأشيرة بالفعل."
                : "The cart already contains a visa."
              : cartMessage(error),
        );
      } finally {
        cartLock.current = false;
        setCartBusy(false);
      }
      return;
    }
    if (isExtraCart) {
      const current = cartItems;
      const id = String(getProductSelectionId(item));
      if (current.some((entry) => String(getProductSelectionId(entry)) === id))
        return;
      saveCart([...current, item]);
      return;
    }
    if (isTrip && (tripCartLoading || tripCartError)) return;
    if (isTrip && !userId && selectedProductsList.length && !guestReplacing) {
      setValidationError(
        isArabic
          ? "يمكن اختيار رحلة واحدة فقط في السلة."
          : "Only one trip can be selected in the cart.",
      );
      return;
    }
    if (
      isTrip &&
      String(item.source || item.raw?.source || "").toUpperCase() === "API"
    ) {
      setValidationError(
        isArabic
          ? "الرحلات الخارجية غير مدعومة في السلة."
          : "External trips are not supported in the cart.",
      );
      return;
    }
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
        isAccommodation
          ? isArabic
            ? "يجب أن يكون الوصول اليوم أو لاحقًا، والمغادرة بعد الوصول."
            : "Check-in must be today or later, and check-out after check-in."
          : isArabic
            ? "يجب أن يكون تاريخ النهاية بعد تاريخ البداية."
            : "The end date must be after the start date.",
      );
      return;
    }
    if (!userId && (isTrip || isAccommodation)) {
      const type = isTrip ? "TRIP_DEPARTURE" : "ROOM_TYPE";
      const existing = guestCart.items.filter((entry) => entry.type === type);
      if (guestReplacing && (existing.length !== 1 || String(existing[0].productId) !== guestReplaceId)) {
        setValidationError(isArabic ? "تغير اختيار السلة؛ افتح السلة وأعد المحاولة." : "The cart selection changed; open the cart and try again.");
        return;
      }
      if (guestReplacing && guestCart.items.some((entry) => entry.type === (isAccommodation ? "TRIP_DEPARTURE" : "ROOM_TYPE")) && ((guestCart.criteria?.startDate && guestCart.criteria.startDate !== formData.startDate) || (guestCart.criteria?.endDate && guestCart.criteria.endDate !== formData.endDate))) {
        setValidationError(isArabic ? "يجب مطابقة التواريخ مع السلة الحالية." : "Dates must match the current cart.");
        return;
      }
      if (existing.length && !guestReplacing) {
        setValidationError(
          isArabic
            ? "يمكن إضافة فندق واحد ورحلة واحدة فقط."
            : "Only one hotel and one trip can be added.",
        );
        return;
      }
      const raw = item.raw || item;
      const productId = String(
        isTrip
          ? raw.departureId || item.departureId || raw._id || item._id || ""
          : item.roomTypeId || item.productId || item._id || "",
      );
      const tripId = raw.tripId || item.tripId;
      if (!productId || (isTrip && !tripId)) {
        setValidationError(
          isArabic
            ? "بيانات الخدمة غير مكتملة."
            : "Service details are incomplete.",
        );
        return;
      }
      if (
        guestCart.items.length &&
        Number(guestCart.criteria?.travelersCount || 1) !== travelersCount
      ) {
        setValidationError(
          isArabic
            ? "عدد المسافرين مختلف عن السلة؛ راجعه قبل الإضافة."
            : "The traveler count differs from the cart; review it before adding.",
        );
        return;
      }
      const selection = {
        type,
        productId,
        nameAr: item.nameAr || item.roomTypeNameAr || "",
        nameEn: item.nameEn || item.roomTypeNameEn || "",
        ...(isTrip
          ? {
              tripId: String(tripId),
              startDate: formData.startDate,
              endDate: formData.endDate,
            }
          : {
              hotel: {
                roomTypeId: productId,
                checkIn: formData.startDate,
                checkOut: formData.endDate,
                roomsCount: Math.max(1, Number(formData.roomsCount || 1)),
                adults: Math.max(1, Number(formData.adults || 1)),
                children: Math.max(0, Number(formData.children || 0)),
              },
            }),
      };
      const next = {
        owner: "",
        items: guestReplacing ? guestCart.items.map((entry) => entry.type === type ? selection : entry) : [...guestCart.items, selection],
        criteria: guestCart.items.length
          ? {
              ...guestCart.criteria,
              startDate:
                guestCart.criteria?.startDate ||
                (isAccommodation ? formData.startDate : ""),
              endDate:
                guestCart.criteria?.endDate ||
                (isAccommodation ? formData.endDate : ""),
            }
          : { travelersCount, startDate: "", endDate: "" },
      };
      sessionStorage.setItem("travel.guest-cart", JSON.stringify(next));
      setGuestCart(next);
      if (guestReplacing) navigate("/cart");
      return;
    }
    if (userId && (isTrip || isAccommodation)) {
      if (cartLock.current || tripCartLoading || tripCartError) return;
      const raw = item.raw || item;
      const productId = String(
        isTrip
          ? raw.departureId || item.departureId || raw._id || item._id || ""
          : item.roomTypeId || item.productId || item._id || "",
      );
      const tripId = raw.tripId || item.tripId;
      if (!productId || (isTrip && !tripId)) {
        setValidationError(
          isArabic
            ? "بيانات الخدمة غير مكتملة."
            : "Service details are incomplete.",
        );
        return;
      }
      cartLock.current = true;
      setCartBusy(true);
      let draftId =
        editingDraftId ||
        (cartStorageKey && sessionStorage.getItem(cartStorageKey)) ||
        "";
      try {
        let current;
        if (draftId) current = (await apiGetDraftBookingById(draftId)).data;
        else {
          current = (await apiCreateDraftBooking({})).data;
          draftId = current?._id;
          if (!draftId || !Number.isSafeInteger(current.__v))
            throw new Error("draft-unavailable");
          if (cartStorageKey)
            sessionStorage.setItem(`${cartStorageKey}.pending`, draftId);
        }
        const selections = readCartSelections(current);
        if (selections.conflict) throw new Error("draft-unavailable");
        if (isTrip && current.trip?.external?.offerId) {
          throw new Error("cart-component-exists");
        }
        const items = selections.items
          .filter((entry) =>
            [
              "extras",
              "extraservice",
              "extraservices",
              "visa",
              "visas",
            ].includes(
              String(entry.category || entry.type || "")
                .replace(/[^a-z]/gi, "")
                .toLowerCase(),
            ),
          )
          .map((entry) => ({
            type: /visa/i.test(entry.category || entry.type || "")
              ? "VISA"
              : "EXTRA_SERVICE",
            productId: String(
              entry.productId || entry.refId || getProductSelectionId(entry),
            ),
          }));
        const selection = isTrip
          ? { type: "TRIP_DEPARTURE", productId, tripId: String(tripId) }
          : {
              type: "ROOM_TYPE",
              productId,
              hotel: {
                roomTypeId: productId,
                checkIn: formData.startDate,
                checkOut: formData.endDate,
                roomsCount: Math.max(1, Number(formData.roomsCount || 1)),
                adults: Math.max(1, Number(formData.adults || 1)),
                children: Math.max(0, Number(formData.children || 0)),
              },
            };
        const criteria = current.data?.searchCriteria || {};
        const replaceType =
          isAccommodation && current.hotel?.roomTypeId
            ? "ROOM_TYPE"
            : isTrip && current.trip?.departureId
              ? "TRIP_DEPARTURE"
              : null;
        const result = await synchronizeCartMutation(draftId, () =>
          apiUpdateDraftCart(draftId, {
            expectedVersion: current.__v,
            ...(replaceType ? { removeComponents: [replaceType] } : {}),
            items: [...items, selection],
            travelersCount: Number(criteria.travelersCount || travelersCount),
            startDate:
              criteria.startDate ||
              (isAccommodation ? formData.startDate : null),
            endDate:
              criteria.endDate || (isAccommodation ? formData.endDate : null),
          }),
        );
        if (cartStorageKey) {
          sessionStorage.setItem(cartStorageKey, draftId);
          sessionStorage.removeItem(`${cartStorageKey}.pending`);
        }
        setTripCart(result.data);
        setTripCartOwner(String(userId));
        window.dispatchEvent(new Event("travel:cart-changed"));
      } catch (error) {
        setValidationError(
          error.message === "draft-unavailable"
            ? isArabic
              ? "تعذر تحميل السلة؛ أعد المحاولة."
              : "Unable to load the cart; try again."
            : error.message === "cart-component-exists"
              ? isArabic
                ? "تحتوي السلة على اختيار محفوظ؛ لا يمكن استبداله حاليًا."
                : "The cart already contains a saved selection; replacing it is not yet supported."
              : cartMessage(error),
        );
      } finally {
        cartLock.current = false;
        setCartBusy(false);
      }
      return;
    }
    addProduct(service.categoryKey, item);
  }

  function handleRemoveItem(item) {
    if (isVisa) {
      const id = String(getProductSelectionId(item));
      const selected = guestCart.items.find(
        (entry) => entry.type === "VISA" && String(entry.productId) === id,
      );
      if (selected) setRemoveGuestItem(selected);
      return;
    }
    if (isExtraCart) {
      const id = String(getProductSelectionId(item));
      saveCart(
        cartItems.filter(
          (entry) => String(getProductSelectionId(entry)) !== id,
        ),
      );
      return;
    }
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
        isAccommodation
          ? isArabic
            ? "يجب أن يكون الوصول اليوم أو لاحقًا، والمغادرة بعد الوصول."
            : "Check-in must be today or later, and check-out after check-in."
          : isArabic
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

  async function mergeGuestCart() {
                            const mergeOwner = String(userId);
                            const guestSnapshot = JSON.stringify({ items: guestCart.items, criteria: guestCart.criteria || {} });
                            if (
                              (editingDraftId ||
                                (cartStorageKey &&
                                  sessionStorage.getItem(cartStorageKey))) &&
                              !cartRef.current
                            ) {
                              setCartError(
                                isArabic
                                  ? "انتظر استعادة السلة المحفوظة قبل الدمج."
                                  : "Wait for the saved cart to be restored before merging.",
                              );
                              return;
                            }
                            if (readCartSelections(cartRef.current).conflict) {
                              setCartError(
                                isArabic
                                  ? "تتعارض بيانات السلة المحفوظة."
                                  : "The saved cart data conflicts.",
                              );
                              return;
                            }
                            const existing =
                              cartRef.current?.data?.searchCriteria;
                            const criteria = guestCart.criteria || {};
                            const rooms = guestCart.items.filter(
                              (item) => item.type === "ROOM_TYPE",
                            );
                            const trips = guestCart.items.filter(
                              (item) => item.type === "TRIP_DEPARTURE",
                            );
                            const flights = guestCart.items.filter(
                              (item) => item.type === "FLIGHT_OFFER",
                            );
                            const visas = guestCart.items.filter(
                              (item) => item.type === "VISA",
                            );
                            if (visas.length > 1) {
                              setCartError(
                                isArabic
                                  ? "لا يمكن حجز أكثر من تأشيرة حتى يتوفر ربط المسافرين لكل تأشيرة."
                                  : "Multiple visas cannot be booked until traveler assignments are supported.",
                              );
                              return;
                            }
                            const savedVisas = readCartSelections(
                              cartRef.current,
                            ).items.filter(
                              (item) =>
                                String(
                                  item.type || item.category || "",
                                ).toLowerCase() === "visa",
                            );
                            const existingFlightOfferId =
                              cartRef.current?.trip?.external?.offerId;
                            if (visas.length && !visaCartTestEnabled) {
                              setCartError(isArabic ? "إضافة التأشيرة إلى المسودة غير متاحة حاليًا؛ احتُفظ بالاختيار المؤقت." : "Visa admission to the draft is currently unavailable; the temporary selection was retained.");
                              return;
                            }
                            if (
                              guestCart.items.some(
                                (item) =>
                                  ![
                                    undefined,
                                    "EXTRA_SERVICE",
                                    "ROOM_TYPE",
                                    "TRIP_DEPARTURE",
                                    "FLIGHT_OFFER",
                                    ...(visaCartTestEnabled ? ["VISA"] : []),
                                  ].includes(item.type),
                              ) ||
                              rooms.length > 1 ||
                              trips.length > 1 ||
                              flights.length > 1 ||
                              visas.length > 1 ||
                              (visas.length &&
                                savedVisas.some(
                                  (item) =>
                                    String(item.productId || item.refId) !==
                                    String(visas[0].productId),
                                )) ||
                              rooms.some((item) => !item.hotel) ||
                              trips.some((item) => !item.tripId) ||
                              flights.some(
                                (item) =>
                                  !item.offerId ||
                                  !item.expected ||
                                  typeof item.expected !== "object",
                              ) ||
                              (rooms.length &&
                                cartRef.current?.hotel?.roomTypeId) ||
                              (trips.length &&
                                (cartRef.current?.trip?.departureId ||
                                  existingFlightOfferId)) ||
                              (flights.length &&
                                (trips.length ||
                                  cartRef.current?.trip?.departureId ||
                                  (existingFlightOfferId &&
                                    String(existingFlightOfferId) !==
                                      String(flights[0].offerId))))
                            ) {
                              setCartError(
                                isArabic
                                  ? "تتعارض اختيارات الفندق أو الرحلة مع المسودة، أو تحتوي السلة خدمة غير مدعومة."
                                  : "The hotel or trip conflicts with the draft, or the cart contains an unsupported service.",
                              );
                              return;
                            }
                            if (
                              cartRef.current &&
                              (Number(existing?.travelersCount || 1) !==
                                Number(criteria.travelersCount || 1) ||
                                (guestCart.items.some(
                                  (item) => item.type !== "FLIGHT_OFFER",
                                ) &&
                                  (String(existing?.startDate || "") !==
                                    String(criteria.startDate || "") ||
                                    String(existing?.endDate || "") !==
                                      String(criteria.endDate || ""))))
                            ) {
                              setCartError(
                                isArabic
                                  ? "تختلف تواريخ السلتين أو عدد المسافرين؛ راجعها قبل الدمج."
                                  : "Cart dates or traveler counts differ; review them before merging.",
                              );
                              return;
                            }
                            if (
                              !cartRef.current &&
                              (Number(formData.travelersCount || 1) !==
                                Number(criteria.travelersCount || 1) ||
                                (guestCart.items.some(
                                  (item) => item.type !== "FLIGHT_OFFER",
                                ) &&
                                  (String(formData.startDate || "") !==
                                    String(criteria.startDate || "") ||
                                    String(formData.endDate || "") !==
                                      String(criteria.endDate || ""))))
                            ) {
                              setCartError(
                                isArabic
                                  ? "اضبط التواريخ وعدد المسافرين لتطابق سلة الزائر قبل الدمج."
                                  : "Match the dates and traveler count to the guest cart before merging.",
                              );
                              return;
                            }
                            const merged = [...cartItems];
                            guestCart.items
                              .filter(
                                (item) =>
                                  !item.type ||
                                  item.type === "EXTRA_SERVICE" ||
                                  (visaCartTestEnabled &&
                                    item.type === "VISA" &&
                                    !savedVisas.length),
                              )
                              .forEach((item) => {
                                if (
                                  !merged.some(
                                    (entry) =>
                                      (entry.type === "VISA") ===
                                        (item.type === "VISA") &&
                                      String(getProductSelectionId(entry)) ===
                                        String(item.productId),
                                  )
                                )
                                  merged.push(item);
                              });
                            const additional = [
                              ...rooms.map((item) => ({
                                type: item.type,
                                productId: item.productId,
                                hotel: item.hotel,
                              })),
                              ...trips.map((item) => ({
                                type: item.type,
                                productId: item.productId,
                                tripId: item.tripId,
                              })),
                              ...flights.map((item) => ({
                                type: item.type,
                                offerId: item.offerId,
                                expected: item.expected,
                              })),
                            ];
                            if (await saveCart(merged, additional)) {
                              const key = `travel.guest-cart.${mergeOwner}`;
                              try {
                                const latest = JSON.parse(sessionStorage.getItem(key) || "{}");
                                if (JSON.stringify({ items: latest.items || [], criteria: latest.criteria || {} }) === guestSnapshot) {
                                  sessionStorage.removeItem(key);
                                  if (String(cartOwnerRef.current) === mergeOwner) setGuestCart({ owner: mergeOwner, items: [], criteria: {} });
                                } else {
                                  setCartError(isArabic ? "تغيرت السلة المؤقتة أثناء الحفظ؛ راجعها قبل المتابعة." : "The temporary cart changed while saving; review it before continuing.");
                                }
                              } catch (_) {
                                setCartError(isArabic ? "تعذر التحقق من السلة المؤقتة؛ لم تُحذف بياناتها." : "Unable to verify the temporary cart; its data was retained.");
                              }
                            }

  }


  async function handleContinue() {
    if (isExtraCart) {
      if (!userId && guestCart.items.length) {
        navigate(`/authpage?returnTo=${encodeURIComponent("/cart")}`);
        return;
      }
      if (userId && guestCart.items.length) {
        setCartError(
          isArabic
            ? "ادمج سلة الزائر قبل متابعة الحجز."
            : "Merge your guest cart before continuing to booking.",
        );
        return;
      }
      if (
        cartRef.current?._id &&
        !cartBusy &&
        !cartUnavailable &&
        !readCartSelections(cartRef.current).conflict
      )
        navigate(`/booking/draft/${cartRef.current._id}/details`);
      return;
    }
    if (!userId && (isTrip || isAccommodation) && guestCart.items.length) {
      navigate(`/authpage?returnTo=${encodeURIComponent("/cart")}`);
      return;
    }
    if (!userId) {
      setValidationError(
        isArabic
          ? "إضافة هذه الخدمة إلى سلة الزائر غير مدعومة حاليًا؛ الخدمات الإضافية فقط متاحة."
          : "This service cannot currently be added to the guest cart; only extra services are supported.",
      );
      return;
    }
    if ((isTrip || isAccommodation) && (tripCartLoading || tripCartError))
      return;
    if ((isTrip || isAccommodation) && restoredTripCart?._id && !cartBusy) {
      navigate(`/booking/draft/${restoredTripCart._id}/details`);
      return;
    }
    if (!validateSelection()) return;
    let createdCartId = "";
    try {
      let cartId =
        (isAccommodation || isTrip) &&
        (editingDraftId ||
          (cartStorageKey && sessionStorage.getItem(cartStorageKey)));
      if (isTrip && !cartId) {
        const created = await apiCreateDraftBooking({});
        cartId = created.data?._id;
        if (!cartId)
          throw new Error(
            isArabic ? "تعذر إنشاء المسودة." : "Unable to create the draft.",
          );
        createdCartId = cartId;
        if (cartStorageKey)
          sessionStorage.setItem(`${cartStorageKey}.pending`, cartId);
      }
      if (cartId) {
        const current = (await apiGetDraftBookingById(cartId)).data;
        const savedSelections = readCartSelections(current);
        if (savedSelections.conflict) {
          setValidationError(
            isArabic
              ? "تتعارض بيانات السلة المحفوظة؛ لا يمكن تعديلها حتى معالجة التعارض."
              : "The saved cart data conflicts; it cannot be modified until the conflict is resolved.",
          );
          return;
        }
        const payload = buildDraftUpdatePayload({
          packageType: "SERVICE",
          serviceType: service.serviceType,
        });
        const room = payload.hotel;
        const trip = payload.trip;
        if (
          isTrip &&
          (!trip?.tripId ||
            !trip?.departureId ||
            String(trip.source || "").toUpperCase() === "API")
        ) {
          setValidationError(
            isArabic
              ? "اختر رحلة يدوية متاحة؛ الرحلات الخارجية غير مدعومة."
              : "Select an available manual trip; external trips are not supported.",
          );
          return;
        }
        if (
          isTrip &&
          (current.trip?.external?.offerId ||
            (current.trip?.departureId &&
              String(current.trip.departureId) !== String(trip.departureId)))
        ) {
          setValidationError(
            isArabic
              ? "تحتوي السلة على رحلة أخرى؛ لا يمكن جمعها مع هذه الرحلة."
              : "The cart already contains a different trip; it cannot be combined with this trip.",
          );
          return;
        }
        if (
          isAccommodation &&
          current.hotel?.roomTypeId &&
          String(current.hotel.roomTypeId) !== String(room.roomTypeId)
        ) {
          setValidationError(
            isArabic
              ? "تحتوي السلة على غرفة أخرى؛ لا يمكن إضافة فندق ثانٍ."
              : "The cart already contains another room; a second hotel cannot be added.",
          );
          return;
        }
        const items = savedSelections.items
          .filter((item) =>
            ["extras", "extraservice", "extraservices"].includes(
              String(item.category || item.type || "")
                .replace(/[^a-z]/gi, "")
                .toLowerCase(),
            ),
          )
          .map((item) => ({
            type: "EXTRA_SERVICE",
            productId: String(
              item.productId || item.refId || getProductSelectionId(item),
            ),
          }));
        const criteria = current.data?.searchCriteria || {};
        const selected = isTrip
          ? {
              type: "TRIP_DEPARTURE",
              productId: trip.departureId,
              tripId: trip.tripId,
            }
          : { type: "ROOM_TYPE", productId: room.roomTypeId, hotel: room };
        await synchronizeCartMutation(cartId, () =>
          apiUpdateDraftCart(cartId, {
            expectedVersion: current.__v,
            items: [...items, selected],
            travelersCount: Number(
              criteria.travelersCount || formData.travelersCount,
            ),
            startDate:
              criteria.startDate ||
              (isAccommodation ? room?.checkIn : "") ||
              formData.startDate ||
              null,
            endDate:
              criteria.endDate ||
              (isAccommodation ? room?.checkOut : "") ||
              formData.endDate ||
              null,
          }),
        );
        if (createdCartId && cartStorageKey) {
          sessionStorage.setItem(cartStorageKey, createdCartId);
          sessionStorage.removeItem(`${cartStorageKey}.pending`);
        }
        navigate(`/booking/draft/${cartId}/details`);
        return;
      }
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
      if (createdCartId && cartStorageKey) {
        sessionStorage.setItem(cartStorageKey, createdCartId);
        sessionStorage.removeItem(`${cartStorageKey}.pending`);
      }
      if (error?.response?.data?.code === "DRAFT_CONCURRENT_UPDATE") {
        const cartId =
          editingDraftId ||
          (cartStorageKey && sessionStorage.getItem(cartStorageKey));
        if (cartId) {
          try {
            await refreshCart(cartId);
          } catch (_) {
            setValidationError(
              isArabic
                ? "تعذر تحديث السلة؛ أعد تحميلها قبل المحاولة."
                : "Unable to refresh the cart; reload it before retrying.",
            );
            return;
          }
        }
      }
      setValidationError(
        ((isAccommodation || isTrip) && error?.response?.data?.code
          ? cartMessage(error)
          : error?.message) ||
          (isArabic ? "تعذر بدء الحجز." : "Unable to start booking."),
      );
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
  const savedCart = readCartSelections(cartDraft);
  const cartItems = (userId ? savedCart.items : guestCart.items)
    .filter((item) =>
      ["extras", "extraservice", "extraservices"].includes(
        String(item.category || item.type || (!userId ? "extras" : ""))
          .replace(/[^a-z]/gi, "")
          .toLowerCase(),
      ),
    )
    .map((item) => ({
      ...item,
      ...(availableProducts?.extraServices || []).find(
        (product) =>
          String(getProductSelectionId(product)) ===
          String(getProductSelectionId(item)),
      ),
      productId: item.productId || item.refId || getProductSelectionId(item),
      category: "extraServices",
    }));
  const summaryDraft = cartDraft;
  const hasUnifiedCartSelection = userId
    ? Boolean(
        cartItems.length ||
        savedCart.items.some((item) =>
          /visa/i.test(item.type || item.category || ""),
        ) ||
        cartDraft?.hotel?.roomTypeId ||
        cartDraft?.trip?.departureId ||
        cartDraft?.trip?.external?.offerId,
      )
    : guestCart.items.length > 0;
  const cartCriteria = cartDraft?.data?.searchCriteria || {};
  const savedRows = userId
    ? [
        ...(cartDraft?.hotel?.roomTypeId
          ? [
              {
                type: "ROOM_TYPE",
                id: cartDraft.hotel.roomTypeId,
                name:
                  cartDraft.hotel[
                    isArabic ? "roomTypeNameAr" : "roomTypeNameEn"
                  ] ||
                  cartDraft.hotel.roomType ||
                  (isArabic ? "فندق" : "Hotel"),
                details: `${cartDraft.hotel.checkIn || "—"} – ${cartDraft.hotel.checkOut || "—"}`,
              },
            ]
          : []),
        ...(cartDraft?.trip?.departureId && !cartDraft.trip.external
          ? [
              {
                type: "TRIP_DEPARTURE",
                id: cartDraft.trip.departureId,
                name:
                  cartDraft.trip[isArabic ? "nameAr" : "nameEn"] ||
                  (isArabic ? "رحلة" : "Trip"),
              },
            ]
          : []),
        ...(cartDraft?.trip?.external?.offerId
          ? [
              {
                type: "EXTERNAL_FLIGHT",
                id: cartDraft.trip.external.offerId,
                name: isArabic ? "عرض الطيران" : "Flight offer",
                details: cartDraft.trip.external.offerId,
              },
            ]
          : []),
        ...savedCart.items
          .filter((item) => /visa/i.test(item.type || item.category || ""))
          .map((item) => ({
            type: "VISA",
            id: item.productId || item.refId,
            name:
              item[isArabic ? "nameAr" : "nameEn"] ||
              (isArabic ? "تأشيرة" : "Visa"),
          })),
        ...cartItems.map((item) => ({
          type: "EXTRA_SERVICE",
          id: item.productId,
          name:
            item[isArabic ? "nameAr" : "nameEn"] ||
            (isArabic ? "خدمة إضافية" : "Extra service"),
          item,
        })),
      ]
    : [];
  const cartSettingsDirty = Boolean(
    cartDraft &&
    (Number(cartCriteria.travelersCount || 1) !==
      Number(formData.travelersCount) ||
      String(cartCriteria.startDate || "") !==
        String(formData.startDate || "") ||
      String(cartCriteria.endDate || "") !== String(formData.endDate || "")),
  );
  const visibleProducts = isTrip
    ? products.filter(
        (product) =>
          String(product.source || product.raw?.source || "").toUpperCase() !==
            "API" &&
          !tripCartLoading &&
          !tripCartError &&
          (!selectedProductsList.length || (!userId && searchParams.get("replaceGuest") === "TRIP_DEPARTURE" && searchParams.get("replaceId")) ||
            selectedProductsList.some(
              (item) =>
                String(getProductSelectionId(item)) ===
                String(getProductSelectionId(product)),
            )),
      )
    : products;

  return (
    <PublicPageLayout containerClassName="!w-full !max-w-none">
      <PageHeader
        eyebrowAr="الخدمات"
        eyebrowEn="Services"
        titleAr={cartOnly ? "إدارة السلة" : service.titleAr}
        titleEn={cartOnly ? "Manage cart" : service.titleEn}
        subtitleAr={
          cartOnly
            ? "راجع الخدمات المختارة قبل متابعة الحجز."
            : service.subtitleAr
        }
        subtitleEn={
          cartOnly
            ? "Review your selected services before booking."
            : service.subtitleEn
        }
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
        {cartOnly && pendingGuestKeys.length > 0 && (
          <div role="status" className="mb-4 rounded-xl border border-line p-4">
            <p>
              {isArabic
                ? "توجد سلات ضيف محفوظة أخرى. يمكنك فتح إحداها دون حذف السلة الحالية."
                : "Other guest carts are saved. Open one without deleting the current cart."}
            </p>
            {pendingGuestKeys.map((key, index) => (
              <PublicButton
                key={key}
                variant="secondary"
                onClick={() => {
                  try {
                    const incoming = sessionStorage.getItem(key);
                    const parsed = JSON.parse(incoming);
                    if (!Array.isArray(parsed?.items))
                      throw new Error("invalid");
                    const currentKey = `travel.guest-cart.${userId}`;
                    const current = sessionStorage.getItem(currentKey);
                    if (current) {
                      let suffix = 1;
                      let backupKey = `${currentKey}.pending.${suffix}`;
                      while (sessionStorage.getItem(backupKey))
                        backupKey = `${currentKey}.pending.${++suffix}`;
                      sessionStorage.setItem(backupKey, current);
                    }
                    sessionStorage.setItem(currentKey, incoming);
                    sessionStorage.removeItem(key);
                    setGuestCart({
                      owner: String(userId),
                      items: parsed.items,
                      criteria: parsed.criteria || {},
                    });
                    setCartError("");
                  } catch (_) {
                    setCartError(
                      isArabic
                        ? "تعذر استعادة السلة؛ لم تُحذف بياناتها."
                        : "Unable to restore this cart; its data was not deleted.",
                    );
                  }
                }}
              >
                {isArabic
                  ? `فتح السلة المحفوظة ${index + 1}`
                  : `Open saved cart ${index + 1}`}
              </PublicButton>
            ))}
          </div>
        )}
        <ErrorOverlay show={Boolean(submitError)} message={submitError} />
        <ErrorOverlay
          show={!cartOnly && Boolean(productsError)}
          message={productsError}
        />
        <ErrorOverlay
          show={Boolean(validationError)}
          message={validationError}
        />
        {isExtraCart && savedCart.conflict && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-red-50 p-3 text-red-800"
          >
            {isArabic
              ? "تتعارض بيانات السلة المحفوظة؛ لا يمكن تعديلها حتى معالجة التعارض."
              : "The saved cart data conflicts; it cannot be modified until the conflict is resolved."}
          </div>
        )}
        {isExtraCart && cartError && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-red-50 p-3 text-red-800"
          >
            {cartError}
          </div>
        )}
        {isAccommodation && tripCartError && (
          <div
            role="alert"
            className="mb-4 rounded-xl bg-red-50 p-3 text-red-800"
          >
            {isArabic
              ? "تعذر استعادة السلة والتحقق من السعر والتوافر. أعد تحميل الصفحة."
              : "Unable to restore the cart and verify price and availability. Reload the page."}
          </div>
        )}

        {/* RTL: filters on the right, results in the middle, selections on the left.
            EntityFilter remains unchanged in all other pages. */}
        <div
          className={
            cartOnly
              ? "min-w-0"
              : "grid min-w-0 grid-cols-1 items-start gap-2 xl:grid-cols-[minmax(0,15.5rem)_minmax(0,1fr)_minmax(0,16.5rem)] 2xl:gap-6"
          }
        >
          {!cartOnly && (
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
          )}

          {!cartOnly && (
            <section
              className="min-w-0 space-y-5"
              aria-label={isArabic ? "نتائج الخدمات" : "Service results"}
            >
              {isAccommodation && stayNights > 0 && (
                <p
                  className="text-sm font-medium text-emerald-700"
                  role="status"
                >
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
                      ? "تدعم السلة رحلة يدوية واحدة فقط؛ الرحلات الخارجية غير متاحة للإضافة."
                      : "The cart supports one manual trip only; external trips cannot be added."}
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
                      selectedItems={selectedProductsList}
                      onSelect={handleAddItem}
                      onRemove={handleRemoveItem}
                      isArabic={isArabic}
                      optionLabels={isArabic ? HOTEL_OPTION_LABELS : undefined}
                      canSelect={
                        hasCompleteDates &&
                        hasValidDates &&
                        !tripCartLoading &&
                        !tripCartError &&
                        !cartBusy
                      }
                    />
                  ) : (
                    <ProductCategoryPanel
                      category={category}
                      products={visibleProducts}
                      selectedItems={
                        isExtraCart
                          ? cartItems
                          : isVisa
                            ? guestCart.items.filter(
                                (entry) => entry.type === "VISA",
                              )
                            : selectedProductsList
                      }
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
          )}

          {/* Shared selection summary for all public service categories. */}
          <aside
            className={cartOnly ? "min-w-0" : "min-w-0 xl:sticky xl:top-24"}
            aria-label={isArabic ? "الخدمات المختارة" : "Selected services"}
          >
            {isTrip && (tripCartLoading || tripCartError) ? (
              <p role="status">
                {tripCartError
                  ? isArabic
                    ? "تعذر استعادة السلة. أعد تحميل الصفحة."
                    : "Unable to restore the cart. Reload the page."
                  : isArabic
                    ? "جاري استعادة السلة..."
                    : "Restoring cart..."}
              </p>
            ) : (isTrip && restoredTripCart?.trip?.departureId) ||
              (isAccommodation && restoredTripCart?.hotel?.roomTypeId) ? (
              <DraftBookingSummaryCard
                title={isArabic ? "السلة المحفوظة" : "Saved cart"}
                isArabic={isArabic}
                draftBooking={restoredTripCart}
                pricing={restoredTripCart.pricing}
                showPricingLines={false}
                primaryAction={{
                  label: isArabic ? "متابعة الحجز" : "Continue booking",
                  onClick: () =>
                    navigate(`/booking/draft/${restoredTripCart._id}/details`),
                }}
              >
                <PublicButton
                  onClick={() =>
                    navigate(`/cart?draftId=${restoredTripCart._id}`)
                  }
                >
                  {isArabic ? "عرض وإدارة السلة" : "View and manage cart"}
                </PublicButton>
              </DraftBookingSummaryCard>
            ) : cartOnly ? (
              <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
                <section
                  aria-label={
                    isArabic ? "المنتجات المختارة" : "Selected products"
                  }
                  className="min-w-0 space-y-3"
                >
                  {cartOnly && guestCart.items.length > 0 && (
                    <>
                      {guestCart.items.map((item) => (
                        <div
                          key={`${item.type || "EXTRA_SERVICE"}-${item.productId}`}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5"
                        >
                          <span>
                            {item.type === "ROOM_TYPE"
                              ? isArabic
                                ? "فندق: "
                                : "Hotel: "
                              : item.type === "TRIP_DEPARTURE"
                                ? isArabic
                                  ? "رحلة: "
                                  : "Trip: "
                                : item.type === "FLIGHT_OFFER"
                                  ? isArabic
                                    ? "رحلة جوية: "
                                    : "Flight: "
                                  : ""}
                            {item[isArabic ? "nameAr" : "nameEn"] ||
                              item.route ||
                              item.productId ||
                              item.offerId}
                            {item.hotel &&
                              ` (${item.hotel.checkIn} – ${item.hotel.checkOut})`}
                          </span>
                          <span className="text-sm text-content-muted">
                            {isArabic
                              ? "بانتظار التأكيد؛ يتحقق الخادم من الكمية والسعر"
                              : "Awaiting confirmation; quantity and price are verified by the server"}
                          </span>
                          <span className="flex gap-2">
                            <ActionButton
                              action="edit"
                              tooltip={
                                isArabic ? "تعديل الخدمة" : "Edit service"
                              }
                              onClick={() => {
                                const target = {
                                    ROOM_TYPE: "/services/hotels",
                                    TRIP_DEPARTURE: "/services/trips",
                                    FLIGHT_OFFER: "/services/flights",
                                    VISA: "/services/visas",
                                  }[item.type] || "/services/extras";
                                const params = !userId && ["ROOM_TYPE", "TRIP_DEPARTURE"].includes(item.type) ? `?${new URLSearchParams({ replaceGuest: item.type, replaceId: String(item.productId) })}` : "";
                                navigate(`${target}${params}`);
                              }}
                            />
                            <ActionButton
                              action="delete"
                              tooltip={
                                isArabic ? "حذف الخدمة" : "Remove guest service"
                              }
                              onClick={() => setRemoveGuestItem(item)}
                            />
                          </span>
                        </div>
                      ))}
                      <p>
                        {isArabic
                          ? "يُحدد السعر النهائي من النظام بعد تسجيل الدخول."
                          : "Final pricing is determined by the server after sign-in."}
                      </p>
                      <p>
                        {isArabic ? "عدد المسافرين" : "Travelers"}:{" "}
                        {guestCart.criteria?.travelersCount || 1} ·{" "}
                        {guestCart.criteria?.startDate || "—"} –{" "}
                        {guestCart.criteria?.endDate || "—"}
                      </p>
                      {userId && isExtraCart && <p role="status">{isArabic ? "تُراجع الاختيارات المؤقتة لدمجها تلقائيًا عند السماح بذلك." : "Temporary selections are reviewed for automatic merge when allowed."}</p>}
                      {userId && cartError && <PublicButton variant="secondary" disabled={cartBusy || cartUnavailable} onClick={() => { void mergeGuestCart(); }}>{isArabic ? "إعادة محاولة حفظ الاختيارات" : "Retry saving selections"}</PublicButton>}
                      {!cartOnly && (!userId || !isExtraCart) && (
                        <PublicButton
                          variant="secondary"
                          onClick={() => navigate("/cart")}
                        >
                          {isArabic
                            ? "عرض السلة ومتابعة التسوق"
                            : "View cart and continue shopping"}
                        </PublicButton>
                      )}
                    </>
                  )}
                  {cartBusy && (
                    <p role="status">
                      {isArabic ? "جارٍ تحديث السلة..." : "Updating cart..."}
                    </p>
                  )}
                  {!cartBusy &&
                    !savedRows.length &&
                    !guestCart.items.length && (
                      <div className="rounded-2xl border border-line bg-white p-8 text-center">
                        {isArabic ? "السلة فارغة." : "Your cart is empty."}
                      </div>
                    )}
                  {savedRows.map((row, index) => {
                    const lines = cartDraft?.pricing?.lines || [];
                    const sameType = lines.filter(
                      (line) => line.sourceType === row.type,
                    );
                    const line =
                      sameType.find(
                        (entry) => String(entry.sourceId) === String(row.id),
                      ) || null;
                    const money = (value) =>
                      value == null ? "—" : `${value} ${line?.currency || ""}`;
                    const editPath = {
                      ROOM_TYPE: "/services/hotels",
                      TRIP_DEPARTURE: "/services/trips",
                      EXTERNAL_FLIGHT: "/services/flights",
                      VISA: "/services/visas",
                      EXTRA_SERVICE: "/services/extras",
                    }[row.type];
                    return (
                      <article
                        key={`${row.type}-${row.id || index}`}
                        className="rounded-2xl border border-line bg-white p-4 shadow-sm sm:p-5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="break-words font-bold">
                              {row.name}
                            </h3>
                            <p className="text-sm text-content-muted">
                              {row.details ||
                                (isArabic
                                  ? "التفاصيل في الحجز المحفوظ"
                                  : "Details in the saved draft")}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <ActionButton
                              action="edit"
                              tooltip={
                                isArabic ? "تعديل الخدمة" : "Edit service"
                              }
                              disabled={cartBusy || savedCart.conflict}
                              onClick={() =>
                                navigate(`${editPath}?draftId=${cartDraft._id}`)
                              }
                            />
                            <ActionButton
                              action="delete"
                              tooltip={
                                isArabic ? "حذف الخدمة" : "Remove service"
                              }
                              disabled={cartBusy || savedCart.conflict}
                              onClick={() => setRemoveCartItem(row)}
                            />
                          </div>
                        </div>
                        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                          <div>
                            <dt>{isArabic ? "الكمية" : "Quantity"}</dt>
                            <dd>{line?.quantity ?? "—"}</dd>
                          </div>
                          <div>
                            <dt>{isArabic ? "سعر الوحدة" : "Unit price"}</dt>
                            <dd>{money(line?.unitPrice)}</dd>
                          </div>
                          <div>
                            <dt>{isArabic ? "الضريبة" : "Tax"}</dt>
                            <dd>{money(line?.tax?.amount)}</dd>
                          </div>
                          <div>
                            <dt>
                              {isArabic ? "خصم الخدمة" : "Service discount"}
                            </dt>
                            <dd>{money(line?.adminDiscount?.amount)}</dd>
                          </div>
                          <div>
                            <dt>
                              {isArabic ? "الخصم الإداري" : "Admin discount"}
                            </dt>
                            <dd>{money(line?.draftAdminDiscountAmount)}</dd>
                          </div>
                          <div>
                            <dt>
                              {isArabic ? "خصم الكوبون" : "Coupon discount"}
                            </dt>
                            <dd>{money(line?.couponDiscountAmount)}</dd>
                          </div>
                          <div>
                            <dt>{isArabic ? "الإجمالي" : "Total"}</dt>
                            <dd className="font-bold">{money(line?.total)}</dd>
                          </div>
                        </dl>
                      </article>
                    );
                  })}
                  {cartDraft && <div className="rounded-2xl border border-line bg-white p-4">
                    <h3 className="font-bold">{isArabic ? "تفاصيل الحجز" : "Booking details"}</h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      {[["travelersCount", isArabic ? "المسافرون" : "Travelers", "number"], ["startDate", isArabic ? "تاريخ البداية" : "Start date", "date"], ["endDate", isArabic ? "تاريخ النهاية" : "End date", "date"]].map(([field, label, type]) => <label key={field} className="text-sm">{label}<input className="mt-1 w-full rounded-lg border border-slate-300 p-2" type={type} min={type === "number" ? 1 : undefined} value={formData[field] || ""} onChange={(event) => handleFormChange(field, event.target.value)} /></label>)}
                    </div>
                    {cartSettingsDirty && <PublicButton className="mt-3" disabled={cartBusy || savedCart.conflict} loading={cartBusy} onClick={() => saveCart(cartItems)}>{isArabic ? "حفظ وإعادة التحقق من السعر" : "Save and recheck price"}</PublicButton>}
                  </div>}
                </section>
                <DraftBookingSummaryCard
                  title={isArabic ? "الملخص المالي" : "Order summary"}
                  isArabic={isArabic}
                  draftBooking={summaryDraft}
                  pricing={cartDraft?.pricing}
                  showPricingLines={false}
                  primaryAction={{
                    label: userId
                      ? isArabic
                        ? "متابعة الحجز"
                        : "Continue booking"
                      : isArabic
                        ? "تسجيل الدخول للمتابعة"
                        : "Sign in to continue",
                    onClick: handleContinue,
                    disabled:
                      cartBusy ||
                      cartUnavailable ||
                      savedCart.conflict ||
                      cartSettingsDirty ||
                      !hasUnifiedCartSelection,
                  }}
                  secondaryAction={{
                    label: isArabic ? "متابعة التسوق" : "Continue shopping",
                    variant: "secondary",
                    onClick: () => navigate("/services"),
                  }}
                >
                  {cartDraft?.paymentCurrencyQuote && (
                    <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm">
                      <strong>
                        {isArabic ? "عرض عملة الدفع" : "Payment currency quote"}
                      </strong>
                      <p>
                        {isArabic ? "الإجمالي المثبت" : "Quoted total"}:{" "}
                        {Number.isSafeInteger(
                          Number(
                            cartDraft.paymentCurrencyQuote.totalMinorUnits,
                          ),
                        ) &&
                        cartDraft.paymentCurrencyQuote.totalMinorUnits != null
                          ? (
                              Number(
                                cartDraft.paymentCurrencyQuote.totalMinorUnits,
                              ) / 100
                            ).toFixed(2)
                          : "—"}{" "}
                        {cartDraft.paymentCurrencyQuote.paymentCurrency}
                      </p>
                      {(cartDraft.paymentCurrencyQuote.conversions || []).map(
                        (conversion) => (
                          <p
                            key={`${conversion.fromCurrency}-${conversion.toCurrency}`}
                          >
                            {conversion.sourceTotal} {conversion.fromCurrency} →{" "}
                            {conversion.convertedMinorUnits != null &&
                            Number.isSafeInteger(
                              Number(conversion.convertedMinorUnits),
                            )
                              ? (
                                  Number(conversion.convertedMinorUnits) / 100
                                ).toFixed(2)
                              : "—"}{" "}
                            {conversion.toCurrency} ·{" "}
                            {isArabic ? "سعر الصرف" : "Rate"}: {conversion.rate}
                          </p>
                        ),
                      )}
                      <p>
                        {isArabic ? "صالح حتى" : "Valid until"}:{" "}
                        {cartDraft.paymentCurrencyQuote.validUntil
                          ? new Date(
                              cartDraft.paymentCurrencyQuote.validUntil,
                            ).toLocaleString(isArabic ? "ar" : "en")
                          : "—"}
                      </p>
                      {(!cartDraft.paymentCurrencyQuote.acceptedAt ||
                        !cartDraft.paymentCurrencyQuote.validUntil ||
                        new Date(cartDraft.paymentCurrencyQuote.validUntil) <=
                          new Date() ||
                        cartDraft.paymentCurrencyQuote.draftVersion !==
                          cartDraft.__v) && (
                        <p className="text-amber-800">
                          {isArabic
                            ? "يجب مراجعة العرض والموافقة عليه قبل الدفع."
                            : "Review and accept a valid quote before payment."}
                        </p>
                      )}
                    </div>
                  )}
                  {!cartDraft?.pricing && (
                    <p className="mt-4 text-sm">
                      {isArabic
                        ? "يحدد الخادم السعر والضريبة بعد حفظ السلة."
                        : "The server determines prices and tax after the cart is saved."}
                    </p>
                  )}
                  <DraftPriceChangeNotice
                    consent={cartDraft?.priceChangeConsent}
                    pricing={cartDraft?.pricing}
                    isArabic={isArabic}
                    busy={cartBusy || savedCart.conflict}
                    onAccept={acceptCartPrice}
                  />
                </DraftBookingSummaryCard>
              </div>
            ) : isExtraCart ? (
              <DraftBookingSummaryCard
                title={isArabic ? "السلة الموحدة" : "Unified cart"}
                isArabic={isArabic}
                draftBooking={summaryDraft}
                pricing={cartDraft?.pricing}
                showPricingLines={false}
                primaryAction={{
                  label: !userId
                    ? isArabic
                      ? "تسجيل الدخول للمتابعة"
                      : "Sign in to continue"
                    : isArabic
                      ? "متابعة إلى المراجعة"
                      : "Continue to review",
                  onClick: handleContinue,
                  disabled:
                    cartBusy ||
                    cartUnavailable ||
                    savedCart.conflict ||
                    cartSettingsDirty ||
                    !hasUnifiedCartSelection,
                }}
              >
                <PublicButton variant="secondary" onClick={() => navigate("/cart")}>
                  {isArabic ? "عرض وإدارة السلة" : "View and manage cart"}
                </PublicButton>
                {cartItems.length > 0 && (
                  <PublicButton
                    className="mt-4"
                    variant="secondary"
                    loading={cartBusy}
                    disabled={savedCart.conflict}
                    onClick={() => saveCart(cartItems)}
                  >
                    {isArabic
                      ? "حفظ العدد والتواريخ"
                      : "Save quantity and dates"}
                  </PublicButton>
                )}
                {cartSettingsDirty && (
                  <p className="mt-2 text-sm text-amber-800">
                    {isArabic
                      ? "احفظ العدد والتواريخ قبل المتابعة."
                      : "Save quantity and dates before continuing."}
                  </p>
                )}
                <DraftPriceChangeNotice
                  consent={cartDraft?.priceChangeConsent}
                  pricing={cartDraft?.pricing}
                  isArabic={isArabic}
                  busy={cartBusy || savedCart.conflict}
                  onAccept={acceptCartPrice}
                />
              </DraftBookingSummaryCard>
            ) : (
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
                    {isVisa
                      ? guestCart.items.filter((item) => item.type === "VISA")
                          .length
                      : selectedProductsList.length}
                  </span>
                </div>

                {(
                  isVisa
                    ? guestCart.items.some((item) => item.type === "VISA")
                    : hasSelectedProducts
                ) ? (
                  <div className="px-4 py-3 text-sm text-content-muted">
                    <p>{isArabic ? "الخدمات المختارة" : "Selected services"}</p>
                    <PublicButton variant="secondary" onClick={() => navigate("/cart")}>
                      {isArabic ? "عرض وإدارة السلة" : "View and manage cart"}
                    </PublicButton>
                  </div>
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
                    onClick={isVisa ? () => navigate("/cart") : handleContinue}
                    disabled={
                      submitLoading ||
                      loadingProducts ||
                      tripCartLoading ||
                      tripCartError ||
                      !(isVisa
                        ? guestCart.items.some((item) => item.type === "VISA")
                        : hasSelectedProducts)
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
            )}
          </aside>
        </div>
      </div>
      <ConfirmDialog
        show={Boolean(removeCartItem)}
        onHide={() => setRemoveCartItem(null)}
        onConfirm={async () => {
          const row = removeCartItem;
          if (!row) return;
          let saved;
          if (row.type === "EXTRA_SERVICE")
            saved = await saveCart(
              cartItems.filter(
                (item) =>
                  String(getProductSelectionId(item)) !== String(row.id),
              ),
            );
          else if (row.type === "VISA")
            saved = await saveCart(cartItems, [], [], true);
          else
            saved = await saveCart(
              cartItems,
              [],
              [row.type === "EXTERNAL_FLIGHT" ? "FLIGHT_OFFER" : row.type],
            );
          if (saved) setRemoveCartItem(null);
        }}
        loading={cartBusy}
        title={isArabic ? "حذف الخدمة" : "Remove service"}
        message={
          isArabic
            ? "سيُعاد التحقق من السعر والتوفر بعد الحذف. هل تريد المتابعة؟"
            : "Price and availability will be rechecked after removal. Continue?"
        }
        confirmText={isArabic ? "حذف" : "Remove"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />
      <ConfirmDialog
        show={Boolean(removeGuestItem)}
        onHide={() => setRemoveGuestItem(null)}
        onConfirm={() => {
          const next = {
            ...guestCart,
            items: guestCart.items.filter((entry) => entry !== removeGuestItem),
          };
          sessionStorage.setItem(
            userId ? `travel.guest-cart.${userId}` : "travel.guest-cart",
            JSON.stringify(next),
          );
          setGuestCart(next);
          setRemoveGuestItem(null);
        }}
        title={
          isArabic ? "حذف الاختيار من سلة الضيف" : "Remove guest cart selection"
        }
        message={
          isArabic
            ? "سيبقى الحجز المحفوظ كما هو. هل تريد حذف هذا الاختيار من سلة الضيف؟"
            : "The saved draft will not change. Remove this selection from the guest cart?"
        }
        confirmText={isArabic ? "حذف الاختيار" : "Remove selection"}
        cancelText={isArabic ? "إبقاء الاختيار" : "Keep selection"}
      />
    </PublicPageLayout>
  );
}

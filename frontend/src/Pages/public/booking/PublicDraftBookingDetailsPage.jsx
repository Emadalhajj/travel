import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  resumePublicDraftBooking,
  fetchPublicDraftBookingById,
  cancelPublicDraftBooking,
  selectPublicBookingSubmitLoading,
  selectPublicDraftBooking,
  selectPublicDraftError,
  selectPublicDraftLoading,
} from "../../../redux/public/bookingSlice";

import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";

import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";

import BookingProgressTimeline, {
  bookingSteps,
  customPackageSteps,
  formatBookingStepLabel,
  normalizeBookingStep,
} from "../../../Components/shared/booking/BookingProgressTimeline";
import TravelerReviewCard from "../../../Components/shared/booking/TravelerReviewCard";
import HostReviewCard from "../../../Components/shared/booking/HostReviewCard";

import DraftBookingInfoCard from "../../../Components/shared/draft-bookings/DraftBookingInfoCard";
import DraftBookingSummaryCard, { DraftPriceChangeNotice } from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";
import { apiAcceptDraftPriceChange, apiGetAvailablePaymentCurrencies, apiCreatePaymentCurrencyQuote, apiAcceptPaymentCurrencyQuote } from "../../../services/api/public/bookingApi";

import StatusBadge from "../../../Components/shared/common/StatusBadge";
import { getNationalityLabel } from "../../../Utils/nationality";
import { calculateInclusiveDays, formatDate } from "../../../Utils/dateUtils";
import { formatPrice } from "../../../Utils/roundPrice";

import {
  calculateBookingPricing,
  getProgramUnitPrice,
} from "../../../Components/shared/booking-wizard/bookingPricing";
import {
  getBookingRequirements,
  isRequirementRequired,
  isRequirementVisible,
} from "../../../config/public-booking/bookingRequirements";

export default function PublicDraftBookingDetailsPage() {
  const { draftId } = useParams();

  const dispatch = useDispatch();
  const navigate = useNavigate();

  const { t, i18n } = useTranslation();
  const isArabic = i18n.language === "ar";

  const serviceLabels = {
    FLIGHT: { ar: "الرحلة", en: "Flight" },
    HOTEL: { ar: "السكن", en: "Accommodation" },
    ACCOMMODATION: { ar: "السكن", en: "Accommodation" },
    TRANSPORT: { ar: "النقل", en: "Transport" },
    VISA: { ar: "التأشيرة", en: "Visa" },
    ZIYARAT: { ar: "الزيارة", en: "Ziyarat" },
    EXTRA_SERVICE: { ar: "الخدمة الإضافية", en: "Extra Service" },
  };

  const draftBooking = useSelector(selectPublicDraftBooking);
  const userId = useSelector((state) => state.auth?.currentUser?._id || state.auth?.currentUser?.id);
  const loading = useSelector(selectPublicDraftLoading);
  const submitLoading = useSelector(selectPublicBookingSubmitLoading);
  const error = useSelector(selectPublicDraftError);

  const [localError, setLocalError] = useState("");
  const [isCancelling, setIsCancelling] = useState(false);
  const [showCancelConfirmation, setShowCancelConfirmation] = useState(false);
  const [priceChecking, setPriceChecking] = useState(true);
  const [priceCheckError, setPriceCheckError] = useState("");
  const [acceptingPrice, setAcceptingPrice] = useState(false);
  const [paymentCurrencies, setPaymentCurrencies] = useState([]);
  const [fxCheckoutEnabled, setFxCheckoutEnabled] = useState(false);
  const [selectedPaymentCurrency, setSelectedPaymentCurrency] = useState("");
  const [currencyBusy, setCurrencyBusy] = useState(false);
  const [currencyError, setCurrencyError] = useState("");
  const [currencyNow, setCurrencyNow] = useState(Date.now());

  useEffect(() => {
    let cancelled = false;
    if (!draftId || !userId || priceChecking) return undefined;
    apiGetAvailablePaymentCurrencies(draftId).then((response) => {
      if (cancelled) return;
      const data = response?.data || {};
      setFxCheckoutEnabled(data.fxCheckoutEnabled === true);
      const currencies = Array.isArray(data.currencies) ? data.currencies : [];
      setPaymentCurrencies(currencies);
      setSelectedPaymentCurrency((previous) => currencies.includes(previous) ? previous : (currencies.includes(data.defaultCurrency) ? data.defaultCurrency : (currencies[0] || "")));
    }).catch(() => { if (!cancelled) setCurrencyError(isArabic ? "تعذر تحميل عملات الدفع." : "Unable to load payment currencies."); });
    return () => { cancelled = true; };
  }, [draftId, userId, priceChecking, isArabic]);

  const paymentQuote = draftBooking?.paymentCurrencyQuote;
  useEffect(() => {
    if (!paymentQuote?.validUntil) return undefined;
    const delay = Math.max(0, new Date(paymentQuote.validUntil).getTime() - Date.now());
    const timer = setTimeout(() => setCurrencyNow(Date.now()), Math.min(delay + 1, 2147483647));
    return () => clearTimeout(timer);
  }, [paymentQuote?.validUntil]);
  const paymentQuoteValid = Boolean(paymentQuote?.validUntil && new Date(paymentQuote.validUntil).getTime() > currencyNow && paymentQuote.draftVersion === draftBooking?.__v);
  const paymentQuoteNeedsAcceptance = Boolean(paymentQuote && (!paymentQuoteValid || !paymentQuote.acceptedAt || paymentQuote.paymentCurrency !== selectedPaymentCurrency));
  const paymentQuoteNotChargeable = Boolean(!fxCheckoutEnabled && paymentQuote && ((draftBooking?.pricing?.currencyTotals?.length || 0) > 1 || paymentQuote.paymentCurrency !== draftBooking?.pricing?.currency));
  const paymentQuoteRequired = fxCheckoutEnabled && (draftBooking?.pricing?.currencyTotals?.length || 0) > 1 && !paymentQuote;

  const refreshCurrencyDraft = async () => dispatch(fetchPublicDraftBookingById(draftId)).unwrap();
  const changePaymentQuote = async (accept = false) => {
    try {
      setCurrencyBusy(true); setCurrencyError("");
      if (accept) await apiAcceptPaymentCurrencyQuote({ draftId, expectedVersion: draftBooking.__v, fingerprint: paymentQuote.fingerprint });
      else await apiCreatePaymentCurrencyQuote({ draftId, expectedVersion: draftBooking.__v, paymentCurrency: selectedPaymentCurrency });
      setCurrencyNow(Date.now());
      await refreshCurrencyDraft();
    } catch (error) {
      setCurrencyError(error?.response?.data?.message || (isArabic ? "تغيرت المسودة أو انتهى العرض؛ أعد تحميل السعر وحاول مجددًا." : "The draft changed or the quote expired; refresh and try again."));
      try { await refreshCurrencyDraft(); } catch (_) { /* Keep the original error visible. */ }
    } finally { setCurrencyBusy(false); }
  };

  /*
  =====================================================
  جلب المسودة
  =====================================================
  */

  useEffect(() => {
    let cancelled = false;
    if (draftId && userId) {
      setPriceChecking(true);
      setPriceCheckError("");
      (async () => {
        try { await dispatch(resumePublicDraftBooking(draftId)).unwrap(); }
        catch (error) {
          if (!cancelled) setPriceCheckError(error?.message || (isArabic ? "تعذر التحقق من السعر والتوافر." : "Unable to verify price and availability."));
        } finally {
          if (cancelled) return;
          setPriceChecking(false);
        }
      })();
    }
    return () => { cancelled = true; };
  }, [dispatch, draftId, isArabic, userId]);

  /*
  =====================================================
  بيانات البرنامج
  =====================================================
  */

  const selectedPackage = useMemo(() => {
    return (
      draftBooking?.data?.selectedPackage ||
      draftBooking?.program ||
      {}
    );
  }, [draftBooking]);

  const programName = useMemo(() => {
    if (!selectedPackage) return "-";

    return isArabic
      ? selectedPackage.nameAr ||
          selectedPackage.nameEn ||
          selectedPackage.name ||
          "-"
      : selectedPackage.nameEn ||
          selectedPackage.nameAr ||
          selectedPackage.name ||
          "-";
  }, [selectedPackage, isArabic]);

  const programStartDate =
    draftBooking?.program?.startDate ||
    selectedPackage?.startDate ||
    draftBooking?.data?.startDate ||
    draftBooking?.data?.searchCriteria?.startDate ||
    null;

  const programEndDate =
    draftBooking?.program?.endDate ||
    selectedPackage?.endDate ||
    draftBooking?.data?.endDate ||
    draftBooking?.data?.searchCriteria?.endDate ||
    null;

  /*
  =====================================================
  المعتمرون والخدمات
  =====================================================
  */

  const travelers = useMemo(() => {
    return Array.isArray(draftBooking?.travelers)
      ? draftBooking.travelers
      : [];
  }, [draftBooking]);

  const hosts = useMemo(() => Array.isArray(draftBooking?.hosts) ? draftBooking.hosts : [], [draftBooking]);

  const selectedProductsList = useMemo(() => {
    return (
      draftBooking?.data?.selectedProducts ||
      draftBooking?.data?.selectedProductsList ||
      draftBooking?.selectedProducts ||
      []
    );
  }, [draftBooking]);

  /*
  =====================================================
  حساب السعر

  الأولوية:
  1- القيم المحفوظة في المسودة.
  2- الحساب المحلي كخيار احتياطي.
  =====================================================
  */

  const calculatedPricing = useMemo(() => {
    return calculateBookingPricing({
      selectedPackage,
      travelers,
      selectedProducts: selectedProductsList,
      fallbackPricing: draftBooking?.pricing || {},
    });
  }, [
    selectedPackage,
    travelers,
    selectedProductsList,
    draftBooking?.pricing,
  ]);

  const pricingSummary = useMemo(() => {
    const savedPricing = draftBooking?.pricing || {};
    const isV2 = Number(savedPricing.version) === 2;

    return {
      version: Number(savedPricing.version || 0),
      subtotal: getNumberWithZeroSupport(
        savedPricing.subtotal,
        calculatedPricing?.subtotal,
      ),

      taxRate: getNumberWithZeroSupport(
        savedPricing.taxRate,
        calculatedPricing?.taxRate,
        0,
      ),

      taxAmount: getNumberWithZeroSupport(
        savedPricing.taxAmount,
        savedPricing.tax,
        calculatedPricing?.taxAmount,
        calculatedPricing?.tax,
      ),

      discount: getNumberWithZeroSupport(
        isV2 ? savedPricing.adminDiscountAmount : savedPricing.discount,
        calculatedPricing?.discount,
      ),

      couponDiscount: getNumberWithZeroSupport(
        savedPricing.couponDiscountAmount,
      ),

      total: getNumberWithZeroSupport(
        savedPricing.total,
        savedPricing.totalPrice,
        savedPricing.totalAmount,
        calculatedPricing?.totalPrice,
        calculatedPricing?.total,
      ),

      currency:
        savedPricing.currency ||
        calculatedPricing?.currency ||
        "SAR",
    };
  }, [draftBooking?.pricing, calculatedPricing]);

  /*
  =====================================================
  بيانات العميل
  =====================================================
  */

  const customerItems = [
    {
      label: t("customerName", "اسم العميل"),
      value: draftBooking?.customer?.name || "-",
    },
    {
      label: t("phone", "رقم الجوال"),
      value: draftBooking?.customer?.phone || "-",
    },
    {
      label: t("email", "البريد الإلكتروني"),
      value: draftBooking?.customer?.email || "-",
    },
    {
      label: t("nationality", "الجنسية"),
      value: getNationalityLabel(
        draftBooking?.customer?.nationality,
        isArabic,
      ),
    },
  ];

  const isExternalFlight = draftBooking?.bookingContext === "SERVICE" &&
    draftBooking?.serviceType === "FLIGHT";
  const isStandaloneService = draftBooking?.bookingContext === "SERVICE";
  const serviceType = draftBooking?.serviceType || "";
  const isAccommodation = isStandaloneService && serviceType === "ACCOMMODATION";
  const accommodationPricingPending = Boolean(
    isAccommodation && draftBooking?.data?.accommodationPricingPending,
  );
  const serviceLabel = serviceLabels[serviceType]?.[isArabic ? "ar" : "en"] ||
    (isArabic ? "الخدمة" : "Service");
  const travelerLabel = isStandaloneService
    ? (isArabic ? "المسافرون / المستفيدون" : "Travelers / Beneficiaries")
    : t("travelers", "المعتمرون");
  const serviceEditRoutes = {
    FLIGHT: "/services/flights",
    HOTEL: "/services/hotels",
    ACCOMMODATION: "/services/hotels",
    TRANSPORT: "/services/transports",
    VISA: "/services/visas",
    ZIYARAT: "/services/ziyarats",
    EXTRA_SERVICE: "/services/extras",
  };

  /*
  =====================================================
  تفاصيل البرنامج
  =====================================================
  */

  const durationDays = calculateInclusiveDays(programStartDate, programEndDate);
  const programItems = [
    {
      label: t("program", "البرنامج"),
      value: programName,
    },
    {
      label: t("startDate", "تاريخ البداية"),
      value: formatDate(programStartDate, { isArabic }),
    },
    {
      label: t("endDate", "تاريخ النهاية"),
      value: formatDate(programEndDate, { isArabic }),
    },
    {
      label: t("duration", "مدة البرنامج"),
      value: durationDays ? `${durationDays} ${t("days", "يوم")}` : "-",
    },
    {
      label: t("travelersCount", "عدد المعتمرين"),
      value: travelers.length,
    },
  ];

  /*
  =====================================================
  ملخص المسودة
  =====================================================
  */

  const summaryRows = [
    {
      label: t("draftStatus", "حالة المسودة"),
      value: draftBooking?.status || "-",
    },
    {
      label: t("currentStep", "الخطوة الحالية"),
      value: formatBookingStepLabel(
        draftBooking?.currentStep,
        isArabic,
      ),
    },
    {
      label: isStandaloneService
        ? (isArabic ? "عدد المسافرين / المستفيدين" : "Travelers / beneficiaries")
        : t("travelersCount", "عدد المعتمرين"),
      value: travelers.length,
    },
    {
      label: t("selectedServicesCount", "عدد الخدمات المختارة"),
      value: selectedProductsList.length,
    },
  ];

  /*
  =====================================================
  التحقق من اكتمال المسودة
  =====================================================
  */

  const hasStoredCustomerData = Boolean(
    draftBooking?.customer?.name?.trim() &&
      draftBooking?.customer?.phone?.trim() &&
      draftBooking?.customer?.email?.trim(),
  );

  const bookingRequirements = getBookingRequirements(draftBooking);
  const hasCustomerData = !isRequirementRequired(bookingRequirements.customer) ||
    hasStoredCustomerData;
  const hasTravelers = !isRequirementRequired(bookingRequirements.travelers) ||
    travelers.length > 0;
  const hasSelectedProducts = selectedProductsList.length > 0;

  /*
  الباقة الجاهزة تحتوي خدمات مشمولة في سعر البرنامج،
  لذلك لا نشترط وجود إضافات داخل selectedProducts.
  */
  const packageType = String(
    draftBooking?.data?.packageType ||
      draftBooking?.data?.bookingMode ||
      draftBooking?.data?.bookingType ||
      "",
  ).toUpperCase();

  const hasPackageReference = Boolean(
    selectedPackage?._id ||
      selectedPackage?.id ||
      selectedPackage?.refId ||
      selectedPackage?.programId ||
      draftBooking?.program?.programId,
  );

  const hasReadyPackage =
    (hasPackageReference &&
      (getProgramUnitPrice(selectedPackage) > 0 ||
        pricingSummary.total > 0)) ||
    packageType === "READY_PACKAGE" ||
    packageType === "PREDEFINED_PACKAGE";

  const navigateToPartyDetails = () => {
    navigate(`/booking/draft/${draftId}/details`);
  };

  const hasRequiredServices =
    hasSelectedProducts || hasReadyPackage || Boolean(draftBooking?.trip?.external);

  const isDraft = draftBooking?.status === "draft";

  const isReadyForPayment =
    isDraft &&
    hasCustomerData &&
    hasTravelers &&
    hasRequiredServices &&
    !accommodationPricingPending;

  /*
  =====================================================
  تحديد الخطوة الحالية
  =====================================================
  */

  const currentTimelineStep = normalizeBookingStep(
    draftBooking?.currentStep,
  );
  const timelineSteps = hasReadyPackage ? bookingSteps : customPackageSteps;

  /*
  =====================================================
  متابعة الحجز حسب الخطوة المحفوظة
  =====================================================
  */

  const handleContinue = () => {
    setLocalError("");
    if (priceChecking || priceCheckError || currencyBusy || paymentQuoteNeedsAcceptance || paymentQuoteNotChargeable || paymentQuoteRequired || (paymentQuote && new Date(paymentQuote.validUntil).getTime() <= Date.now()) || (draftBooking?.priceChangeConsent && !draftBooking.priceChangeConsent.acceptedAt)) return;

    const currentStep = normalizeBookingStep(
      draftBooking?.currentStep,
    );

    if (currentStep === "dates" || currentStep === "services") {
      const editRoute = serviceEditRoutes[serviceType] || "/services";
      navigate(isStandaloneService
        ? (isAccommodation
            ? `${editRoute}?draftId=${encodeURIComponent(draftId)}`
            : editRoute)
        : "/custom-package-builder");
      return;
    }

    if (currentStep === "customer_info") {
      navigateToPartyDetails();
      return;
    }

    if (currentStep === "travelers") {
      navigateToPartyDetails();
      return;
    }

    if (currentStep === "review" || currentStep === "payment") {
      if (!isReadyForPayment) {
        setLocalError(
          t(
            "draftIncomplete",
            isStandaloneService
              ? "الحجز غير مكتمل. يرجى استكمال بيانات العميل والمسافرين والخدمة قبل المتابعة إلى الدفع."
              : "المسودة غير مكتملة. يرجى استكمال بيانات العميل والمعتمرين والخدمات قبل المتابعة إلى الدفع.",
          ),
        );

        return;
      }

      navigate(`/booking/payment/${draftId}`);
      return;
    }

    if (
      currentStep === "success" &&
      draftBooking?.finalBooking
    ) {
      const bookingId =
        draftBooking.finalBooking?._id ||
        draftBooking.finalBooking;

      navigate(`/booking/${bookingId}`);
      return;
    }

    navigateToPartyDetails();
  };

  /*
  =====================================================
  العودة لتعديل بيانات العميل
  =====================================================
  */

  const handleEditCustomer = () => {
    navigateToPartyDetails();
  };

  /*
  =====================================================
  العودة لتعديل بيانات المعتمرين
  =====================================================
  */

  const handleEditTravelers = () => {
    navigateToPartyDetails();
  };

  /*
  =====================================================
  إلغاء المسودة
  =====================================================
  */

  const handleCancel = async () => {
    try {
      setIsCancelling(true);
      setLocalError("");

      /*
      إذا كان thunk لديك يستقبل draftId مباشرة:
      استخدم cancelPublicDraftBooking(draftId)

      إذا كان يستقبل object:
      استخدم cancelPublicDraftBooking({ draftId })

      الكود أدناه يفترض أنه يستقبل object.
      */

      await dispatch(
        cancelPublicDraftBooking({
          draftId,
        }),
      ).unwrap();

      navigate("/my-draft-bookings");
    } catch (cancelError) {
      setLocalError(
        cancelError?.response?.data?.message ||
          cancelError?.message ||
          cancelError ||
          t(
            "cancelDraftFailed",
            "حدث خطأ أثناء إلغاء المسودة.",
          ),
      );
    } finally {
      setIsCancelling(false);
      setShowCancelConfirmation(false);
    }
  };

  /*
  =====================================================
  Loading
  =====================================================
  */

  if (loading) {
    return (
      <PublicPageLayout>
        <LoadingOverlay show overlay={false} />
      </PublicPageLayout>
    );
  }

  /*
  =====================================================
  Not Found
  =====================================================
  */

  if (!draftBooking) {
    return (
      <PublicPageLayout>
        <PageHeader
          eyebrowAr="تفاصيل المسودة"
          eyebrowEn="Draft Details"
          titleAr="المسودة غير موجودة"
          titleEn="Draft Not Found"
          subtitleAr="لم يتم العثور على بيانات هذه المسودة."
          subtitleEn="No draft booking data was found."
        />

        <ErrorOverlay
          show={Boolean(error)}
          message={error}
        />

        <PublicButton
          variant="secondary"
          onClick={() => navigate("/my-draft-bookings")}
          className="mt-6"
        >
          {t("backToDrafts", "العودة للمسودات")}
        </PublicButton>
      </PublicPageLayout>
    );
  }

  return (
    <PublicPageLayout>
      <PageHeader
        eyebrowAr="مراجعة المسودة"
        eyebrowEn="Draft Review"
        titleAr={isStandaloneService ? `مراجعة حجز ${serviceLabel}` : (programName || "مراجعة مسودة الحجز")}
        titleEn={isStandaloneService ? `Review ${serviceLabel} Booking` : (programName || "Review Draft Booking")}
        subtitleAr={isStandaloneService ? "راجع بيانات العميل والمسافرين والخدمة المختارة قبل الدفع." : "راجع بيانات البرنامج والعميل والمعتمرين والخدمات قبل المتابعة إلى الدفع."}
        subtitleEn={isStandaloneService ? "Review the customer, travelers, and selected service before payment." : "Review the program, customer, travelers, and selected services before payment."}
        actions={
          <div className="flex flex-wrap gap-3">
            {isDraft && <ActionButton action="back" onClick={handleEditTravelers} showLabel label={t("previousStep", "الخطوة السابقة")} size="lg" />}
            <PublicButton
              variant="secondary"
              onClick={() => navigate("/my-draft-bookings")}
            >
              {t("backToDrafts", "العودة للمسودات")}
            </PublicButton>

            {isDraft && (
              <PublicButton
                onClick={handleContinue}
                disabled={submitLoading || isCancelling || priceChecking || currencyBusy || paymentQuoteNeedsAcceptance || paymentQuoteNotChargeable || paymentQuoteRequired || Boolean(priceCheckError) || Boolean(draftBooking?.priceChangeConsent && !draftBooking.priceChangeConsent.acceptedAt)}
              >
                {t("continueBooking", "متابعة الحجز")}
              </PublicButton>
            )}

            {isDraft && (
              <PublicButton
                variant="dangerOutline"
                onClick={() => setShowCancelConfirmation(true)}
                disabled={
                  submitLoading ||
                  isCancelling
                }
                loading={isCancelling}
              >
                {t("cancelDraft", "إلغاء المسودة")}
              </PublicButton>
            )}
          </div>
        }
      >
        <div className="mt-3 flex flex-wrap gap-2">
          <StatusBadge
            value={draftBooking?.status || "draft"}
          />

          <StatusBadge
            value={draftBooking?.currentStep || "review"}
            type="step"
          />
        </div>
      </PageHeader>

      <BookingProgressTimeline
        currentStep={currentTimelineStep}
        isArabic={isArabic}
        steps={timelineSteps}
      />

      {priceCheckError && <div role="alert">{priceCheckError}</div>}
      <DraftPriceChangeNotice consent={draftBooking?.priceChangeConsent} pricing={draftBooking?.pricing} isArabic={isArabic} busy={acceptingPrice} onEdit={() => navigate((isAccommodation || serviceType === "EXTRA_SERVICE") ? `${serviceEditRoutes[serviceType]}?draftId=${encodeURIComponent(draftId)}` : (serviceEditRoutes[serviceType] || "/custom-package-builder"))} onAccept={async () => {
        try {
          setAcceptingPrice(true);
          await apiAcceptDraftPriceChange({ draftId, pricingFingerprint: draftBooking.priceChangeConsent.pricingFingerprint });
          await dispatch(resumePublicDraftBooking(draftId)).unwrap();
        } catch (error) {
          setPriceCheckError(error?.response?.data?.message || (isArabic ? "تعذر اعتماد السعر، أعد تحميل المسودة." : "Unable to accept the price. Reload the draft."));
        } finally { setAcceptingPrice(false); }
      }} />

      {isDraft && <PublicSectionCard title={isArabic ? "عملة الدفع" : "Payment currency"}>
        <p className="mb-3 text-sm text-amber-800" role="note">{fxCheckoutEnabled ? (isArabic ? "سيُحصّل المبلغ بعملة الدفع بعد موافقتك على العرض." : "The accepted quote sets the amount and currency to be charged.") : (isArabic ? "عرض العملة للتقدير فقط حاليًا؛ لا يغيّر مبلغ التحصيل. الدفع بغير العملة الحالية غير مفعّل." : "The currency quote is informational for now and does not change the charged amount. Payment in another currency is not enabled.")}</p>
        <label htmlFor="payment-currency" className="block text-sm font-semibold">{isArabic ? "العملة المتاحة" : "Available currency"}</label>
        <select id="payment-currency" className="mt-2 rounded border p-2" value={selectedPaymentCurrency} disabled={currencyBusy || !paymentCurrencies.length} onChange={(event) => setSelectedPaymentCurrency(event.target.value)}>
          {!paymentCurrencies.length && <option value="">{isArabic ? "لا توجد عملات متاحة" : "No currencies available"}</option>}
          {paymentCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
        </select>{" "}
        <PublicButton variant="secondary" disabled={!selectedPaymentCurrency || currencyBusy || priceChecking || Boolean(draftBooking?.priceChangeConsent && !draftBooking.priceChangeConsent.acceptedAt)} loading={currencyBusy} onClick={() => changePaymentQuote(false)}>{isArabic ? "عرض السعر" : "Get quote"}</PublicButton>
        {currencyError && <p role="alert" className="mt-2 text-sm text-red-700">{currencyError}</p>}
        {paymentQuote && <div className="mt-4 space-y-2 text-sm">
          <p>{isArabic ? "إجمالي التحصيل" : "Payment total"}: {String(paymentQuote.totalMinorUnits).padStart(3, "0").replace(/(\d{2})$/, ".$1")} {paymentQuote.paymentCurrency}</p>
          <p>{isArabic ? "صالح حتى" : "Valid until"}: {new Date(paymentQuote.validUntil).toLocaleString(isArabic ? "ar" : "en")}</p>
          {(paymentQuote.conversions || []).map((entry, index) => <p key={`${entry.fromCurrency}-${entry.toCurrency}-${index}`}>{entry.fromCurrency} → {entry.toCurrency}: {entry.rate}{entry.sourceReference ? ` (${entry.sourceReference})` : ""}</p>)}
          {(!paymentQuoteValid || selectedPaymentCurrency !== paymentQuote.paymentCurrency) ? <p role="alert">{isArabic ? "انتهى العرض أو تغيرت المسودة أو العملة؛ اطلب عرضًا جديدًا." : "The quote expired or the draft or currency changed; request a new quote."}</p> : paymentQuote.acceptedAt ? <p>{isArabic ? "تمت الموافقة على العرض." : "Quote accepted."}</p> : <PublicButton disabled={currencyBusy} loading={currencyBusy} onClick={() => changePaymentQuote(true)}>{isArabic ? "أوافق على العرض" : "Accept quote"}</PublicButton>}
        </div>}
      </PublicSectionCard>}

      <ErrorOverlay
        show={Boolean(error)}
        message={error}
      />

      <ErrorOverlay
        show={Boolean(localError)}
        message={localError}
      />

      {!isReadyForPayment && isDraft && (
        <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <h3 className="text-sm font-bold text-amber-900">
            {t(
              "draftRequiresCompletion",
              "المسودة تحتاج إلى استكمال",
            )}
          </h3>

          <div className="mt-3 space-y-2 text-sm leading-6 text-amber-800">
            {!hasCustomerData && (
              <p>
                •{" "}
                {t(
                  "customerDataIncomplete",
                  "بيانات العميل غير مكتملة.",
                )}
              </p>
            )}

            {!hasTravelers && (
              <p>
                •{" "}
                {t(
                  "travelersDataIncomplete",
                  isStandaloneService
                    ? "لم تتم إضافة بيانات المسافرين أو المستفيدين."
                    : "لم تتم إضافة بيانات المعتمرين.",
                )}
              </p>
            )}

            {!hasRequiredServices && (
              <p>
                •{" "}
                {t(
                  "servicesNotSelected",
                  "لم يتم اختيار خدمات للبرنامج.",
                )}
              </p>
            )}

            {pricingSummary.total <= 0 && (
              <p>
                •{" "}
                {t(
                  "pricingNotCalculated",
                  isStandaloneService
                    ? "لم يتم احتساب سعر الخدمة."
                    : "لم يتم احتساب سعر البرنامج.",
                )}
              </p>
            )}
            {accommodationPricingPending && (
              <p>
                • {isArabic
                  ? "الدفع متوقف مؤقتًا حتى اكتمال التسعير الليلي للسكن."
                  : "Payment is temporarily unavailable until nightly accommodation pricing is completed."}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <main className="space-y-6 lg:col-span-2">
          <section className="relative">
            <DraftBookingInfoCard
              title={t(
                "customerInfo",
                "بيانات العميل",
              )}
              items={customerItems}
            />

            {isDraft && (
              <ActionButton
                action="edit"
                onClick={handleEditCustomer}
                showLabel
                label={t("editCustomerData", "تعديل البيانات")}
                className="absolute left-5 top-5"
              />
            )}
          </section>

          {isExternalFlight ? (
            <DraftBookingInfoCard
              title={t("flightInfo", "بيانات الرحلة")}
              items={[
                { label: t("route", "المسار"), value: `${draftBooking?.trip?.external?.route?.origin || "-"} → ${draftBooking?.trip?.external?.route?.destination || "-"}` },
                { label: t("departureDate", "المغادرة"), value: formatDate(draftBooking?.trip?.departureAt, { isArabic }) },
                { label: t("arrivalDate", "الوصول"), value: formatDate(draftBooking?.trip?.arrivalAt, { isArabic }) },
                { label: t("travelersCount", "عدد المسافرين"), value: travelers.length },
                { label: t("latestPrice", "السعر الحالي"), value: draftBooking?.pricing?.total == null ? "—" : formatPrice(draftBooking.pricing.total, draftBooking.pricing.currency) },
              ]}
            />
          ) : isAccommodation ? (
            <DraftBookingInfoCard
              title={t("accommodationInfo", "بيانات السكن")}
              items={[
                { label: t("hotel", "الفندق"), value: isArabic ? draftBooking?.hotel?.nameAr : draftBooking?.hotel?.nameEn },
                { label: t("roomType", "نوع الغرفة"), value: isArabic ? draftBooking?.hotel?.roomTypeNameAr : draftBooking?.hotel?.roomTypeNameEn },
                { label: t("checkIn", "الوصول"), value: formatDate(draftBooking?.hotel?.checkIn, { isArabic }) },
                { label: t("checkOut", "المغادرة"), value: formatDate(draftBooking?.hotel?.checkOut, { isArabic }) },
                { label: t("nights", "عدد الليالي"), value: draftBooking?.hotel?.nights ?? "-" },
                { label: t("rooms", "الغرف"), value: draftBooking?.hotel?.roomsCount ?? "-" },
                { label: t("adults", "البالغون"), value: draftBooking?.hotel?.adults ?? "-" },
                { label: t("children", "الأطفال"), value: draftBooking?.hotel?.children ?? 0 },
                { label: t("mealPlan", "الوجبة"), value: draftBooking?.hotel?.mealPlan || "-" },
              ]}
            />
          ) : !isStandaloneService ? (
            <DraftBookingInfoCard
              title={t("programInfo", "بيانات البرنامج")}
              items={programItems}
            />
          ) : null}

          {isExternalFlight && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
              {t("externalFlightPriceWarning", "يُعاد التحقق من السعر والتوفر عند بدء الدفع، ولن يستمر الحجز بصمت إذا تغير السعر أو انتهى العرض.")}
            </div>
          )}

          {isRequirementVisible(bookingRequirements.travelers) && <PublicSectionCard>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {travelerLabel}
                </h2>

                <p className="mt-2 text-sm text-slate-500">
                  {t(
                    "travelersReviewDescription",
                    isStandaloneService
                      ? "مراجعة بيانات المسافرين أو المستفيدين المطلوبة لهذه الخدمة."
                      : "مراجعة بيانات المعتمرين والمستندات المرفقة.",
                  )}
                </p>
              </div>

              {isDraft && (
                <ActionButton
                  action="edit"
                  onClick={handleEditTravelers}
                  showLabel
                  label={isStandaloneService
                    ? (isArabic ? "تعديل المسافرين" : "Edit travelers")
                    : t("editTravelers", "تعديل المعتمرين")}
                />
              )}
            </div>

            {travelers.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">
                {t(
                  "noTravelersFound",
                  isStandaloneService ? "لا توجد بيانات مسافرين أو مستفيدين." : "لا توجد بيانات معتمرين.",
                )}
              </div>
            ) : (
              <div className="space-y-6">
                {travelers.map((traveler, index) => (
                  <TravelerReviewCard
                    key={
                      traveler._id ||
                      `traveler-${index}`
                    }
                    traveler={traveler}
                    index={index}
                    t={t}
                    isArabic={isArabic}
                    documentRequirements={bookingRequirements.documents}
                    isExternalFlight={isExternalFlight}
                    allTravelers={travelers}
                    supportedIdentityDocumentTypes={
                      draftBooking?.trip?.external?.supportedIdentityDocumentTypes || []
                    }
                  />
                ))}
              </div>
            )}

            {!isStandaloneService && hosts.length > 0 && <div className="mt-8 space-y-5"><h2 className="text-xl font-bold text-slate-900">{t("hosts", "المستضيفون")}</h2>{hosts.map((host, index) => <HostReviewCard key={host.hostId || index} host={host} index={index} t={t} isArabic={isArabic} />)}</div>}
          </PublicSectionCard>}
        </main>

        <aside className="space-y-6">
          <DraftBookingSummaryCard
            title={t(
              "draftSummary",
              "ملخص المسودة",
            )}
            rows={summaryRows}
            pricing={draftBooking?.pricing || null}
            draftBooking={draftBooking}
            isArabic={isArabic}
            primaryAction={
              isDraft
                ? {
                    label: isReadyForPayment
                      ? t(
                          "continueToPayment",
                          "المتابعة إلى الدفع",
                        )
                      : t(
                          "completeDraftData",
                          "استكمال بيانات المسودة",
                        ),

                    onClick: handleContinue,

                    disabled:
                      submitLoading ||
                      isCancelling,
                  }
                : undefined
            }
            secondaryAction={
              isDraft
                ? {
                    label: t(
                      "cancelDraft",
                      "إلغاء المسودة",
                    ),
                    onClick: () => setShowCancelConfirmation(true),
                    disabled:
                      submitLoading ||
                      isCancelling,
                  }
                : undefined
            }
            note={t(
              "draftDetailsNote",
              "تأكد من صحة جميع البيانات قبل الانتقال إلى الدفع.",
            )}
          />

          {selectedProductsList.length === 0 && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
              <p className="text-sm font-semibold text-amber-800">
                {t(
                  "noSelectedServices",
                  "لا توجد خدمات مختارة في هذه المسودة.",
                )}
              </p>
            </section>
          )}
        </aside>
      </div>
      <ConfirmDialog
        show={showCancelConfirmation}
        onHide={() => !isCancelling && setShowCancelConfirmation(false)}
        onConfirm={handleCancel}
        title={t("cancelDraftTitle", "تأكيد إلغاء المسودة")}
        message={t("confirmCancelDraft", "هل أنت متأكد من إلغاء هذه المسودة؟ لا يمكن التراجع عن هذه العملية.")}
        confirmText={t("confirmCancelDraftAction", "نعم، إلغاء المسودة")}
        cancelText={t("keepDraft", "الاحتفاظ بالمسودة")}
        variant="warning"
        loading={isCancelling}
      />
    </PublicPageLayout>
  );
}

/*
=====================================================
Helpers
=====================================================
*/

function getNumberWithZeroSupport(...values) {
  for (const value of values) {
    if (
      value !== undefined &&
      value !== null &&
      value !== ""
    ) {
      const number = Number(value);

      if (Number.isFinite(number)) {
        return number;
      }
    }
  }

  return 0;
}

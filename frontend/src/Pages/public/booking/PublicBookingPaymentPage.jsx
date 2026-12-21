import { useEffect, useMemo, useState } from "react";

import { useDispatch, useSelector } from "react-redux";

import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { toast } from "react-toastify";
import {
  Banknote,
  Building2,
  Clock3,
  CreditCard,
  ReceiptText,
  ShieldCheck,
  WalletCards,
} from "lucide-react";
import {
  EmbeddedCheckout,
  EmbeddedCheckoutProvider,
} from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";

import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import BookingProgressTimeline from "../../../Components/shared/booking/BookingProgressTimeline";
import CopyableValue from "../../../Components/common/CopyableValue";
import DraftBookingSummaryCard from "../../../Components/shared/draft-bookings/DraftBookingSummaryCard";

import {
  ensurePublicDraftBooking,
  fetchPublicDraftBookingById,
  resumePublicDraftBooking,
  selectPublicDraftBooking,
  selectPublicDraftError,
  selectPublicDraftLoading,
} from "../../../redux/public/bookingSlice";

import {
  fetchPublicPaymentConfigurations,
  selectPublicPaymentConfigurations,
  selectPublicPaymentConfigurationsError,
  selectPublicPaymentConfigurationsLoading,
} from "../../../redux/public/publicPaymentConfigurationSlice";

import {
  clearPublicPaymentError,
  initializePublicPayment,
} from "../../../redux/public/publicPaymentSlice";

import { calculateBookingPricing } from "../../../Components/shared/booking-wizard/bookingPricing";

import { apiGetDraftPaymentStatus, apiVerifyPublicProviderPayment } from "../../../services/api/public/paymentApi";
import {
  apiApplyDraftCoupon,
  apiRemoveDraftCoupon,
  apiAcceptDraftTerms,
  apiAcceptDraftPriceChange,
  apiGetDraftBookingById,
  apiGetAvailablePaymentCurrencies,
} from "../../../services/api/public/bookingApi";

import {
  PAYMENT_CONFIGURATION_TYPES,
  PUBLIC_PAYMENT_GROUPS,
  groupPublicPaymentConfigurations,
  resolvePrimaryPaymentConfiguration,
  resolvePaymentSectionCode,
  resolveAuthoritativePricingTotal,
} from "../../../constants/payments/paymentConfigurationConstants";

/*
=====================================================
Public Booking Payment Page
=====================================================

المسؤوليات:
-----------------------------------------------------
1. عرض ملخص الحجز.
2. تجميع طرق الدفع حسب تجربة المستخدم.
3. إظهار تفاصيل الطريقة المختارة فقط.
4. بدء عملية الدفع من خلال Redux الحالية.
=====================================================
*/

export default function PublicBookingPaymentPage() {
  const { draftId } = useParams();

  const dispatch = useDispatch();

  const navigate = useNavigate();

  const draftBooking = useSelector(selectPublicDraftBooking);
  const currentUser = useSelector((state) => state.auth?.currentUser);
  const currentUserId = currentUser?._id || currentUser?.id;
  const loading = useSelector(selectPublicDraftLoading);
  const error = useSelector(selectPublicDraftError);

  const paymentConfigurations = useSelector(selectPublicPaymentConfigurations);

  const paymentMethodsLoading = useSelector(
    selectPublicPaymentConfigurationsLoading,
  );

  const paymentMethodsError = useSelector(
    selectPublicPaymentConfigurationsError,
  );

  const initializationLoading = useSelector((state) =>
    Boolean(state.publicPayment?.initializationLoading),
  );

  const initializationError = useSelector(
    (state) => state.publicPayment?.initializationError || null,
  );

  const { i18n } = useTranslation();
  const lang = i18n.resolvedLanguage || i18n.language || localStorage.getItem("lang") || "ar";

  const isArabic = lang === "ar";

  const [selectedGroupCode, setSelectedGroupCode] = useState("");

  const [selectedConfigurationId, setSelectedConfigurationId] = useState("");

  const [selectedBankAccountId, setSelectedBankAccountId] = useState("");
  const [embeddedPayment, setEmbeddedPayment] = useState(null);

  const [stripePromise, setStripePromise] = useState(null);

  const [autoInitializedConfigurationId, setAutoInitializedConfigurationId] =
    useState("");
  const [couponCode, setCouponCode] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [priceChange, setPriceChange] = useState(null);
  const [acceptingPrice, setAcceptingPrice] = useState(false);
  const [priceChecking, setPriceChecking] = useState(true);
  const [priceCheckError, setPriceCheckError] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsUnavailable, setTermsUnavailable] = useState(false);
  const [restoredSelection, setRestoredSelection] = useState(false);
  const [fxEligibleConfigs, setFxEligibleConfigs] = useState(null);

  /*
  =====================================================
  Load Draft
  =====================================================
  */

  useEffect(() => {
    let cancelled = false;
    if (!draftId || !currentUserId) {
      return;
    }
    setPriceChecking(true);
    setPriceCheckError("");
    (async () => {
      try {
        const current = await apiGetDraftBookingById(draftId);
        if (current?.data?.paymentCurrencyQuote) await dispatch(fetchPublicDraftBookingById(draftId)).unwrap();
        else await dispatch(resumePublicDraftBooking(draftId)).unwrap();
      }
      catch (error) {
        if (error?.code === "DRAFT_PAYMENT_IN_PROGRESS") {
          if (!cancelled) setPriceCheckError("DRAFT_PAYMENT_IN_PROGRESS");
          try {
            const response = await apiGetDraftPaymentStatus(draftId);
            if (!cancelled && response?.data?.transactionId) {
              navigate(`/booking/payment/${draftId}/result?transactionId=${encodeURIComponent(response.data.transactionId)}&existingPayment=true`, { replace: true });
              return;
            }
          } catch (_) {}
        }
        if (!cancelled) setPriceCheckError(error?.code || "PRICE_CHECK_FAILED");
      } finally {
        if (cancelled) return;
        setPriceChecking(false);
      }
    })();
    return () => { cancelled = true; };
  }, [dispatch, draftId, currentUserId, navigate]);

  /*
  =====================================================
  Booking Data
  =====================================================
  */

  const travelers = useMemo(
    () => draftBooking?.travelers || [],
    [draftBooking],
  );

  const selectedProducts = useMemo(
    () =>
      draftBooking?.data?.selectedProducts ||
      draftBooking?.data?.selectedProductsList ||
      [],
    [draftBooking],
  );

  const pricing = useMemo(() => {
    if (Number(draftBooking?.pricing?.version) === 2) return draftBooking.pricing;
    return calculateBookingPricing({
        selectedPackage:
          draftBooking?.data?.selectedPackage || draftBooking?.program,

        travelers,

        selectedProducts,

        fallbackPricing: draftBooking?.pricing || {},
      });
  }, [draftBooking, travelers, selectedProducts]);

  const refreshDraft = () => dispatch(ensurePublicDraftBooking(draftId, { force: true }));
  useEffect(() => {
    const consent = draftBooking?.priceChangeConsent;
    if (consent && !consent.acceptedAt) {
      setPriceChange({ oldTotal: consent.previousPricing?.total, quote: draftBooking.pricing, fingerprint: consent.pricingFingerprint, previousPricing: consent.previousPricing });
    }
  }, [draftBooking]);

  const handleAcceptPrice = async () => {
    if (!priceChange?.fingerprint || acceptingPrice) return;
    try {
      setAcceptingPrice(true);
      await apiAcceptDraftPriceChange({ draftId, pricingFingerprint: priceChange.fingerprint });
      const result = await refreshDraft();
      if (result?.meta?.requestStatus === "rejected") throw new Error(isArabic ? "تعذر تحديث المسودة" : "Unable to refresh the draft");
      setPriceChange(null);
      setAutoInitializedConfigurationId("");
    } catch (error) {
      await refreshDraft();
      toast.error(isArabic ? "تعذر اعتماد السعر. راجع السعر الحالي وحاول مجددًا." : "Unable to accept the price. Review the current price and try again.");
    } finally { setAcceptingPrice(false); }
  };
  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    try {
      setCouponLoading(true);
      await apiApplyDraftCoupon({ draftId, couponCode: couponCode.trim() });
      await refreshDraft();
      toast.success(isArabic ? "تم تطبيق الكوبون" : "Coupon applied");
    } catch (couponError) {
      toast.error(couponError?.response?.data?.message || couponError?.message);
    } finally { setCouponLoading(false); }
  };
  const handleRemoveCoupon = async () => {
    try {
      setCouponLoading(true);
      await apiRemoveDraftCoupon(draftId);
      setCouponCode("");
      await refreshDraft();
    } catch (couponError) {
      toast.error(couponError?.response?.data?.message || couponError?.message);
    } finally { setCouponLoading(false); }
  };

  const paymentSectionCode = useMemo(
    () => resolvePaymentSectionCode(draftBooking),
    [draftBooking],
  );
  const fxQuote = draftBooking?.paymentCurrencyQuote;
  const fxQuoteValid = Boolean(fxQuote?.acceptedAt && fxQuote?.acceptedBy && fxQuote.draftVersion === draftBooking?.__v && new Date(fxQuote.validUntil).getTime() > Date.now());
  const requiresFxQuote = (draftBooking?.pricing?.currencyTotals?.length || 0) > 1 || Boolean(fxQuote && fxQuote.paymentCurrency !== draftBooking?.pricing?.currency);
  useEffect(() => {
    let cancelled = false;
    if (!draftId || !requiresFxQuote || !fxQuoteValid) { setFxEligibleConfigs(null); return undefined; }
    setFxEligibleConfigs(null);
    apiGetAvailablePaymentCurrencies(draftId).then((response) => {
      if (!cancelled) setFxEligibleConfigs(response?.data?.fxCheckoutEnabled === true ? (response.data.configurationIdsByCurrency?.[fxQuote.paymentCurrency] || []) : []);
    }).catch(() => { if (!cancelled) setFxEligibleConfigs([]); });
    return () => { cancelled = true; };
  }, [draftId, requiresFxQuote, fxQuoteValid, fxQuote?.paymentCurrency]);
  const paymentCurrency = fxQuoteValid ? fxQuote.paymentCurrency : (draftBooking?.currency || pricing.currency || "SAR");
  const paymentAmount = useMemo(
    () => resolveAuthoritativePricingTotal({
      total: fxQuoteValid ? Number(fxQuote.totalMinorUnits) / 100 : pricing.total,
      totalPrice: pricing.totalPrice,
    }),
    [pricing.total, pricing.totalPrice, fxQuoteValid, fxQuote?.totalMinorUnits],
  );

  /*
  =====================================================
  Load Payment Configurations
  =====================================================
  */

  useEffect(() => {
    if (!draftBooking?._id) {
      return;
    }

    dispatch(
      fetchPublicPaymentConfigurations({
        sectionCode: paymentSectionCode,

        currency: paymentCurrency,

        // Pricing V2 authoritative total يسبق مرآة totalPrice القديمة.
        // بعض المسودات تحمل totalPrice=0 للتوافق، واستخدام ?? كان يرسل صفرًا
        // فيستبعد إعداد الدفع بسبب minimumAmount.
        amount: paymentAmount,
        authenticated: Boolean(currentUser?._id),
        userScope: currentUser?._id || "guest",
      }),
    );
  }, [
    dispatch,
    draftBooking?._id,
    draftBooking?.currency,
    paymentSectionCode,
    pricing.currency,
    paymentCurrency,
    paymentAmount,
    currentUser?._id,
  ]);

  /*
  =====================================================
  Payment Groups
  =====================================================
  */

  const paymentGroups = useMemo(
    () => groupPublicPaymentConfigurations(requiresFxQuote ? paymentConfigurations.filter((item) => fxEligibleConfigs?.includes(String(item._id))) : paymentConfigurations),
    [paymentConfigurations, requiresFxQuote, fxEligibleConfigs],
  );

  const selectedGroup = useMemo(
    () =>
      paymentGroups.find((group) => group.code === selectedGroupCode) || null,
    [paymentGroups, selectedGroupCode],
  );

  const selectedConfiguration = useMemo(
    () =>
      paymentConfigurations.find(
        (configuration) => configuration._id === selectedConfigurationId,
      ) || null,
    [paymentConfigurations, selectedConfigurationId],
  );

  useEffect(() => {
    if (restoredSelection || paymentMethodsLoading || !draftBooking?._id) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("paymentConfiguration");
    if (id) {
      const group = paymentGroups.find((item) => item.code === params.get("paymentGroup") && item.configurations.some((config) => config._id === id));
      if (group) {
        setSelectedGroupCode(group.code);
        setSelectedConfigurationId(id);
        const config = group.configurations.find((item) => item._id === id);
        const bank = params.get("bankAccount");
        if (config.bankAccounts?.some((item) => item._id === bank)) setSelectedBankAccountId(bank);
      } else {
        window.history.replaceState({}, "", window.location.pathname);
        toast.error(isArabic ? "طريقة الدفع المحددة لم تعد متاحة لهذا الحجز." : "Your previously selected payment method is no longer available for this booking.");
      }
    }
    setRestoredSelection(true);
  }, [restoredSelection, paymentMethodsLoading, draftBooking?._id, paymentGroups, isArabic]);

  useEffect(() => {
    if (!restoredSelection || !selectedGroupCode || !selectedConfigurationId) return;
    const params = new URLSearchParams({ paymentGroup: selectedGroupCode, paymentConfiguration: selectedConfigurationId });
    if (selectedBankAccountId) params.set("bankAccount", selectedBankAccountId);
    window.history.replaceState({}, "", `${window.location.pathname}?${params}`);
  }, [restoredSelection, selectedGroupCode, selectedConfigurationId, selectedBankAccountId]);

  /*
  =====================================================
  Program Name
  =====================================================
  */

  const programName = useMemo(() => {
    if (!draftBooking?.program) {
      return "-";
    }

    return isArabic
      ? draftBooking.program.nameAr || draftBooking.program.nameEn || "-"
      : draftBooking.program.nameEn || draftBooking.program.nameAr || "-";
  }, [draftBooking, isArabic]);

  /*
  =====================================================
  Select Payment Group
  =====================================================
  */

  const handleSelectGroup = (group) => {
    dispatch(clearPublicPaymentError());

    setEmbeddedPayment(null);

    setStripePromise(null);

    setAutoInitializedConfigurationId("");

    const configuration = resolvePrimaryPaymentConfiguration(
      group.configurations,
    );

    setSelectedGroupCode(group.code);

    setSelectedConfigurationId(configuration?._id || "");

    setSelectedBankAccountId("");

    if (
      group.code === PUBLIC_PAYMENT_GROUPS.BANK_TRANSFER &&
      configuration?.bankAccounts?.length === 1
    ) {
      setSelectedBankAccountId(configuration.bankAccounts[0]._id);
    }
  };

  /*
  =====================================================
  Continue Payment
  =====================================================
  */

  const handleContinuePayment = async () => {
    if (priceChecking || priceCheckError || priceChange || ((requiresFxQuote || fxQuote) && (!fxQuoteValid || new Date(fxQuote.validUntil).getTime() <= Date.now())) || (requiresFxQuote && !fxEligibleConfigs?.includes(String(selectedConfiguration?._id))) || (draftBooking?.priceChangeConsent && !draftBooking.priceChangeConsent.acceptedAt)) return;
    if (!termsAccepted || termsUnavailable) return;
    if (!selectedConfiguration) {
      toast.error(
        isArabic ? "يرجى اختيار طريقة الدفع" : "Please select a payment method",
      );

      return;
    }

    if (
      selectedConfiguration.configurationType ===
        PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT &&
      !selectedBankAccountId
    ) {
      toast.error(
        isArabic ? "يرجى اختيار الحساب البنكي" : "Please select a bank account",
      );

      return;
    }

    try {
      const contract = draftBooking?.policyContract;
      await apiAcceptDraftTerms({ draftId, accepted: true, locale: lang, termsVersion: contract?.legalDocuments?.terms?.version || "", privacyVersion: contract?.legalDocuments?.privacy?.version || "", cancellationPolicyVersions: contract?.acceptanceVersions?.cancellationPolicies || [] });
      const response = await dispatch(
        initializePublicPayment({
          draftId,

          configurationId: selectedConfiguration._id,

          sectionCode: paymentSectionCode,

          paymentMethodCode: selectedConfiguration.paymentMethodCode,

          selectedBankAccountId: selectedBankAccountId || null,
        }),
      ).unwrap();

      const result = response?.data || response;

      /*
      توجد معاملة قائمة أو مدفوعة لهذه المسودة.
      لا نسمح بإنشاء عملية دفع ثانية، وننقل العميل
      إلى صفحة الحالة الحالية.
      */
      if (result.action === "EXISTING_PAYMENT") {
        navigate(
          `/booking/payment/${draftId}/result?transactionId=${encodeURIComponent(
            result.paymentTransactionId,
          )}&existingPayment=true&requestedMethod=${encodeURIComponent(selectedConfiguration.paymentMethodCode)}`,
          { replace: true },
        );
        return;
      }

      /*
        =================================================
        Stripe Embedded Checkout
        =================================================
        */

      if (result.action === "EMBEDDED_CHECKOUT") {
        if (!result.clientSecret || !result.publishableKey) {
          throw new Error(
            isArabic
              ? "بيانات جلسة الدفع المضمنة غير مكتملة"
              : "Embedded payment session data is incomplete",
          );
        }

        setStripePromise(
          loadStripe(result.publishableKey),
        );

        setEmbeddedPayment({
          clientSecret: result.clientSecret,
          transactionId:
            result.paymentTransactionId,
        });

        return;
      }

      /*
        =================================================
        Hosted Provider Fallback
        =================================================
        */

      if (result.action === "REDIRECT") {
        if (!result.redirectUrl) {
          throw new Error(
            isArabic
              ? "لم يتم استلام رابط الدفع"
              : "Payment redirect URL was not returned",
          );
        }
        window.location.assign(result.redirectUrl);

        return;
      }

      /*
        =================================================
        Bank Transfer
        =================================================
        */

      if (result.action === "BANK_TRANSFER") {
        navigate(
          `/booking/payment/${draftId}/bank-transfer/${result.paymentTransactionId}`,
        );

        return;
      }

      /*
        =================================================
        Manual Payment
        =================================================
        */

      if (result.action === "PENDING_APPROVAL") {
        navigate(
          `/booking/payment/${draftId}/result?transactionId=${encodeURIComponent(result.paymentTransactionId)}`,
        );
        return;
      }
      throw new Error(isArabic ? "نتيجة تهيئة الدفع غير مدعومة. حاول مجددًا أو تحقق من حالة الدفع." : "The payment initialization result is unsupported. Retry or check the payment status.");
    } catch (paymentError) {
      const detail = paymentError?.response?.data || paymentError;
      if (detail?.code === "PRICE_CHANGED") {
        setPriceChange({ oldTotal: draftBooking?.pricing?.total, quote: detail.quote });
        await refreshDraft();
        toast.error(isArabic ? "تغيّر السعر؛ راجع المبلغ المحدّث قبل تأكيد الدفع." : "The price changed; review the updated total before confirming payment.");
        return;
      }
      if (["TERMS_ACCEPTANCE_REQUIRED", "TERMS_ACCEPTANCE_STALE"].includes(detail?.code)) {
        setTermsAccepted(false);
        const result = await refreshDraft();
        if (result?.meta?.requestStatus === "rejected") setTermsUnavailable(true);
      } else if (!detail?.code && !paymentError?.message?.includes("unsupported")) {
        setTermsAccepted(false);
      }
      if (detail?.code === "CREDIT_NOT_ELIGIBLE") {
        setSelectedGroupCode(""); setSelectedConfigurationId("");
        window.history.replaceState({}, "", window.location.pathname);
        dispatch(fetchPublicPaymentConfigurations({ sectionCode: paymentSectionCode, currency: pricing.currency || "SAR", amount: paymentAmount, authenticated: Boolean(currentUser?._id), userScope: currentUser?._id || "guest" }));
      }
      toast.error(
        detail?.message ||
          (isArabic ? "تعذر بدء عملية الدفع" : "Unable to initialize payment"),
      );
    }
  };

  /*
  =====================================================
  Initialize Online Payment Automatically
  =====================================================

  Stripe Embedded Checkout يجب أن يظهر داخل الصفحة فور
  اختيار الدفع الإلكتروني، من دون زر تهيئة وسيط.
  =====================================================
  */

  useEffect(() => {
    if (
      selectedGroupCode !== PUBLIC_PAYMENT_GROUPS.ONLINE ||
      !selectedConfiguration?._id ||
      embeddedPayment ||
      initializationLoading ||
      !termsAccepted || termsUnavailable ||
      priceChecking || priceCheckError ||
      priceChange ||
      autoInitializedConfigurationId === selectedConfiguration._id
    ) {
      return;
    }

    setAutoInitializedConfigurationId(selectedConfiguration._id);

    handleContinuePayment();

    // تعتمد إعادة المحاولة على إعادة اختيار مجموعة الدفع يدويًا.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedGroupCode,
    selectedConfiguration?._id,
    embeddedPayment,
    initializationLoading,
    autoInitializedConfigurationId,
    priceChange,
    priceChecking,
    priceCheckError,
    termsAccepted,
    termsUnavailable,
  ]);

  if (loading) {
    return <LoadingOverlay show overlay={false} />;
  }

  return (
    <div
      className="min-h-screen bg-slate-50 px-4 py-8"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <div className="mx-auto max-w-7xl">
        <PageHeader
          eyebrowAr="الدفع"
          eyebrowEn="Payment"
          titleAr="إتمام الدفع"
          titleEn="Complete Payment"
          subtitleAr="اختر طريقة الدفع المناسبة لإتمام الحجز بأمان."
          subtitleEn="Choose the most suitable payment method to complete your booking securely."
        />

        <BookingProgressTimeline currentStep="payment" isArabic={isArabic} />
        {fxQuote && <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4" role="status">
          <p>{isArabic ? "إجمالي التحصيل" : "Amount to be charged"}: {String(fxQuote.totalMinorUnits).padStart(3, "0").replace(/(\d{2})$/, ".$1")} {fxQuote.paymentCurrency}</p>
          <p>{isArabic ? "صالح حتى" : "Valid until"}: {new Date(fxQuote.validUntil).toLocaleString(isArabic ? "ar" : "en")}</p>
          {(fxQuote.conversions || []).map((entry, index) => <p key={`${entry.fromCurrency}-${entry.toCurrency}-${index}`}>{entry.fromCurrency} → {entry.toCurrency}: {entry.rate}{entry.sourceReference ? ` (${entry.sourceReference})` : ""}</p>)}
          {!fxQuoteValid && <p role="alert">{isArabic ? "العرض منتهي أو تغيرت المسودة؛ عد للمراجعة للحصول على عرض جديد." : "The quote expired or the draft changed; return to review for a new quote."}</p>}
        </div>}
        {priceCheckError && <div role="alert">{priceCheckError === "DRAFT_PAYMENT_IN_PROGRESS" ? (isArabic ? "توجد عملية دفع قيد المعالجة لهذه المسودة. استخدم رابط حالة الدفع السابق أو تواصل مع الدعم؛ لا تبدأ عملية دفع أخرى." : "A payment is already in progress for this draft. Use your existing payment status link or contact support; do not start another payment.") : (isArabic ? "تعذر التحقق من السعر والتوافر. أعد تحميل الصفحة." : "Unable to verify price and availability. Reload the page.")}</div>}
        <ErrorOverlay show={Boolean(error)} message={error} />
        <PolicyAcceptance draftId={draftId} checked={termsAccepted} onChange={setTermsAccepted} isArabic={isArabic} disabled={termsUnavailable} search={selectedConfigurationId ? `?${new URLSearchParams({ paymentGroup: selectedGroupCode, paymentConfiguration: selectedConfigurationId, ...(selectedBankAccountId ? { bankAccount: selectedBankAccountId } : {}) })}` : ""} onRetry={async () => { const result = await refreshDraft(); if (result?.meta?.requestStatus === "fulfilled") setTermsUnavailable(false); }} />
        {priceChange && <div role="alert" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <p>{isArabic ? "تغيّر سعر الخدمة. راجع السعر الجديد قبل متابعة الدفع." : "The service price changed. Review the new price before continuing."}</p>
          <p>{isArabic ? "السعر السابق" : "Previous total"}: {priceChange.oldTotal ?? "—"} {draftBooking?.pricing?.currency || "SAR"}</p>
          <p>{isArabic ? "السعر الجديد" : "New total"}: {priceChange.quote?.total ?? "—"} {priceChange.quote?.currency || "SAR"}</p>
          {priceChange.oldTotal != null && priceChange.quote?.total != null && <p>{isArabic ? "الفرق" : "Difference"}: {Number((Number(priceChange.quote.total) - Number(priceChange.oldTotal)).toFixed(2))} {priceChange.quote?.currency || "SAR"}</p>}
          <button type="button" disabled={!priceChange.fingerprint || acceptingPrice || initializationLoading} onClick={handleAcceptPrice} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-white disabled:opacity-50">{isArabic ? "أوافق على السعر الجديد" : "Accept the new price"}</button>
        </div>}

        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
          <aside className="lg:col-span-5">
            <BookingSummary
              draftBooking={draftBooking}
              travelers={travelers}
              pricing={pricing}
              programName={programName}
              isArabic={isArabic}
              couponCode={couponCode}
              setCouponCode={setCouponCode}
              couponLoading={couponLoading}
              onApplyCoupon={handleApplyCoupon}
              onRemoveCoupon={handleRemoveCoupon}
            />
          </aside>

          <main className="lg:col-span-7">
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm md:p-8">
              <div className="mb-7">
                <h2 className="text-2xl font-extrabold text-slate-900">
                  {isArabic ? "اختر طريقة الدفع" : "Choose Payment Method"}
                </h2>

                <p className="mt-2 text-sm leading-6 text-slate-500">
                  {isArabic
                    ? "يتم عرض طرق الدفع المتاحة فقط لهذا الحجز."
                    : "Only payment methods available for this booking are shown."}
                </p>
              </div>

              {paymentMethodsLoading ? (
                <PaymentLoading isArabic={isArabic} />
              ) : paymentMethodsError ? (
                <PaymentError error={paymentMethodsError} />
              ) : paymentGroups.length === 0 ? (
                <EmptyPaymentMethods
                  isArabic={isArabic}
                  sectionCode={paymentSectionCode}
                  currency={paymentCurrency}
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {paymentGroups.map((group) => (
                      <PaymentGroupCard
                        key={group.code}
                        group={group}
                        selected={selectedGroupCode === group.code}
                        isArabic={isArabic}
                        onSelect={() => handleSelectGroup(group)}
                      />
                    ))}
                  </div>

                  {selectedGroup && (
                    <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
                      {selectedConfiguration?.paymentMethodCode === "CREDIT" && <p>{isArabic ? "يتطلب الدفع الآجل موافقة الإدارة ولا يُعد مدفوعًا حتى الموافقة." : "Pay later requests require administrative approval and are not paid until approved."}</p>}
                      <SelectedPaymentContent
                        group={selectedGroup}
                        configuration={selectedConfiguration}
                        selectedBankAccountId={selectedBankAccountId}
                        setSelectedBankAccountId={setSelectedBankAccountId}
                        embeddedPayment={embeddedPayment}
                        stripePromise={stripePromise}
                        initializationLoading={initializationLoading}
                        initializationError={initializationError}
                        onRetryOnlinePayment={() => {
                          dispatch(clearPublicPaymentError());
                          setEmbeddedPayment(null);
                          setStripePromise(null);
                          setAutoInitializedConfigurationId("");
                        }}
                        draftId={draftId}
                        isArabic={isArabic}
                      />
                    </div>
                  )}

                  {selectedGroupCode !== PUBLIC_PAYMENT_GROUPS.ONLINE && (
                    <button
                      type="button"
                      onClick={handleContinuePayment}
                      disabled={
                        initializationLoading ||
                        !termsAccepted || termsUnavailable || priceChecking || priceCheckError || Boolean(priceChange) ||
                        !selectedConfigurationId
                      }
                      className="mt-6 w-full rounded-2xl bg-emerald-600 px-6 py-4 text-lg font-extrabold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      {initializationLoading
                        ? isArabic
                          ? "جارٍ تجهيز الدفع..."
                          : "Preparing payment..."
                        : getContinueButtonLabel(
                            selectedGroupCode,
                            isArabic,
                          )}
                    </button>
                  )}

                  <div className="mt-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <ShieldCheck size={16} />

                    <span>
                      {isArabic
                        ? "يتم تنفيذ عمليات الدفع الإلكتروني عبر مزود دفع آمن."
                        : "Electronic payments are processed securely by the payment provider."}
                    </span>
                  </div>
                </>
              )}
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}

/*
=====================================================
Payment Group Card
=====================================================
*/

function PaymentGroupCard({ group, selected, isArabic, onSelect }) {
  const meta = getPaymentGroupMeta(group.code, isArabic);

  const Icon = meta.icon;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex min-h-28 items-center gap-4 rounded-2xl border-2 p-5 text-start transition-all ${
        selected
          ? "border-emerald-500 bg-emerald-50 shadow-sm"
          : "border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      <div
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
          selected ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-700"
        }`}
      >
        <Icon size={24} />
      </div>

      <div className="min-w-0">
        <div className="font-extrabold text-slate-900">{meta.title}</div>

        <div className="mt-1 text-xs leading-5 text-slate-500">
          {meta.description}
        </div>
      </div>
    </button>
  );
}

/*
=====================================================
Selected Payment Content
=====================================================
*/

export function PolicyAcceptance({ draftId, checked, onChange, isArabic, disabled = false, search = "", onRetry }) {
  const path = `/booking/payment/${draftId}/legal-terms${search}`;
  return <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
    <label><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /> {isArabic ? "أوافق على الشروط والسياسات" : "I accept the terms and policies"}</label>{" "}
    <Link to={`${path}#terms`}>{isArabic ? "الشروط والأحكام" : "Terms & Conditions"}</Link>{" · "}
    <Link to={`${path}#cancellation`}>{isArabic ? "سياسة الإلغاء" : "Cancellation policy"}</Link>{" · "}
    <Link to={`${path}#privacy`}>{isArabic ? "سياسة الخصوصية" : "Privacy Policy"}</Link>
    {disabled && <div role="alert"><p>{isArabic ? "تغيرت الشروط أو تعذر تحديثها، يرجى إعادة المحاولة." : "The terms changed or could not be refreshed. Please retry."}</p><button type="button" onClick={onRetry}>{isArabic ? "تحديث الشروط" : "Refresh terms"}</button></div>}
  </div>;
}

function SelectedPaymentContent({
  group,
  configuration,
  selectedBankAccountId,
  setSelectedBankAccountId,
  embeddedPayment,
  stripePromise,
  initializationLoading,
  initializationError,
  onRetryOnlinePayment,
  draftId,
  isArabic,
}) {
  if (!configuration) {
    return null;
  }

  const instructions = isArabic
    ? configuration.instructionsAr
    : configuration.instructionsEn;

  if (group.code === PUBLIC_PAYMENT_GROUPS.BANK_TRANSFER) {
    return (
      <BankTransferContent
        configuration={configuration}
        selectedBankAccountId={selectedBankAccountId}
        setSelectedBankAccountId={setSelectedBankAccountId}
        isArabic={isArabic}
      />
    );
  }

  if (group.code === PUBLIC_PAYMENT_GROUPS.ONLINE) {
    return (
      <div>
        <div className="flex items-start gap-3">
          <CreditCard className="mt-1 text-emerald-600" size={22} />

          <div>
            <h3 className="font-extrabold text-slate-900">
              {isArabic ? "الدفع الإلكتروني" : "Electronic Payment"}
            </h3>

            <p className="mt-1 text-sm leading-6 text-slate-500">
              {isArabic
                ? "أدخل بيانات الدفع في النموذج الآمن أدناه."
                : "Enter your payment details securely below."}
            </p>
          </div>
        </div>

        {!embeddedPayment && (
          <>
            <SupportedElectronicMethods
              configurations={group.configurations}
            />

            <div className="mt-5 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
              {initializationLoading ? (
                <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-emerald-600" />
              ) : (
                <CreditCard
                  size={30}
                  className="mx-auto text-slate-400"
                />
              )}

              <p
                className={`mt-3 text-sm ${
                  initializationError
                    ? "text-red-600"
                    : "text-slate-500"
                }`}
              >
                {initializationLoading
                  ? isArabic
                    ? "جارٍ تحميل نموذج Stripe الآمن..."
                    : "Loading the secure Stripe payment form..."
                  : initializationError?.message ||
                      (typeof initializationError === "string"
                        ? initializationError
                        : "") ||
                      (isArabic
                        ? "تعذر تحميل نموذج الدفع."
                        : "Unable to load the payment form.")}
              </p>

              {!initializationLoading && initializationError && (
                <button
                  type="button"
                  onClick={onRetryOnlinePayment}
                  className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-bold text-red-700 transition hover:bg-red-100"
                >
                  {isArabic ? "إعادة المحاولة" : "Try Again"}
                </button>
              )}
            </div>
          </>
        )}

        {embeddedPayment && stripePromise && (
          <div aria-label={isArabic ? "الدفع الآمن" : "Secure Payment"} className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
            <EmbeddedCheckoutProvider
              stripe={stripePromise}
              options={{
                clientSecret:
                  embeddedPayment.clientSecret,
                onComplete: async () => {
                  try {
                    await apiVerifyPublicProviderPayment(
                      embeddedPayment.transactionId,
                    );
                  } catch (verificationError) {
                    /*
                    قد يكون Webhook قد عالج المعاملة بالفعل، أو قد
                    تصل المعالجة بعد الانتقال. صفحة النتيجة ستقرأ
                    الحالة الآمنة من Backend.
                    */
                    console.error(
                      "Stripe payment verification failed:",
                      verificationError,
                    );
                  } finally {
                    window.location.assign(
                      `/booking/payment/${draftId}/result?transactionId=${embeddedPayment.transactionId}`,
                    );
                  }
                },
              }}
            >
              <EmbeddedCheckout />
            </EmbeddedCheckoutProvider>
          </div>
        )}

        {instructions && (
          <p className="mt-4 text-sm leading-6 text-slate-500">
            {instructions}
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <h3 className="font-extrabold text-slate-900">
        {getPaymentGroupMeta(group.code, isArabic).title}
      </h3>

      {instructions && (
        <p className="mt-2 text-sm leading-6 text-slate-500">{instructions}</p>
      )}
    </div>
  );
}

/*
=====================================================
Bank Transfer Content
=====================================================
*/

function BankTransferContent({
  configuration,
  selectedBankAccountId,
  setSelectedBankAccountId,
  isArabic,
}) {
  const accounts = configuration.bankAccounts || [];

  return (
    <div>
      <div className="mb-4">
        <h3 className="font-extrabold text-slate-900">
          {isArabic ? "اختر الحساب البنكي" : "Choose Bank Account"}
        </h3>

        <p className="mt-1 text-sm text-slate-500">
          {isArabic
            ? "سيتم استخدام الحساب المحدد لإكمال طلب التحويل."
            : "The selected account will be used for the bank transfer."}
        </p>
      </div>

      <div className="space-y-3">
        {accounts.map((account) => {
          const selected = selectedBankAccountId === account._id;

          return (
            <div
              key={account._id}
              onClick={() => setSelectedBankAccountId(account._id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedBankAccountId(account._id);
                }
              }}
              role="radio"
              aria-checked={selected}
              tabIndex={0}
              className={`w-full rounded-2xl border p-4 text-start transition ${
                selected
                  ? "border-emerald-500 bg-emerald-50/40 shadow-sm ring-1 ring-emerald-200"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="radio"
                  name="bankAccount"
                  value={account._id}
                  checked={selected}
                  onChange={() => setSelectedBankAccountId(account._id)}
                  className="mt-2 h-4 w-4 accent-emerald-600"
                  aria-label={
                    isArabic
                      ? `اختيار ${account.bankNameAr || account.bankNameEn}`
                      : `Select ${account.bankNameEn || account.bankNameAr}`
                  }
                />

                <Building2 size={22} className="mt-1 text-emerald-600" />

                <div className="min-w-0 flex-1">
                  <div className="font-bold text-slate-900">
                    {isArabic
                      ? account.bankNameAr || account.bankNameEn
                      : account.bankNameEn || account.bankNameAr}
                  </div>

                  <div className="mt-1 text-sm text-slate-600">
                    {account.beneficiaryName ||
                      account.accountNameAr ||
                      account.accountNameEn ||
                      "-"}
                  </div>

                  <div className="mt-3 space-y-2">
                    <CopyableValue
                      label="IBAN"
                      value={account.iban}
                      isArabic={isArabic}
                    />

                    <CopyableValue
                      label={isArabic ? "رقم الحساب" : "Account Number"}
                      value={account.accountNumber}
                      isArabic={isArabic}
                    />

                    <CopyableValue
                      label="SWIFT"
                      value={account.swiftCode}
                      isArabic={isArabic}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/*
=====================================================
Electronic Method Badges
=====================================================

هذه ليست خيارات اختيار.
هي فقط توضح للعميل الوسائل المدعومة.
=====================================================
*/

function SupportedElectronicMethods({ configurations }) {
  const methods = [
    ...new Set(
      configurations.map((configuration) => configuration.paymentMethodCode),
    ),
  ];

  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {methods.map((method) => (
        <span
          key={method}
          className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600"
        >
          {formatPaymentMethodName(method)}
        </span>
      ))}
    </div>
  );
}

/*
=====================================================
Booking Summary
=====================================================
*/

function BookingSummary({
  draftBooking,
  travelers,
  pricing,
  programName,
  isArabic,
  couponCode,
  setCouponCode,
  couponLoading,
  onApplyCoupon,
  onRemoveCoupon,
}) {
  return (
    <DraftBookingSummaryCard title={isArabic ? "ملخص الحجز" : "Booking Summary"} pricing={draftBooking?.pricing || null} draftBooking={draftBooking} isArabic={isArabic} rows={[
      { label: isArabic ? "البرنامج" : "Program", value: programName },
      { label: isArabic ? "تاريخ البداية" : "Start Date", value: formatDate(draftBooking?.program?.startDate, isArabic) },
      { label: isArabic ? "تاريخ النهاية" : "End Date", value: formatDate(draftBooking?.program?.endDate, isArabic) },
      { label: isArabic ? "عدد المسافرين" : "Travelers", value: travelers.length },
    ]}>
      <div className="mt-5 space-y-5">
        <div className="rounded-2xl border border-slate-200 p-4">
          <label className="mb-2 block text-sm font-bold text-slate-700">
            {isArabic ? "رمز الكوبون" : "Coupon code"}
          </label>
          <div className="flex gap-2">
            <input
              value={couponCode}
              onChange={(event) => setCouponCode(event.target.value.toUpperCase())}
              disabled={couponLoading || Boolean(pricing.coupon)}
              className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2"
            />
            {pricing.coupon ? (
              <button type="button" onClick={onRemoveCoupon} disabled={couponLoading} className="rounded-xl bg-rose-600 px-4 py-2 text-white">
                {isArabic ? "إزالة" : "Remove"}
              </button>
            ) : (
              <button type="button" onClick={onApplyCoupon} disabled={couponLoading} className="rounded-xl bg-emerald-600 px-4 py-2 text-white">
                {isArabic ? "تطبيق" : "Apply"}
              </button>
            )}
          </div>
          {pricing.coupon?.code && <p className="mt-2 text-xs text-emerald-700">{pricing.coupon.code}</p>}
        </div>

        <p className="text-xs leading-6 text-slate-500">
          {isArabic
            ? "المبلغ النهائي يتم اعتماده من الخادم عند بدء عملية الدفع."
            : "The final amount is confirmed by the server when payment begins."}
        </p>
      </div>
    </DraftBookingSummaryCard>
  );
}

/*
=====================================================
Group Metadata
=====================================================
*/

function getPaymentGroupMeta(groupCode, isArabic) {
  const data = {
    [PUBLIC_PAYMENT_GROUPS.ONLINE]: {
      icon: CreditCard,

      titleAr: "الدفع الإلكتروني",

      titleEn: "Electronic Payment",

      descriptionAr: "الدفع الآمن باستخدام البطاقة",

      descriptionEn: "Secure card payment",
    },

    [PUBLIC_PAYMENT_GROUPS.BANK_TRANSFER]: {
      icon: Building2,

      titleAr: "تحويل بنكي",

      titleEn: "Bank Transfer",

      descriptionAr: "التحويل إلى أحد الحسابات البنكية",

      descriptionEn: "Transfer to a bank account",
    },

    [PUBLIC_PAYMENT_GROUPS.SADAD]: {
      icon: ReceiptText,

      titleAr: "سداد",

      titleEn: "SADAD",

      descriptionAr: "الدفع باستخدام خدمة سداد",

      descriptionEn: "Pay using SADAD",
    },

    [PUBLIC_PAYMENT_GROUPS.BNPL]: {
      icon: Clock3,

      titleAr: "الدفع الآجل",

      titleEn: "Pay Later",

      descriptionAr: "خيارات الدفع لاحقًا أو بالتقسيط",

      descriptionEn: "Pay later or installment options",
    },

    [PUBLIC_PAYMENT_GROUPS.CASH]: {
      icon: Banknote,

      titleAr: "الدفع النقدي",

      titleEn: "Cash Payment",

      descriptionAr: "الدفع النقدي حسب شروط الحجز",

      descriptionEn: "Cash payment according to booking terms",
    },
  };

  const group = data[groupCode] || {
    icon: WalletCards,

    titleAr: "طريقة دفع",

    titleEn: "Payment Method",

    descriptionAr: "",

    descriptionEn: "",
  };

  return {
    ...group,

    title: isArabic ? group.titleAr : group.titleEn,

    description: isArabic ? group.descriptionAr : group.descriptionEn,
  };
}

/*
=====================================================
Continue Button Label
=====================================================
*/

function getContinueButtonLabel(groupCode, isArabic) {
  if (groupCode === PUBLIC_PAYMENT_GROUPS.ONLINE) {
    return isArabic ? "إدخال بيانات الدفع" : "Enter Payment Details";
  }

  if (groupCode === PUBLIC_PAYMENT_GROUPS.BANK_TRANSFER) {
    return isArabic ? "متابعة التحويل البنكي" : "Continue Bank Transfer";
  }

  return isArabic ? "متابعة الدفع" : "Continue Payment";
}

/*
=====================================================
Loading / Error / Empty
=====================================================
*/

function PaymentLoading({ isArabic }) {
  return (
    <div className="py-10 text-center text-slate-500">
      {isArabic ? "جارٍ تحميل طرق الدفع..." : "Loading payment methods..."}
    </div>
  );
}

function PaymentError({ error }) {
  return (
    <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700">
      {error?.message || String(error)}
    </div>
  );
}

function EmptyPaymentMethods({ isArabic, sectionCode, currency }) {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-800">
      <p className="font-semibold">
        {isArabic
          ? `لا توجد طريقة دفع نشطة تدعم عملة ${currency} لهذا النوع من الحجوزات.`
          : `No active payment method supports ${currency} for this booking type.`}
      </p>
      <p className="mt-2 text-xs opacity-80">
        {isArabic ? "القسم" : "Section"}: {sectionCode}
        {" · "}
        {isArabic ? "العملة" : "Currency"}: {currency}
      </p>
    </div>
  );
}

/*
=====================================================
Summary Helpers
=====================================================
*/

/*
=====================================================
Formatting
=====================================================
*/

function formatPaymentMethodName(code) {
  const labels = {
    CARD: "Card",

    MADA: "Mada",

    VISA: "Visa",

    MASTERCARD: "Mastercard",

    APPLE_PAY: "Apple Pay",

    STC_PAY: "STC Pay",
  };

  return labels[code] || code;
}

function formatDate(value, isArabic) {
  if (!value) {
    return "-";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat(isArabic ? "en-US" : "en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

// import { useEffect, useMemo, useState } from "react";
// import { useDispatch, useSelector } from "react-redux";
// import { useNavigate, useParams } from "react-router-dom";
// import { toast } from "react-toastify";

// import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
// import PageHeader from "../../../Components/layout/PageHeader";
// import BookingProgressTimeline from "../../../Components/shared/booking/BookingProgressTimeline";

// import { fetchPublicDraftBookingById } from "../../../redux/public/bookingSlice";
// import {
//   fetchPublicPaymentConfigurations,
//   selectPublicPaymentConfigurations,
//   selectPublicPaymentConfigurationsLoading,
//   selectPublicPaymentConfigurationsError,
// } from "../../../redux/public/publicPaymentConfigurationSlice";
// import {
//   initializePublicPayment,
// } from "../../../redux/public/publicPaymentSlice";
// import { calculateBookingPricing } from "../../../Components/shared/booking-wizard/bookingPricing";
// import {
//   PAYMENT_CONFIGURATION_TYPES,
//   PAYMENT_SECTION_CODES,
// } from "../../../constants/payments/paymentConfigurationConstants";

// export default function PublicBookingPaymentPage() {
//   const { draftId } = useParams();
//   const dispatch = useDispatch();
//   const navigate = useNavigate();

//   const { draftBooking, loading, error } = useSelector(
//     (state) => state.publicBooking,
//   );

//   const paymentConfigurations = useSelector(
//     selectPublicPaymentConfigurations,
//   );
//   const paymentMethodsLoading = useSelector(
//     selectPublicPaymentConfigurationsLoading,
//   );
//   const paymentMethodsError = useSelector(
//     selectPublicPaymentConfigurationsError,
//   );
//   const initializationLoading = useSelector(
//     (state) =>
//       Boolean(
//         state.publicPayment
//           ?.initializationLoading,
//       ),
//   );

//   const lang = localStorage.getItem("lang") || "ar";
//   const isArabic = lang === "ar";

//   const [selectedConfigurationId, setSelectedConfigurationId] = useState("");
//   const [selectedBankAccountId, setSelectedBankAccountId] = useState("");

//   useEffect(() => {
//     if (draftId) {
//       dispatch(fetchPublicDraftBookingById(draftId));
//     }
//   }, [dispatch, draftId]);

//   const travelers = useMemo(() => {
//     return draftBooking?.travelers || [];
//   }, [draftBooking]);

//   const selectedProducts = useMemo(() => {
//     return (
//       draftBooking?.data?.selectedProducts ||
//       draftBooking?.data?.selectedProductsList ||
//       []
//     );
//   }, [draftBooking]);

//   const pricing = useMemo(() => {
//     return calculateBookingPricing({
//       selectedPackage:
//         draftBooking?.data?.selectedPackage || draftBooking?.program,
//       travelers,
//       selectedProducts,
//       fallbackPricing: draftBooking?.pricing || {},
//     });
//   }, [draftBooking, travelers, selectedProducts]);

//   useEffect(() => {
//     if (!draftBooking?._id) return;

//     dispatch(
//       fetchPublicPaymentConfigurations({
//         sectionCode: PAYMENT_SECTION_CODES.CUSTOM_PACKAGE,
//         currency: draftBooking.currency || pricing.currency || "SAR",
//         amount: pricing.totalPrice ?? pricing.total,
//       }),
//     );
//   }, [
//     dispatch,
//     draftBooking?._id,
//     draftBooking?.currency,
//     pricing.currency,
//     pricing.total,
//     pricing.totalPrice,
//   ]);

//   const programName = useMemo(() => {
//     if (!draftBooking?.program) return "-";

//     return isArabic
//       ? draftBooking.program.nameAr || draftBooking.program.nameEn || "-"
//       : draftBooking.program.nameEn || draftBooking.program.nameAr || "-";
//   }, [draftBooking, isArabic]);

//   const selectedConfiguration = paymentConfigurations.find(
//     (configuration) =>
//       configuration._id === selectedConfigurationId,
//   );

//   const handleSelectConfiguration = (configurationId) => {
//     setSelectedConfigurationId(configurationId);
//     setSelectedBankAccountId("");
//   };

//   const handleContinuePayment = async () => {
//     if (!selectedConfiguration) {
//       toast.error(
//         isArabic
//           ? "يرجى اختيار طريقة الدفع"
//           : "Please select a payment method",
//       );
//       return;
//     }

//     if (
//       selectedConfiguration.configurationType ===
//         PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT &&
//       !selectedBankAccountId
//     ) {
//       toast.error(
//         isArabic
//           ? "يرجى اختيار الحساب البنكي"
//           : "Please select a bank account",
//       );
//       return;
//     }

//     try {
//       const response = await dispatch(
//         initializePublicPayment({
//           draftId,
//           configurationId: selectedConfiguration._id,
//           sectionCode: PAYMENT_SECTION_CODES.CUSTOM_PACKAGE,
//           paymentMethodCode: selectedConfiguration.paymentMethodCode,
//           selectedBankAccountId: selectedBankAccountId || null,
//         }),
//       ).unwrap();

//       const result = response?.data || response;

//       if (result.action === "REDIRECT") {
//         if (!result.redirectUrl) {
//           throw new Error(
//             isArabic
//               ? "لم يتم استلام رابط الدفع"
//               : "Payment redirect URL was not returned",
//           );
//         }

//         window.location.assign(result.redirectUrl);
//         return;
//       }

//       if (result.action === "BANK_TRANSFER") {
//         navigate(
//           `/booking/payment/${draftId}/bank-transfer/${result.paymentTransactionId}`,
//         );
//         return;
//       }

//       if (result.action === "PENDING_APPROVAL") {
//         navigate(
//           `/booking/payment/${draftId}/pending/${result.paymentTransactionId}`,
//         );
//       }
//     } catch (paymentInitializationError) {
//       toast.error(
//         paymentInitializationError?.message ||
//           (isArabic
//             ? "تعذر بدء عملية الدفع"
//             : "Unable to initialize payment"),
//       );
//     }
//   };


//   return (
//     <div
//       className="min-h-screen bg-slate-50 px-4 py-8"
//       dir={isArabic ? "rtl" : "ltr"}
//     >
//       <div className="mx-auto max-w-7xl">
//         <PageHeader
//           eyebrowAr="الدفع"
//           eyebrowEn="Payment"
//           titleAr="إتمام الدفع"
//           titleEn="Complete Payment"
//           subtitleAr="اختر طريقة الدفع المناسبة، وسيتم عرض نموذج الدفع الآمن."
//           subtitleEn="Choose a payment method and continue securely."
//         />
//         <BookingProgressTimeline
//   currentStep="payment"
//   isArabic={isArabic}
// />

//         <ErrorOverlay show={Boolean(error)} message={error} />

//         <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
//           <aside className="lg:col-span-5">
//             <div className="sticky top-8 rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
//               <h2 className="mb-6 text-2xl font-bold text-slate-900">
//                 {isArabic ? "ملخص الحجز" : "Booking Summary"}
//               </h2>

//               <div className="space-y-5">
//                 <SummaryItem
//                   label={isArabic ? "البرنامج" : "Program"}
//                   value={programName}
//                 />

//                 <SummaryItem
//                   label={isArabic ? "تاريخ البداية" : "Start Date"}
//                   value={formatDate(draftBooking?.program?.startDate)}
//                 />

//                 <SummaryItem
//                   label={isArabic ? "تاريخ النهاية" : "End Date"}
//                   value={formatDate(draftBooking?.program?.endDate)}
//                 />

//                 <SummaryItem
//                   label={isArabic ? "عدد المعتمرين" : "Travelers"}
//                   value={travelers.length}
//                 />

//                 <div className="border-y border-slate-200 py-5">
//                   <SummaryRow
//                     label={isArabic ? "الإجمالي قبل الضريبة" : "Subtotal"}
//                     value={formatMoney(pricing.subtotal, pricing.currency)}
//                   />

//                   <SummaryRow
//                     label={
//                       isArabic
//                         ? `ضريبة القيمة المضافة ${pricing.taxRate}%`
//                         : `VAT ${pricing.taxRate}%`
//                     }
//                     value={formatMoney(
//                       pricing.tax || pricing.taxAmount,
//                       pricing.currency,
//                     )}
//                   />

//                   <SummaryRow
//                     label={isArabic ? "الإجمالي شامل الضريبة" : "Total"}
//                     value={formatMoney(
//                       pricing.total || pricing.totalPrice,
//                       pricing.currency,
//                     )}
//                     strong
//                   />
//                 </div>

//                 <p className="text-xs leading-6 text-slate-500">
//                   {isArabic
//                     ? "المبلغ النهائي يتم اعتماده من الخادم عند إنشاء جلسة الدفع."
//                     : "The final amount is calculated server-side when creating the payment session."}
//                 </p>
//               </div>
//             </div>
//           </aside>

//           <main className="lg:col-span-7">
//             <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
//               <h2 className="mb-8 text-2xl font-bold text-slate-900">
//                 {isArabic ? "اختر طريقة الدفع" : "Choose Payment Method"}
//               </h2>

//               {paymentMethodsLoading ? (
//                 <div className="py-8 text-center text-slate-500">
//                   {isArabic
//                     ? "جارٍ تحميل طرق الدفع..."
//                     : "Loading payment methods..."}
//                 </div>
//               ) : paymentMethodsError ? (
//                 <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-700">
//                   {paymentMethodsError?.message || String(paymentMethodsError)}
//                 </div>
//               ) : paymentConfigurations.length === 0 ? (
//                 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-800">
//                   {isArabic
//                     ? "لا توجد طرق دفع متاحة لهذا الحجز حاليًا."
//                     : "No payment methods are currently available for this booking."}
//                 </div>
//               ) : (
//                 <div className="flex flex-col gap-4">
//                   {paymentConfigurations.map((configuration) => {
//                     const isSelected =
//                       selectedConfigurationId === configuration._id;
//                     const title = isArabic
//                       ? configuration.displayNameAr ||
//                         configuration.paymentMethodCode
//                       : configuration.displayNameEn ||
//                         configuration.paymentMethodCode;
//                     const instructions = isArabic
//                       ? configuration.instructionsAr
//                       : configuration.instructionsEn;

//                     return (
//                       <div
//                         key={configuration._id}
//                         className={`rounded-2xl border-2 p-5 transition ${
//                           isSelected
//                             ? "border-emerald-500 bg-emerald-50 shadow-sm"
//                             : "border-slate-200 bg-white"
//                         }`}
//                       >
//                         <label className="flex cursor-pointer items-center gap-3 font-bold text-slate-900">
//                           <input
//                             type="radio"
//                             name="paymentConfiguration"
//                             value={configuration._id}
//                             checked={isSelected}
//                             onChange={() =>
//                               handleSelectConfiguration(
//                                 configuration._id,
//                               )
//                             }
//                           />
//                           <span>{title}</span>
//                         </label>

//                         {instructions && (
//                           <p className="mt-2 text-sm text-slate-500">
//                             {instructions}
//                           </p>
//                         )}

//                         {isSelected &&
//                           configuration.configurationType ===
//                             PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT && (
//                             <div className="mt-4 space-y-2">
//                               {(configuration.bankAccounts || []).map(
//                                 (account) => (
//                                   <label
//                                     key={account._id}
//                                     className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white p-4"
//                                   >
//                                     <input
//                                       type="radio"
//                                       name="bankAccount"
//                                       value={account._id}
//                                       checked={
//                                         selectedBankAccountId === account._id
//                                       }
//                                       onChange={() =>
//                                         setSelectedBankAccountId(account._id)
//                                       }
//                                     />
//                                     <div className="min-w-0 flex-1">
//                                       <div className="font-bold">
//                                         {isArabic
//                                           ? account.bankNameAr ||
//                                             account.bankNameEn
//                                           : account.bankNameEn ||
//                                             account.bankNameAr}
//                                       </div>
//                                       <div className="text-sm text-slate-600">
//                                         {isArabic
//                                           ? account.accountNameAr ||
//                                             account.beneficiaryName
//                                           : account.accountNameEn ||
//                                             account.beneficiaryName}
//                                       </div>

//                                       <div className="mt-2 space-y-1 text-sm text-slate-600">
//                                         <div>
//                                           {isArabic
//                                             ? "اسم المستفيد"
//                                             : "Beneficiary"}
//                                           : {" "}
//                                           {account.beneficiaryName || "-"}
//                                         </div>

//                                         <div dir="ltr">
//                                         IBAN: {account.iban || "-"}
//                                         </div>

//                                         <div dir="ltr">
//                                           {isArabic
//                                             ? "رقم الحساب"
//                                             : "Account Number"}
//                                           : {account.accountNumber || "-"}
//                                         </div>

//                                         {account.swiftCode && (
//                                           <div dir="ltr">
//                                             SWIFT: {account.swiftCode}
//                                           </div>
//                                         )}

//                                         <div>
//                                           {isArabic ? "العملة" : "Currency"}
//                                           : {" "}
//                                           {account.currency || "SAR"}
//                                         </div>
//                                       </div>
//                                     </div>
//                                   </label>
//                                 ),
//                               )}
//                             </div>
//                           )}
//                       </div>
//                     );
//                   })}
//                 </div>
//               )}

//               <button
//                 type="button"
//                 onClick={handleContinuePayment}
//                 disabled={
//                   initializationLoading ||
//                   !selectedConfigurationId
//                 }
//                 className="mt-8 w-full rounded-2xl bg-emerald-600 px-6 py-5 text-xl font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-400"
//               >
//                 {initializationLoading
//                   ? isArabic
//                     ? "جارٍ تجهيز الدفع..."
//                     : "Preparing payment..."
//                   : isArabic
//                     ? "متابعة الدفع"
//                     : "Continue payment"}
//               </button>

//               <p className="mt-4 text-center text-xs leading-6 text-slate-500">
//                 {isArabic
//                   ? "لا يتم تخزين بيانات البطاقة أو رمز CVV داخل النظام."
//                   : "Card number and CVV are never stored or processed by this system."}
//               </p>
//             </section>
//           </main>
//         </div>
//       </div>
//     </div>
//   );
// }

// function SummaryItem({ label, value }) {
//   return (
//     <div>
//       <p className="text-sm text-slate-500">{label}</p>
//       <p className="mt-1 font-bold text-slate-900">{value || "-"}</p>
//     </div>
//   );
// }

// function SummaryRow({ label, value, strong }) {
//   return (
//     <div className="mb-4 flex items-center justify-between gap-4">
//       <span className="text-sm text-slate-500">{label}</span>

//       <span
//         className={
//           strong
//             ? "text-lg font-extrabold text-emerald-700"
//             : "text-sm font-bold text-slate-900"
//         }
//       >
//         {value}
//       </span>
//     </div>
//   );
// }

// function formatMoney(amount, currency = "SAR") {
//   return `${Number(amount || 0).toFixed(2)} ${currency}`;
// }

// function formatDate(value) {
//   if (!value) return "-";

//   const date = new Date(value);

//   if (Number.isNaN(date.getTime())) return "-";

//   return date.toLocaleDateString("en-CA");
// }


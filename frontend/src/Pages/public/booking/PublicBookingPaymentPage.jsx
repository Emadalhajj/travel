import { useEffect, useMemo, useRef, useState } from "react";

import { useDispatch, useSelector } from "react-redux";

import { useNavigate, useParams } from "react-router-dom";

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
import Accordion from "react-bootstrap/Accordion";

import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import BookingProgressTimeline from "../../../Components/shared/booking/BookingProgressTimeline";
import CopyableValue from "../../../Components/common/CopyableValue";

import {
  ensurePublicDraftBooking,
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

import { apiVerifyPublicProviderPayment } from "../../../services/api/public/paymentApi";
import {
  apiAcceptDraftTerms,
  apiApplyDraftCoupon,
  apiRemoveDraftCoupon,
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

  const lang = localStorage.getItem("lang") || "ar";

  const isArabic = lang === "ar";

  const [selectedGroupCode, setSelectedGroupCode] = useState("");

  const [selectedConfigurationId, setSelectedConfigurationId] = useState("");

  const [selectedBankAccountId, setSelectedBankAccountId] = useState("");
  const [embeddedPayment, setEmbeddedPayment] = useState(null);

  const [stripePromise, setStripePromise] = useState(null);
  const [paymentContractError, setPaymentContractError] = useState(null);
  const [couponCode, setCouponCode] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const paymentInitializationInFlight = useRef(false);

  /*
  =====================================================
  Load Draft
  =====================================================
  */

  useEffect(() => {
    if (!draftId) {
      return;
    }

    dispatch(ensurePublicDraftBooking(draftId));
  }, [dispatch, draftId]);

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
  const paymentAmount = useMemo(
    () => resolveAuthoritativePricingTotal({
      total: pricing.total,
      totalPrice: pricing.totalPrice,
    }),
    [pricing.total, pricing.totalPrice],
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

        currency: draftBooking.currency || pricing.currency || "SAR",

        // Pricing V2 authoritative total يسبق مرآة totalPrice القديمة.
        // بعض المسودات تحمل totalPrice=0 للتوافق، واستخدام ?? كان يرسل صفرًا
        // فيستبعد إعداد الدفع بسبب minimumAmount.
        amount: paymentAmount,
      }),
    );
  }, [
    dispatch,
    draftBooking?._id,
    draftBooking?.currency,
    paymentSectionCode,
    pricing.currency,
    paymentAmount,
  ]);

  /*
  =====================================================
  Payment Groups
  =====================================================
  */

  const paymentGroups = useMemo(
    () => groupPublicPaymentConfigurations(paymentConfigurations),
    [paymentConfigurations],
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
    if (group.code === selectedGroupCode && embeddedPayment) {
      return;
    }

    dispatch(clearPublicPaymentError());
    setPaymentContractError(null);

    setEmbeddedPayment(null);

    setStripePromise(null);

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

    if (group.code !== PUBLIC_PAYMENT_GROUPS.ONLINE) {
      return;
    }

    if (!acceptedPolicies) {
      setPaymentContractError({
        message: isArabic
          ? "يرجى الموافقة على السياسات أولاً لعرض نموذج الدفع الآمن."
          : "Accept the policies first to display the secure payment form.",
      });
      return;
    }

    if (
      configuration &&
      !initializationLoading &&
      !paymentInitializationInFlight.current
    ) {
      void handleContinuePayment({
        configuration,
        policiesAccepted: true,
      });
    }
  };

  /*
  =====================================================
  Continue Payment
  =====================================================
  */

  const handleContinuePayment = async ({
    configuration = selectedConfiguration,
    policiesAccepted = acceptedPolicies,
  } = {}) => {
    if (
      paymentInitializationInFlight.current ||
      initializationLoading ||
      embeddedPayment
    ) {
      return;
    }

    if (!policiesAccepted) {
      toast.error(
        isArabic
          ? "يجب الموافقة على الشروط والسياسات قبل الدفع"
          : "You must accept the terms and policies before payment",
      );
      return;
    }
    if (!configuration) {
      toast.error(
        isArabic ? "يرجى اختيار طريقة الدفع" : "Please select a payment method",
      );

      return;
    }

    if (
      configuration.configurationType ===
        PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT &&
      !selectedBankAccountId
    ) {
      toast.error(
        isArabic ? "يرجى اختيار الحساب البنكي" : "Please select a bank account",
      );

      return;
    }

    paymentInitializationInFlight.current = true;

    try {
      setPaymentContractError(null);
      await apiAcceptDraftTerms({
        draftId,
        accepted: true,
        locale: isArabic ? "ar" : "en",
        termsVersion: draftBooking?.policyContract?.legalDocuments?.terms?.version || "",
        privacyVersion: draftBooking?.policyContract?.legalDocuments?.privacy?.version || "",
        cancellationPolicyVersions: [
          ...new Set((draftBooking?.policyContract?.componentCancellationPolicies || [])
            .map(({ policy }) => `${policy?.policyCode}@${policy?.version}`)),
        ].sort(),
      });
      const response = await dispatch(
        initializePublicPayment({
          draftId,

          configurationId: configuration._id,

          sectionCode: paymentSectionCode,

          paymentMethodCode: configuration.paymentMethodCode,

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
        const existingStatus = String(result.status || "").toUpperCase();
        const existingProvider = String(result.providerCode || "").toUpperCase();

        if (
          existingProvider === "STRIPE" &&
          ["INITIATED", "PROCESSING"].includes(existingStatus)
        ) {
          setPaymentContractError({
            message: isArabic
              ? "تعذر استعادة جلسة Stripe الحالية. أعد المحاولة بعد تحديث خدمة الدفع."
              : "The existing Stripe session could not be resumed. Retry after the payment service is updated.",
          });
          return;
        }

        navigate(
          `/booking/payment/${draftId}/result?transactionId=${encodeURIComponent(
            result.paymentTransactionId,
          )}`,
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
          `/booking/payment/${draftId}/result?transactionId=${encodeURIComponent(
            result.paymentTransactionId,
          )}`,
        );
      }
    } catch (paymentError) {
      if (paymentError?.code === "PRICE_CHANGED") {
        await refreshDraft();
      }
      toast.error(
        paymentError?.message ||
          (isArabic ? "تعذر بدء عملية الدفع" : "Unable to initialize payment"),
      );
    } finally {
      paymentInitializationInFlight.current = false;
    }
  };

  const handlePolicyAcceptanceChange = (nextAccepted) => {
    setAcceptedPolicies(nextAccepted);

    if (!nextAccepted) {
      return;
    }

    setPaymentContractError(null);

    if (
      selectedGroupCode === PUBLIC_PAYMENT_GROUPS.ONLINE &&
      selectedConfiguration &&
      !embeddedPayment &&
      !initializationLoading &&
      !paymentInitializationInFlight.current
    ) {
      void handleContinuePayment({
        configuration: selectedConfiguration,
        policiesAccepted: true,
      });
    }
  };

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
        <ErrorOverlay show={Boolean(error)} message={error} />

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
            <PolicyAcceptance
              contract={draftBooking?.policyContract}
              checked={acceptedPolicies}
              onChange={handlePolicyAcceptanceChange}
              isArabic={isArabic}
            />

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
                  currency={pricing.currency || "SAR"}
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
                      <SelectedPaymentContent
                        group={selectedGroup}
                        configuration={selectedConfiguration}
                        selectedBankAccountId={selectedBankAccountId}
                        setSelectedBankAccountId={setSelectedBankAccountId}
                        embeddedPayment={embeddedPayment}
                        stripePromise={stripePromise}
                        initializationLoading={initializationLoading}
                        initializationError={initializationError}
                        paymentContractError={paymentContractError}
                        acceptedPolicies={acceptedPolicies}
                        onRetryOnlinePayment={() => {
                          dispatch(clearPublicPaymentError());
                          setPaymentContractError(null);
                          setEmbeddedPayment(null);
                          setStripePromise(null);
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
                        !selectedConfigurationId ||
                        !acceptedPolicies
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

export function PolicyAcceptance({ contract, checked, onChange, isArabic }) {
  const policies = contract?.componentCancellationPolicies || [];
  const terms = contract?.legalDocuments?.terms;
  const privacy = contract?.legalDocuments?.privacy;
  const cancellationNotice = contract?.legalDocuments?.cancellationNotice;
  const refundNotice = contract?.legalDocuments?.refundNotice;
  const localized = (document) => isArabic
    ? document?.contentAr || document?.textAr
    : document?.contentEn || document?.textEn;

  return (
    <section className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-slate-700">
      <h3 className="font-extrabold text-slate-900">
        {isArabic ? "سياسة الإلغاء والشروط" : "Cancellation policy and terms"}
      </h3>
      <Accordion className="mt-3" alwaysOpen>
        <Accordion.Item eventKey="cancellation">
          <Accordion.Header>{isArabic ? "سياسة الإلغاء والاسترداد" : "Cancellation & Refund Policy"}</Accordion.Header>
          <Accordion.Body className="space-y-3 text-sm leading-6">
            {policies.map(({ sourceType, sourceId, labelAr, labelEn, policy }) => (
              <div key={`${sourceType}:${sourceId}:${policy?.policyCode}`} className="rounded-xl bg-white p-3">
                <p className="font-bold">{(isArabic ? labelAr : labelEn) || policy?.serviceType}</p>
                <PolicyRules policy={policy} isArabic={isArabic} />
              </div>
            ))}
            {localized(cancellationNotice) && <p className="whitespace-pre-wrap">{localized(cancellationNotice)}</p>}
            {localized(refundNotice) && <p className="whitespace-pre-wrap">{localized(refundNotice)}</p>}
          </Accordion.Body>
        </Accordion.Item>
        <Accordion.Item eventKey="terms">
          <Accordion.Header>{isArabic ? terms?.titleAr || "الشروط والأحكام" : terms?.titleEn || "Terms & Conditions"}</Accordion.Header>
          <Accordion.Body className="whitespace-pre-wrap text-sm leading-6">{localized(terms)}</Accordion.Body>
        </Accordion.Item>
        <Accordion.Item eventKey="privacy">
          <Accordion.Header>{isArabic ? privacy?.titleAr || "سياسة الخصوصية" : privacy?.titleEn || "Privacy Policy"}</Accordion.Header>
          <Accordion.Body className="whitespace-pre-wrap text-sm leading-6">{localized(privacy)}</Accordion.Body>
        </Accordion.Item>
      </Accordion>
      <label className="mt-4 flex cursor-pointer items-start gap-3 font-bold">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-1 h-5 w-5 accent-emerald-600"
        />
        <span>
          {isArabic
            ? "قرأت وأوافق صراحةً على سياسة الإلغاء والاسترداد والشروط والأحكام وسياسة الخصوصية."
            : "I have read and explicitly accept the cancellation/refund policy, terms and privacy policy."}
        </span>
      </label>
    </section>
  );
}

function PolicyRules({ policy = {}, isArabic }) {
  if (policy.policyCode === "VISA_STANDARD") {
    return <p>{isArabic ? "قبل إصدار التأشيرة: تخصم الرسوم الخارجية غير المستردة. بعد الإصدار: غير قابل للإلغاء أو الاسترداد. إلغاء الشركة أو المورد: استرداد كامل أو بديل مجاني بموافقتك." : "Before visa issuance: non-refundable external fees are deducted. At/after issuance: non-cancellable and non-refundable. Company/supplier cancellation: full refund or a free alternative with your approval."}</p>;
  }
  return (
    <ul className="mt-1 list-inside list-disc">
      {(policy.windows || []).map((rule) => (
        <li key={`${rule.minimumHoursBefore}:${rule.refundType}`}>
          {rule.refundType === "ONE_NIGHT_PENALTY"
            ? (isArabic ? `قبل ${rule.minimumHoursBefore} ساعة: غرامة ليلة واحدة` : `${rule.minimumHoursBefore}+ hours: one-night penalty`)
            : (isArabic
              ? `قبل ${rule.minimumHoursBefore} ساعة: استرداد ${rule.refundValue}%`
              : `${rule.minimumHoursBefore}+ hours: ${rule.refundValue}% refund`)}
        </li>
      ))}
      <li>{isArabic ? "عدم الحضور: غير قابل للاسترداد" : "No-show: non-refundable"}</li>
      {policy.policyCode === "EXTRA_SERVICE_STANDARD" && (
        <>
          <li>{isArabic ? "بعد بدء التنفيذ: غير قابل للاسترداد" : "After fulfillment starts: non-refundable"}</li>
          <li>{isArabic ? "تخصم تكاليف المورد غير القابلة للعكس" : "Irreversible supplier costs are deducted"}</li>
        </>
      )}
      <li>
        {isArabic
          ? "إلغاء الشركة أو المورد: استرداد كامل أو إعادة جدولة/بديل مجاني بموافقتك."
          : "Company/supplier cancellation: full refund or free reschedule/replacement with your approval."}
      </li>
    </ul>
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

function SelectedPaymentContent({
  group,
  configuration,
  selectedBankAccountId,
  setSelectedBankAccountId,
  embeddedPayment,
  stripePromise,
  initializationLoading,
  initializationError,
  paymentContractError,
  acceptedPolicies,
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
                  initializationError || paymentContractError
                    ? "text-red-600"
                    : "text-slate-500"
                }`}
              >
                {!acceptedPolicies
                  ? isArabic
                    ? "وافق على السياسات أدناه لفتح نافذة الدفع الآمنة."
                    : "Accept the policies below to open the secure payment form."
                  : initializationLoading
                  ? isArabic
                    ? "جارٍ تحميل نموذج Stripe الآمن..."
                    : "Loading the secure Stripe payment form..."
                  : paymentContractError?.message ||
                    initializationError?.message ||
                      (typeof initializationError === "string"
                        ? initializationError
                        : "") ||
                      (isArabic
                        ? "سيظهر نموذج البطاقة الآمن هنا بعد اختيار الدفع الإلكتروني."
                        : "The secure card form appears here after selecting electronic payment.")}
              </p>

              {!initializationLoading &&
                (initializationError || paymentContractError) && (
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
          <section
            className="mt-5 overflow-hidden rounded-2xl border border-emerald-200 bg-white p-3 shadow-sm md:p-5"
            aria-label={isArabic ? "إتمام الدفع الآمن" : "Secure Payment"}
            dir={isArabic ? "rtl" : "ltr"}
          >
            <h4 className="mb-4 text-lg font-extrabold text-slate-900">
              {isArabic ? "إتمام الدفع الآمن" : "Secure Payment"}
            </h4>
                  <EmbeddedCheckoutProvider
                    stripe={stripePromise}
                    options={{
                      clientSecret: embeddedPayment.clientSecret,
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
          </section>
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
    <div className="sticky top-8 rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
      <h2 className="mb-6 text-2xl font-extrabold text-slate-900">
        {isArabic ? "ملخص الحجز" : "Booking Summary"}
      </h2>

      <div className="space-y-5">
        <SummaryItem
          label={isArabic ? "البرنامج" : "Program"}
          value={programName}
        />

        <SummaryItem
          label={isArabic ? "تاريخ البداية" : "Start Date"}
          value={formatDate(draftBooking?.program?.startDate, isArabic)}
        />

        <SummaryItem
          label={isArabic ? "تاريخ النهاية" : "End Date"}
          value={formatDate(draftBooking?.program?.endDate, isArabic)}
        />

        <SummaryItem
          label={isArabic ? "عدد المعتمرين" : "Travelers"}
          value={travelers.length}
        />

        <div className="border-y border-slate-200 py-5">
          <SummaryRow
            label={isArabic ? "خصم المنتج" : "Product discount"}
            value={formatMoney(pricing.adminDiscountAmount || pricing.discount, pricing.currency)}
          />
          <SummaryRow
            label={isArabic ? "خصم الكوبون" : "Coupon discount"}
            value={formatMoney(pricing.couponDiscountAmount, pricing.currency)}
          />
          <SummaryRow
            label={isArabic ? "الإجمالي قبل الضريبة" : "Subtotal"}
            value={formatMoney(pricing.subtotal, pricing.currency)}
          />

          <SummaryRow
            label={
              Number(pricing.version) === 2
                ? (isArabic ? "الضريبة" : "Tax")
                : isArabic
                  ? `ضريبة القيمة المضافة ${pricing.taxRate}%`
                  : `VAT ${pricing.taxRate}%`
            }
            value={formatMoney(
              pricing.tax || pricing.taxAmount,
              pricing.currency,
            )}
          />

          <SummaryRow
            label={isArabic ? "الإجمالي شامل الضريبة" : "Total"}
            value={formatMoney(
              pricing.total || pricing.totalPrice,
              pricing.currency,
            )}
            strong
          />
        </div>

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
    </div>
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

function SummaryItem({ label, value }) {
  return (
    <div>
      <p className="text-sm text-slate-500">{label}</p>

      <p className="mt-1 font-bold text-slate-900">{value || "-"}</p>
    </div>
  );
}

function SummaryRow({ label, value, strong }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-4">
      <span className="text-sm text-slate-500">{label}</span>
      <span
        className={
          strong
            ? "text-lg font-black text-slate-900"
            : "font-semibold text-slate-700"
        }
      >
        {value}
      </span>
    </div>
  );
}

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

function formatMoney(value, currency = "SAR") {
  const amount = Number(value || 0);

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "SAR",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}


/*
=========================================================
Public Payment Result Page
=========================================================

وجود العميل في هذه الصفحة لا يعني نجاح الدفع.

يجب دائمًا:
---------------------------------------------------------
1- قراءة PaymentTransaction ID.
2- طلب الحالة من Backend.
3- الاستمرار في التحقق للحالات غير النهائية.
4- الانتقال للحجز فقط بعد SUCCESS ووجود bookingId.
=========================================================
*/

import { useEffect, useRef, useState } from "react";

import { Alert, Button, Spinner } from "react-bootstrap";

import { useDispatch } from "react-redux";

import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { useTranslation } from "react-i18next";

import { fetchPaymentStatus } from "../../../redux/public/publicPaymentSlice";

import BookingProgressTimeline, {
  bookingSteps,
} from "../../../Components/shared/booking/BookingProgressTimeline";

/*
=========================================================
Transaction Status Groups
=========================================================
*/

/*
الحالات التي تتغير آليًا خلال ثوانٍ، مثل رجوع مزود الدفع
أو وصول Webhook. حالات التحويل البنكي لا توضع هنا لأنها
تنتظر مراجعة بشرية، ويكفي طلب واحد عند فتح الصفحة.
*/
const POLLING_STATUSES = new Set([
  "INITIATED",
  "PENDING",
  "PROCESSING",
  "CAPTURED",
  "PAID_PENDING_BOOKING",
]);

const FAILED_STATUSES = new Set([
  "FAILED",
  "REJECTED",
  "CANCELED",
  "CANCELLED",
  "EXPIRED",
]);

const SUCCESS_STATUSES = new Set([
  "SUCCESS",

  /*
    توافق مؤقت مع المعاملات القديمة.
  import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
    */
  "PAID",
  "PAID_PENDING_BOOKING",
]);

const BOOKING_WAIT_STATUSES = new Set(["SUCCESS", "PAID"]);

const POLLING_INTERVAL_MS = 3000;
const MAX_POLLING_ATTEMPTS = 20;

const getErrorMessage = (error, fallback) => {
  if (typeof error === "string") {
    return error;
  }

  return error?.message || fallback;
};

const paymentMethodLabel = (code, isArabic) => {
  const labels = {
    BANK_TRANSFER: isArabic ? "التحويل البنكي" : "Bank transfer",
    CASH: isArabic ? "النقد" : "Cash",
    CREDIT: isArabic ? "الدفع الآجل" : "Pay later",
    CARD: isArabic ? "البطاقة" : "Card",
    MADA: "Mada",
    VISA: "Visa",
    MASTERCARD: "Mastercard",
    APPLE_PAY: "Apple Pay",
    STC_PAY: "STC Pay",
    SADAD: "SADAD",
  };
  const normalized = String(code || "").toUpperCase();
  return labels[normalized] || normalized || (isArabic ? "غير محددة" : "Unknown");
};

export default function PublicPaymentResultPage() {
  const { draftId } = useParams();

  const [searchParams] = useSearchParams();

  const dispatch = useDispatch();

  const navigate = useNavigate();

  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";

  /*
  المرجع الأساسي هو معرف PaymentTransaction.

  reference قد يبقى مؤقتًا للتوافق فقط، لكنه لا يصلح
  بديلًا إذا كان يحتوي merchantTransactionId.
  */

  const transactionId = searchParams.get("transactionId");
  const isExistingPayment = searchParams.get("existingPayment") === "true";
  const requestedMethodCode = searchParams.get("requestedMethod") || "";

  const [resultState, setResultState] = useState({
    transactionId: null,
    paymentStatus: null,
    statusLoading: false,
    statusError: null,
  });
  const [pollingTimedOut, setPollingTimedOut] = useState(false);
  const restartPollingRef = useRef(null);

  const isCurrentTransaction = resultState.transactionId === transactionId;
  const paymentStatus = isCurrentTransaction ? resultState.paymentStatus : null;
  const statusLoading =
    Boolean(transactionId) &&
    (!isCurrentTransaction || resultState.statusLoading);
  const statusError = isCurrentTransaction ? resultState.statusError : null;

  const normalizedStatus = String(paymentStatus?.status || "").toUpperCase();
  const existingPaymentMethodCode = String(
    paymentStatus?.paymentMethodCode || "",
  ).toUpperCase();
  const requestedMethodLabel = paymentMethodLabel(
    requestedMethodCode,
    isArabic,
  );
  const existingMethodLabel = paymentMethodLabel(
    existingPaymentMethodCode,
    isArabic,
  );
  const existingPaymentNotice = isExistingPayment && paymentStatus ? (
    <div className="alert alert-secondary" role="status">
      <div className="fw-bold">
        {requestedMethodCode.toUpperCase() === existingPaymentMethodCode
          ? (isArabic
              ? `توجد معاملة سابقة لطريقة ${existingMethodLabel}؛ نعرض حالتها الحالية دون إنشاء معاملة مكررة.`
              : `An existing ${existingMethodLabel} transaction was found. Its current status is shown without creating a duplicate.`)
          : (isArabic
              ? `لم يبدأ طلب ${requestedMethodLabel}. توجد معاملة سابقة بطريقة ${existingMethodLabel}، ونعرض حالتها بدل إنشاء دفعة ثانية.`
              : `Your ${requestedMethodLabel} request was not started. An existing ${existingMethodLabel} transaction is shown instead of creating another payment.`)}
      </div>
      <div className="mt-2">
        {isArabic ? "حالة المعاملة السابقة:" : "Existing transaction status:"} {normalizedStatus || "—"}
        {paymentStatus?.providerCode ? ` · ${paymentStatus.providerCode}` : ""}
      </div>
    </div>
  ) : null;
  const paymentMethodCode = String(
    paymentStatus?.paymentMethodCode || "",
  ).toUpperCase();

  const isBankTransferSubmitted =
    paymentMethodCode === "BANK_TRANSFER" &&
    ["PENDING_VERIFICATION", "PENDING_REVIEW"].includes(normalizedStatus);
  const isBankTransferProofPending =
    paymentMethodCode === "BANK_TRANSFER" && normalizedStatus === "PENDING_PROOF";
  const isCreditApprovalPending =
    paymentMethodCode === "CREDIT" && normalizedStatus === "PENDING_APPROVAL";
  const isCreditApprovedPendingCollection =
    paymentMethodCode === "CREDIT" &&
    normalizedStatus === "APPROVED_PENDING_COLLECTION";
  const isCreditProcessing =
    paymentMethodCode === "CREDIT" && normalizedStatus === "PROCESSING";
  const isManualApprovalPending =
    paymentMethodCode !== "CREDIT" && normalizedStatus === "PENDING_APPROVAL";
  const bankTransferSubmittedSteps = bookingSteps.map((step) =>
    step.key === "success"
      ? {
          ...step,
          labelAr: "تم التحويل",
          labelEn: "Transfer submitted",
        }
      : step,
  );

  /*
  =======================================================
  Fetch And Poll Payment Status
  =======================================================

  يتم الطلب مباشرة، ثم تكراره كل 3 ثوانٍ طالما
  أن المعاملة في حالة غير نهائية.

  Backend هو المصدر الوحيد للحقيقة.
  =======================================================
  */

  useEffect(() => {
    if (!transactionId) {
      restartPollingRef.current = null;
      return undefined;
    }

    let currentRun = null;

    const isActiveRun = (run) => run.active && currentRun === run;

    const startPolling = ({ resetAttempts = true } = {}) => {
      if (currentRun?.inFlight) {
        return;
      }

      const nextAttempt = resetAttempts ? 0 : currentRun?.attempts || 0;

      if (currentRun) {
        currentRun.active = false;
        if (currentRun.timer) {
          window.clearTimeout(currentRun.timer);
        }
      }

      const run = {
        active: true,
        attempts: nextAttempt,
        inFlight: false,
        timer: null,
      };
      currentRun = run;
      setPollingTimedOut(false);
      setResultState((previous) => ({
        transactionId,
        paymentStatus:
          previous.transactionId === transactionId
            ? previous.paymentStatus
            : null,
        statusLoading: true,
        statusError: null,
      }));

      const checkStatus = async () => {
        if (!isActiveRun(run) || run.inFlight) {
          return;
        }

        run.timer = null;
        run.inFlight = true;
        setResultState((previous) =>
          previous.transactionId === transactionId
            ? {
                ...previous,
                statusLoading: true,
                statusError: null,
              }
            : previous,
        );

        try {
          const response = await dispatch(
            fetchPaymentStatus(transactionId),
          ).unwrap();

          run.inFlight = false;
          if (!isActiveRun(run)) {
            return;
          }

          const transaction = response?.data || response;
          setResultState({
            transactionId,
            paymentStatus: transaction,
            statusLoading: false,
            statusError: null,
          });

          const status = String(transaction?.status || "").toUpperCase();

          /*
          نستمر في الاستعلام فقط للحالات التي قد تتغير.
          */

          const waitingForBooking =
            BOOKING_WAIT_STATUSES.has(status) && !transaction?.bookingId;

          const unresolvedCreditProcessing =
            String(transaction?.paymentMethodCode || "").toUpperCase() ===
              "CREDIT" && status === "PROCESSING";

          if (
            (POLLING_STATUSES.has(status) && !unresolvedCreditProcessing) ||
            waitingForBooking
          ) {
            run.attempts += 1;

            if (run.attempts >= MAX_POLLING_ATTEMPTS) {
              setPollingTimedOut(true);
              return;
            }

            run.timer = window.setTimeout(checkStatus, POLLING_INTERVAL_MS);
          }
        } catch (requestError) {
          run.inFlight = false;
          if (!isActiveRun(run)) {
            return;
          }

          setResultState((previous) => ({
            transactionId,
            paymentStatus:
              previous.transactionId === transactionId
                ? previous.paymentStatus
                : null,
            statusLoading: false,
            statusError: requestError,
          }));
          /*
          لا نعيد إرسال الطلب تلقائيًا بعد الفشل؛ يظل القرار
          بيد المستخدم عبر زر إعادة التحقق.
          */
        }
      };

      run.checkStatus = checkStatus;
      void checkStatus();
    };

    restartPollingRef.current = startPolling;
    startPolling();

    return () => {
      if (currentRun) {
        currentRun.active = false;
        if (currentRun.timer) {
          window.clearTimeout(currentRun.timer);
        }
      }
      if (restartPollingRef.current === startPolling) {
        restartPollingRef.current = null;
      }
    };
  }, [dispatch, transactionId]);

  /*
  =======================================================
  Missing Transaction ID
  =======================================================
  */

  if (!transactionId) {
    return (
      <div className="container py-5">
        <Alert variant="danger">
          {isArabic
            ? "تعذر تحديد معاملة الدفع"
            : "Unable to identify the payment transaction"}
        </Alert>

        <Button onClick={() => navigate(`/booking/payment/${draftId}`)}>
          {isArabic ? "العودة إلى الدفع" : "Back to payment"}
        </Button>
      </div>
    );
  }

  /*
  =======================================================
  Initial Loading
  =======================================================

  لا نغطي الصفحة بالتحميل عند كل Polling إذا كانت لدينا
  بيانات سابقة للمعاملة.
  =======================================================
  */

  if (statusLoading && !paymentStatus) {
    return (
      <div className="container py-5 text-center">
        <Spinner animation="border" role="status" />

        <div className="mt-3">
          {isArabic
            ? "جارٍ التحقق من حالة الدفع..."
            : "Checking payment status..."}
        </div>
      </div>
    );
  }

  /*
  =======================================================
  Request Error
  =======================================================
  */

  if (statusError) {
    return (
      <div className="container py-5">
        {existingPaymentNotice}
        <Alert variant="danger">
          {getErrorMessage(
            statusError,
            isArabic
              ? "تعذر التحقق من حالة الدفع"
              : "Unable to check payment status",
          )}
        </Alert>

        <div className="d-flex gap-2">
          <Button
            onClick={() =>
              restartPollingRef.current?.({ resetAttempts: false })
            }
          >
            {isArabic ? "إعادة التحقق" : "Check again"}
          </Button>

          <Button
            variant="outline-secondary"
            onClick={() => navigate(`/booking/payment/${draftId}`)}
          >
            {isArabic ? "العودة إلى الدفع" : "Back to payment"}
          </Button>
        </div>
      </div>
    );
  }

  /*
  =======================================================
  Bank Transfer Proof Submitted
  =======================================================

  الوصول لهذه المرحلة يعني استلام إثبات التحويل ووضعه
  في المراجعة، وليس اعتماد المبلغ ماليًا قبل مراجعة الإدارة.
  =======================================================
  */

  if (isBankTransferSubmitted) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <BookingProgressTimeline
          currentStep="success"
          isArabic={isArabic}
          steps={bankTransferSubmittedSteps}
        />

        <Alert variant="success">
          <div className="fw-bold">
            {isArabic
              ? "تم إرسال التحويل للمراجعة"
              : "The transfer was submitted for review"}
          </div>

          <div className="mt-2">
            {isArabic
              ? "استلمنا بيانات الحوالة وإثبات الدفع، وسيتم تأكيد الحجز بعد اعتماد التحويل من الإدارة."
              : "We received the transfer details and proof. The booking will be confirmed after administrative review."}
          </div>
        </Alert>

        <div className="text-muted mb-3">
          {isArabic ? "الحالة الحالية:" : "Current status:"}{" "}
          <strong>{normalizedStatus}</strong>
        </div>

        <Button
          variant="outline-primary"
          onClick={() => navigate("/my-draft-bookings")}
        >
          {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
        </Button>
      </div>
    );
  }

  if (isCreditApprovalPending) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <BookingProgressTimeline currentStep="payment" isArabic={isArabic} />
        <Alert variant="info">
          <div className="fw-bold">
            {isArabic
              ? "تم استلام طلب الدفع الآجل"
              : "Your pay-later request was received"}
          </div>
          <div className="mt-2">
            {isArabic
              ? "الطلب بانتظار اعتماد الإدارة. لم يتم تحصيل مبلغ ولم يتم تأكيد الحجز بعد."
              : "The request is awaiting administrative approval. No amount has been collected and the booking is not confirmed yet."}
          </div>
        </Alert>
        <div className="text-muted mb-3">
          {isArabic ? "الحالة الحالية:" : "Current status:"}{" "}
          <strong>PENDING_APPROVAL</strong>
        </div>
        <Button
          variant="outline-primary"
          onClick={() => navigate("/my-draft-bookings")}
        >
          {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
        </Button>
      </div>
    );
  }

  if (isBankTransferProofPending) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <Alert variant="warning">
          <div className="fw-bold">
            {isArabic ? "التحويل البنكي بانتظار إثبات الدفع" : "Bank transfer proof is still required"}
          </div>
          <div className="mt-2">
            {isArabic
              ? "لم يتم إرسال الإيصال بعد. ارجع إلى الدفع واختر التحويل البنكي لمتابعة الطلب الحالي دون إنشاء معاملة جديدة."
              : "The receipt has not been submitted. Return to payment and select bank transfer to continue this existing request without creating another transaction."}
          </div>
        </Alert>
        <div className="d-flex flex-wrap gap-2">
          <Button onClick={() => navigate(`/booking/payment/${draftId}`)}>
            {isArabic ? "متابعة التحويل البنكي" : "Continue bank transfer"}
          </Button>
          <Button
            variant="outline-secondary"
            onClick={() => navigate("/my-draft-bookings")}
          >
            {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
          </Button>
        </div>
      </div>
    );
  }

  if (isManualApprovalPending) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <Alert variant="info">
          <div className="fw-bold">
            {isArabic ? "طلب الدفع بانتظار الاعتماد" : "Payment request is awaiting approval"}
          </div>
          <div className="mt-2">
            {isArabic
              ? "لم يتم تسجيل تحصيل مالي. يمكنك تحديث الحالة أو العودة إلى مسوداتك."
              : "No payment collection has been recorded. Check the status again or return to your drafts."}
          </div>
        </Alert>
        <div className="d-flex flex-wrap gap-2">
          <Button
            variant="outline-primary"
            disabled={statusLoading}
            onClick={() => restartPollingRef.current?.({ resetAttempts: true })}
          >
            {isArabic ? "تحديث الحالة" : "Refresh status"}
          </Button>
          <Button
            variant="outline-secondary"
            onClick={() => navigate("/my-draft-bookings")}
          >
            {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
          </Button>
        </div>
      </div>
    );
  }

  if (isCreditApprovedPendingCollection) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <Alert variant="success">
          <div className="fw-bold">
            {isArabic ? "تم اعتماد الدفع الآجل" : "Pay-later request approved"}
          </div>
          <div className="mt-2">
            {isArabic
              ? "تم تأكيد الحجز على الحساب. لم يتم تحصيل مبلغ بعد، وما زال الرصيد مستحقًا."
              : "The booking is confirmed on credit. No money has been collected yet and the balance remains due."}
          </div>
        </Alert>
        {paymentStatus?.bookingId ? (
          <Button
            onClick={() =>
              navigate(`/booking/${paymentStatus.bookingId}`, { replace: true })
            }
          >
            {isArabic ? "عرض الحجز" : "View booking"}
          </Button>
        ) : (
          <Button
            variant="outline-secondary"
            onClick={() => navigate("/my-draft-bookings")}
          >
            {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
          </Button>
        )}
      </div>
    );
  }

  if (isCreditProcessing) {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <Alert variant="warning">
          <div className="fw-bold">
            {isArabic ? "حالة طلب الدفع الآجل غير محسومة" : "Pay-later request status is unresolved"}
          </div>
          <div className="mt-2">
            {isArabic
              ? "لم يُسجل نجاح دفع أو اعتماد ائتماني. لا تبدأ طلبًا آخر؛ أعد الاستعلام عن المعاملة الحالية."
              : "No payment success or credit approval is recorded. Do not start another request; check this transaction again."}
          </div>
        </Alert>
        <Button
          disabled={statusLoading}
          onClick={() => restartPollingRef.current?.({ resetAttempts: true })}
        >
          {isArabic ? "إعادة الاستعلام عن الحالة" : "Check status again"}
        </Button>
      </div>
    );
  }

  /*
  =======================================================
  Authorized
  =======================================================

  التفويض حالة صحيحة مستقرة تنتظر Capture معتمدًا، وليست
  معالجة لحظية تستدعي polling تلقائيًا أو إعادة الدفع.
  =======================================================
  */

  if (normalizedStatus === "AUTHORIZED") {
    return (
      <div className="container py-5" dir={isArabic ? "rtl" : "ltr"}>
        {existingPaymentNotice}
        <Alert variant="success">
          <div className="fw-bold">
            {isArabic
              ? "تم تفويض عملية الدفع بنجاح"
              : "Payment authorized successfully"}
          </div>

          <div className="mt-2">
            {isArabic
              ? "تم التحقق من وسيلة الدفع وحجز المبلغ مؤقتًا. سيتم تأكيد الحجز بعد اعتماد عملية التحصيل."
              : "Your payment method was verified and the amount is temporarily authorized. The booking will be confirmed after payment capture is approved."}
          </div>

          <div className="mt-2 text-muted">
            {isArabic
              ? "لا يلزم إعادة الدفع أو إدخال بيانات البطاقة مرة أخرى."
              : "You do not need to pay again or re-enter your card details."}
          </div>
        </Alert>

        <div className="text-muted mb-3">
          {isArabic ? "الحالة الحالية:" : "Current status:"}{" "}
          <strong>AUTHORIZED</strong>
        </div>

        <div className="d-flex flex-wrap gap-2">
          <Button
            variant="outline-primary"
            onClick={() => navigate("/my-draft-bookings")}
          >
            {isArabic ? "العودة إلى مسوداتي" : "Back to my drafts"}
          </Button>

          <Button
            variant="outline-secondary"
            disabled={statusLoading}
            onClick={() =>
              restartPollingRef.current?.({ resetAttempts: true })
            }
          >
            {statusLoading && (
              <Spinner animation="border" size="sm" className="me-2" />
            )}
            {isArabic ? "تحديث الحالة" : "Refresh status"}
          </Button>
        </div>
      </div>
    );
  }

  /*
  =======================================================
  Success
  =======================================================
  */

  if (SUCCESS_STATUSES.has(normalizedStatus)) {
    /*
    ربما نجح الدفع لكن تحويل المسودة إلى حجز ما زال
    قيد التنفيذ.
    */

    if (!paymentStatus?.bookingId) {
      return (
        <div className="container py-5">
          {existingPaymentNotice}
          <Alert variant="info">
            {isArabic
              ? "تم تأكيد الدفع، ويجري الآن إنشاء الحجز."
              : "Payment is confirmed and the booking is being created."}
          </Alert>

          <div className="text-muted">
            {isArabic
              ? "سيتم تحديث الحالة تلقائيًا."
              : "The status will update automatically."}
          </div>
        </div>
      );
    }

    return (
      <div className="container py-5">
        {existingPaymentNotice}
        <Alert variant="success">
          {isArabic ? "تم الدفع بنجاح" : "Payment completed successfully"}
        </Alert>

        <Button
          onClick={() =>
            navigate(`/booking/${paymentStatus.bookingId}`, {
              replace: true,
            })
          }
        >
          {isArabic ? "عرض الحجز" : "View booking"}
        </Button>
      </div>
    );
  }

  /*
  =======================================================
  Failed Or Canceled
  =======================================================
  */

  if (FAILED_STATUSES.has(normalizedStatus)) {
    return (
      <div className="container py-5">
        {existingPaymentNotice}
        <Alert variant="danger">
          <div>
            {isArabic ? "لم تكتمل عملية الدفع" : "Payment was not completed"}
          </div>

          {paymentStatus?.failureMessage && (
            <div className="mt-2">{paymentStatus.failureMessage}</div>
          )}
        </Alert>

        <Button
          onClick={() =>
            navigate(`/booking/payment/${draftId}`, {
              replace: true,
            })
          }
        >
          {isArabic ? "إعادة المحاولة" : "Try again"}
        </Button>
      </div>
    );
  }

  /*
  =======================================================
  Processing
  =======================================================
  */

  return (
    <div className="container py-5">
      {existingPaymentNotice}
      <Alert variant={pollingTimedOut ? "info" : "warning"}>
        <div className="d-flex align-items-center gap-2">
          {statusLoading && <Spinner animation="border" size="sm" />}

          <span>
            {isArabic
              ? pollingTimedOut
                ? "تستغرق معالجة الدفع وقتًا أطول من المعتاد. يمكنك إعادة التحقق يدويًا."
                : "عملية الدفع قيد التحقق أو المعالجة"
              : pollingTimedOut
                ? "Payment is taking longer than usual. You can check again manually."
                : "Payment is being verified or processed"}
          </span>
        </div>
      </Alert>

      {normalizedStatus && (
        <div className="text-muted">
          {isArabic ? "الحالة الحالية:" : "Current status:"}{" "}
          <strong>{normalizedStatus}</strong>
        </div>
      )}

      {(pollingTimedOut || isCreditProcessing) && (
        <Button
          className="mt-3"
          onClick={() => restartPollingRef.current?.({ resetAttempts: true })}
        >
          {isArabic ? "إعادة التحقق" : "Check again"}
        </Button>
      )}
    </div>
  );
}

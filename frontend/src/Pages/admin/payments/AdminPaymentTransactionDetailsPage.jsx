import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import EmptyState from "../../../Components/shared/common/EmptyState";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import AttachmentPreviewCard from "../../../Components/shared/attachments/AttachmentPreviewCard";
import FileAttachmentUploader from "../../../Components/common/FileAttachmentUploader";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import {
  approveCredit,
  allocateAdvanceTopUpToCredit,
  approveAdvanceWithdrawal,
  approveBankTransfer,
  cancelPaymentTransaction,
  capturePaymentTransaction,
  clearSelectedPaymentTransaction,
  fetchPaymentTransactions,
  fetchPaymentTransactionDetails,
  refundPaymentTransaction,
  recordCreditCollection,
  confirmCreditCancellationRefund,
  rejectAdvanceWithdrawal,
  rejectCredit,
  rejectBankTransfer,
  verifyProviderPaymentTransaction,
  fetchAdvanceTopUpAllocationQuote,
  uploadAdvanceWithdrawalPayoutProof,
} from "../../../redux/payments/paymentTransactionSlice";
import { fetchBankAccounts } from "../../../redux/payments/bankAccountSlice";
import { formatDate, formatTime } from "../../../Utils/dateUtils";
import { handleApiError } from "../../../Utils/handleApiError";
import { formatPrice } from "../../../Utils/roundPrice";

const ACTIONS = Object.freeze({
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  APPROVE_CREDIT: "APPROVE_CREDIT",
  APPROVE_WITHDRAWAL: "APPROVE_WITHDRAWAL",
  REJECT_WITHDRAWAL: "REJECT_WITHDRAWAL",
  REJECT_CREDIT: "REJECT_CREDIT",
  CAPTURE: "CAPTURE",
  REFUND: "REFUND",
  CANCEL: "CANCEL",
});

const REQUIRED_REASON_ACTIONS = new Set([
  ACTIONS.REJECT,
  ACTIONS.REJECT_CREDIT,
  ACTIONS.REJECT_WITHDRAWAL,
  ACTIONS.REFUND,
  ACTIONS.CANCEL,
]);

const userName = (user) =>
  user?.name ||
  [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
  user?.username ||
  user?.email ||
  "—";

export const canCapturePaymentTransaction = (transaction) => {
  const status = String(transaction?.status || "").toUpperCase();
  const paymentMethodCode = String(
    transaction?.paymentMethodCode || "",
  ).toUpperCase();
  if (transaction?.providerCode) return status === "AUTHORIZED";

  // CREDIT means deferred payment. It must never be captured as cash merely
  // because it is a manual method; its approval workflow is intentionally
  // separate from recording an actual collection.
  return (
    paymentMethodCode === "CASH" &&
    (status === "PENDING_APPROVAL" ||
      (status === "CAPTURED" &&
        transaction?.draftBooking &&
        !transaction?.booking))
  );
};

export const canDecideCreditPaymentTransaction = ({
  transaction,
  operationBlocked = false,
  canManageCredit = false,
  now = Date.now(),
}) => {
  const approvalExpiresAt = new Date(
    transaction?.credit?.approvalExpiresAt || "",
  ).getTime();

  return (
    canManageCredit &&
    !operationBlocked &&
    String(transaction?.paymentMethodCode || "").toUpperCase() === "CREDIT" &&
    String(transaction?.status || "").toUpperCase() === "PENDING_APPROVAL" &&
    String(transaction?.credit?.approvalStatus || "").toUpperCase() ===
      "PENDING" &&
    Number.isFinite(approvalExpiresAt) &&
    approvalExpiresAt > now
  );
};

export const canRecordCreditCashCollection = ({
  transaction,
  operationBlocked = false,
  canManageCredit = false,
}) =>
  canManageCredit &&
  !operationBlocked &&
  String(transaction?.paymentMethodCode || "").toUpperCase() === "CREDIT" &&
  String(transaction?.status || "").toUpperCase() ===
    "APPROVED_PENDING_COLLECTION" &&
  String(transaction?.credit?.approvalStatus || "").toUpperCase() ===
    "APPROVED" &&
  Number(transaction?.booking?.remainingAmount || 0) > 0;

const getAvailablePaymentTransactionActions = ({
  transaction,
  operationBlocked,
  canManageCredit,
}) => {
  const status = String(transaction?.status || "").toUpperCase();
  const paymentMethodCode = String(
    transaction?.paymentMethodCode || "",
  ).toUpperCase();
  const isProviderPayment = Boolean(transaction?.providerCode);
  const canDecideCredit = canDecideCreditPaymentTransaction({
    transaction,
    operationBlocked,
    canManageCredit,
  });

  return {
    approve:
      !operationBlocked &&
      paymentMethodCode === "BANK_TRANSFER" &&
      [
        "PENDING_VERIFICATION",
        "PENDING_REVIEW",
        "PAID_PENDING_BOOKING",
      ].includes(status),
    reject:
      !operationBlocked &&
      paymentMethodCode === "BANK_TRANSFER" &&
      ["PENDING_VERIFICATION", "PENDING_REVIEW"].includes(status),
    approveCredit: canDecideCredit,
    rejectCredit: canDecideCredit,
    capture: !operationBlocked && canCapturePaymentTransaction(transaction),
    verify:
      !operationBlocked &&
      isProviderPayment &&
      ["INITIATED", "PROCESSING"].includes(status),
    refund:
      !operationBlocked &&
      ["CAPTURED", "SUCCESS", "PAID_PENDING_BOOKING"].includes(status),
    cancel:
      !operationBlocked &&
      [
        "INITIATED",
        "PENDING",
        "PENDING_PROOF",
        "PENDING_APPROVAL",
        "PENDING_VERIFICATION",
        "PENDING_REVIEW",
        "PROCESSING",
        "AUTHORIZED",
      ].includes(status),
  };
};

export default function AdminPaymentTransactionDetailsPage() {
  const { transactionId } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const [dialog, setDialog] = useState(null);
  const [collectionDraft, setCollectionDraft] = useState(null);
  const [collectionConfirmation, setCollectionConfirmation] = useState(null);
  const [collectionFiles, setCollectionFiles] = useState([]);
  const [cancellationRefundDraft, setCancellationRefundDraft] = useState(null);
  const [cancellationRefundConfirmation, setCancellationRefundConfirmation] =
    useState(null);
  const [allocationDraft, setAllocationDraft] = useState(null);
  const [allocationConfirmation, setAllocationConfirmation] = useState(null);
  const [payoutDraft, setPayoutDraft] = useState(null);
  const [payoutFiles, setPayoutFiles] = useState([]);
  const { isAdmin, isSuperAdmin } = useAuthorization();

  const {
    selectedTransaction: transaction,
    detailsLoading,
    operationLoading,
    error,
    filters,
    advanceAllocationQuote,
  } = useSelector((state) => state.paymentTransactions);
  const { bankAccountsList = [], listLoading: bankAccountsLoading } =
    useSelector((state) => state.bankAccounts || {});

  useEffect(() => {
    dispatch(fetchPaymentTransactionDetails(transactionId));
    return () => {
      dispatch(clearSelectedPaymentTransaction());
    };
  }, [dispatch, transactionId]);

  const purpose = String(transaction?.purpose || "").toUpperCase();
  const isAdvanceTopUp = purpose === "ADVANCE_TOP_UP";
  const isAdvanceWithdrawal = purpose === "ADVANCE_WITHDRAWAL";
  useEffect(() => {
    if (
      isAdvanceTopUp &&
      String(transaction?.status || "").toUpperCase() === "CAPTURED"
    ) {
      dispatch(fetchAdvanceTopUpAllocationQuote({ transactionId }));
    }
  }, [dispatch, isAdvanceTopUp, transaction?.status, transactionId]);

  const status = String(transaction?.status || "").toUpperCase();
  const operationStatus = String(
    transaction?.operationState?.status || "",
  ).toUpperCase();
  const operationBlocked = ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(
    operationStatus,
  );
  const availableActions = useMemo(
    () =>
      getAvailablePaymentTransactionActions({
        transaction,
        operationBlocked,
        canManageCredit: isAdmin,
      }),
    [isAdmin, operationBlocked, transaction],
  );
  const canRecordCashCollection = canRecordCreditCashCollection({
    transaction,
    operationBlocked,
    canManageCredit: isAdmin,
  });

  const timeline = useMemo(
    () =>
      [...(transaction?.timeline || [])].sort(
        (first, second) =>
          new Date(first.createdAt) - new Date(second.createdAt),
      ),
    [transaction?.timeline],
  );

  const dialogLabels = useMemo(
    () => ({
      [ACTIONS.APPROVE]: {
        ar: "اعتماد التحويل البنكي",
        en: "Approve bank transfer",
      },
      [ACTIONS.REJECT]: {
        ar: "رفض التحويل البنكي",
        en: "Reject bank transfer",
      },
      [ACTIONS.REJECT_CREDIT]: {
        ar: "رفض طلب الائتمان",
        en: "Reject credit request",
      },
      [ACTIONS.CAPTURE]: { ar: "تأكيد تحصيل الدفعة", en: "Capture payment" },
      [ACTIONS.REFUND]: { ar: "استرداد الدفعة", en: "Refund payment" },
      [ACTIONS.CANCEL]: { ar: "إلغاء معاملة الدفع", en: "Cancel payment" },
    }),
    [],
  );

  const actionFormConfig = useMemo(
    () => ({
      commonFields: [
        {
          name: "reason",
          labelAr: REQUIRED_REASON_ACTIONS.has(dialog) ? "السبب" : "ملاحظات",
          labelEn: REQUIRED_REASON_ACTIONS.has(dialog) ? "Reason" : "Notes",
          type: "textarea",
          rows: 3,
          col: 12,
          required: REQUIRED_REASON_ACTIONS.has(dialog),
        },
      ],
    }),
    [dialog],
  );

  const availableBankAccounts = useMemo(
    () =>
      bankAccountsList.filter(
        (account) =>
          account?.isActive !== false &&
          account?.isPublic !== false &&
          String(account?.currency || "").toUpperCase() ===
            String(transaction?.currency || "SAR").toUpperCase(),
      ),
    [bankAccountsList, transaction?.currency],
  );

  const collectionFormConfig = useMemo(
    () => ({
      conditionKey: "paymentMethodCode",
      commonFields: [
        {
          name: "amount",
          labelAr: "مبلغ التحصيل",
          labelEn: "Collection amount",
          type: "number",
          min: 0.01,
          step: 0.01,
          col: 6,
          required: true,
        },
        {
          name: "paymentMethodCode",
          labelAr: "طريقة التحصيل",
          labelEn: "Collection method",
          type: "select",
          options: [
            { value: "CASH", labelAr: "نقدي", labelEn: "Cash" },
            ...(availableBankAccounts.length
              ? [
                  {
                    value: "BANK_TRANSFER",
                    labelAr: "تحويل بنكي",
                    labelEn: "Bank transfer",
                  },
                ]
              : []),
          ],
          col: 6,
          required: true,
        },
      ],
      conditionalFields: {
        BANK_TRANSFER: [
          {
            name: "bankAccountId",
            labelAr: "الحساب البنكي المستلم",
            labelEn: "Receiving bank account",
            type: "select",
            options: availableBankAccounts.map((account) => ({
              value: account._id,
              labelAr: `${account.bankNameAr || account.bankNameEn} — ${account.iban || ""}`,
              labelEn: `${account.bankNameEn || account.bankNameAr} — ${account.iban || ""}`,
            })),
            col: 12,
            required: true,
            helpTextAr:
              "سينشئ النظام طلب إثبات تحويل؛ لن تتغير المديونية حتى تعتمد الإدارة الإيداع.",
            helpTextEn:
              "This creates a transfer-proof request. The debt remains unchanged until an administrator verifies the deposit.",
          },
          {
            name: "transferReference",
            labelAr: "مرجع التحويل البنكي",
            labelEn: "Bank transfer reference",
            type: "text",
            col: 12,
            required: false,
          },
        ],
      },
    }),
    [availableBankAccounts],
  );

  const allocationFormConfig = useMemo(
    () => ({
      commonFields: [
        {
          name: "creditTransactionId",
          labelAr: "المديونية المراد سدادها",
          labelEn: "Credit debt to settle",
          type: "select",
          required: true,
          col: 12,
          options: (advanceAllocationQuote?.outstandingCredit || []).map(
            (item) => ({
              value: item.transactionId,
              labelAr: `${item.bookingNumber || item.bookingId || "—"} — ${formatPrice(item.remainingAmount, item.currency)}`,
              labelEn: `${item.bookingNumber || item.bookingId || "—"} — ${formatPrice(item.remainingAmount, item.currency)}`,
            }),
          ),
        },
        {
          name: "creditAmount",
          labelAr: "مبلغ سداد CREDIT",
          labelEn: "CREDIT settlement amount",
          type: "number",
          min: 0.01,
          step: 0.01,
          required: true,
          col: 12,
          helpTextAr: `الحد الأقصى المؤكد من الخادم: ${formatPrice(advanceAllocationQuote?.maxCreditAllocation || 0, transaction?.currency || "SAR")}`,
          helpTextEn: `Server-confirmed maximum: ${formatPrice(advanceAllocationQuote?.maxCreditAllocation || 0, transaction?.currency || "SAR")}`,
        },
      ],
    }),
    [advanceAllocationQuote, transaction?.currency],
  );
  const payoutFormConfig = useMemo(
    () => ({
      commonFields: [
        {
          name: "payoutReference",
          labelAr: "مرجع الصرف",
          labelEn: "Payout reference",
          type: "text",
          required: true,
          col: 12,
        },
      ],
    }),
    [],
  );

  const reportOperationError = (operationError) => {
    const fallback = isArabic ? "تعذر تنفيذ العملية" : "Operation failed";
    const structuredMessage =
      typeof operationError === "string"
        ? operationError
        : typeof operationError?.message === "string"
          ? operationError.message
          : Object.values(operationError?.errors || {}).find(
              (value) => typeof value === "string",
            );
    const handledMessage = structuredMessage
      ? null
      : handleApiError(operationError, (value) => value, lang);

    toast.error(
      structuredMessage ||
        (typeof handledMessage === "string" ? handledMessage : fallback),
    );
  };

  const refreshDetails = () =>
    dispatch(fetchPaymentTransactionDetails(transactionId)).unwrap();

  const refreshCreditTransaction = async () => {
    await refreshDetails();
    try {
      await dispatch(fetchPaymentTransactions(filters)).unwrap();
    } catch {
      // The refreshed detail remains authoritative if the list query fails.
    }
  };

  const openCreditCollection = () => {
    const idempotencyKey =
      window.crypto?.randomUUID?.() ||
      `credit-collection-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    dispatch(
      fetchBankAccounts({
        page: 1,
        limit: 100,
        isActive: true,
        isPublic: true,
        currency: transaction?.currency || "SAR",
      }),
    );
    setCollectionDraft({
      amount: "",
      paymentMethodCode: "CASH",
      idempotencyKey,
    });
  };

  const requestCollectionConfirmation = ({
    amount,
    paymentMethodCode,
    bankAccountId,
    transferReference,
  } = {}) => {
    const normalizedAmount = Number(amount);
    const normalizedMethodCode = String(paymentMethodCode || "").toUpperCase();
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      toast.error(
        isArabic ? "أدخل مبلغ تحصيل صحيحًا" : "Enter a valid collection amount",
      );
      return;
    }
    if (!["CASH", "BANK_TRANSFER"].includes(normalizedMethodCode)) {
      toast.error(
        isArabic
          ? "اختر طريقة تحصيل صالحة"
          : "Select a valid collection method",
      );
      return;
    }
    if (normalizedMethodCode === "BANK_TRANSFER" && !bankAccountId) {
      toast.error(
        isArabic
          ? "اختر الحساب البنكي المستلم"
          : "Select the receiving bank account",
      );
      return;
    }
    if (
      normalizedMethodCode === "BANK_TRANSFER" &&
      collectionFiles.length &&
      !String(transferReference || "").trim()
    ) {
      toast.error(
        isArabic ? "أدخل مرجع التحويل مع الإثبات" : "Enter the transfer reference with the proof",
      );
      return;
    }
    setCollectionConfirmation({
      amount: normalizedAmount,
      paymentMethodCode: normalizedMethodCode,
      bankAccountId:
        normalizedMethodCode === "BANK_TRANSFER" ? bankAccountId : null,
      transferReference: String(transferReference || "").trim(),
      proofAttachments: collectionFiles,
      idempotencyKey: collectionDraft?.idempotencyKey,
    });
    setCollectionFiles([]);
    setCollectionDraft(null);
  };

  const confirmCreditCollection = async () => {
    if (!collectionConfirmation) return;
    try {
      await dispatch(
        recordCreditCollection({
          transactionId,
          amount: collectionConfirmation.amount,
          paymentMethodCode: collectionConfirmation.paymentMethodCode,
          bankAccountId: collectionConfirmation.bankAccountId,
          transferReference: collectionConfirmation.transferReference,
          proofAttachments: collectionConfirmation.proofAttachments,
          idempotencyKey: collectionConfirmation.idempotencyKey,
        }),
      ).unwrap();
      setCollectionConfirmation(null);
      toast.success(
        collectionConfirmation.paymentMethodCode === "BANK_TRANSFER"
          ? isArabic
            ? "تم إنشاء طلب إثبات التحويل البنكي"
            : "Bank-transfer proof request created"
          : isArabic
            ? "تم تسجيل التحصيل النقدي"
            : "Cash collection recorded",
      );
      await refreshCreditTransaction();
    } catch (collectionError) {
      reportOperationError(collectionError);
    }
  };

  const openCreditCancellationRefund = () => {
    const idempotencyKey =
      window.crypto?.randomUUID?.() ||
      `credit-cancellation-refund-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setCancellationRefundDraft({
      collectionTransactionId: "",
      refundMethod: "CASH",
      refundReference: "",
      idempotencyKey,
    });
  };

  const requestCreditCancellationRefundConfirmation = ({
    collectionTransactionId,
    refundMethod,
    refundReference = "",
  } = {}) => {
    const normalizedMethod = String(refundMethod || "").toUpperCase();
    if (
      !collectionTransactionId ||
      !["CASH", "BANK_TRANSFER", "ADVANCE_BALANCE"].includes(normalizedMethod)
    ) {
      toast.error(
        isArabic
          ? "اختر التحصيل ووجهة الاسترداد"
          : "Select the collection and refund destination",
      );
      return;
    }
    if (
      normalizedMethod === "BANK_TRANSFER" &&
      !String(refundReference).trim()
    ) {
      toast.error(
        isArabic
          ? "مرجع التحويل الصادر مطلوب"
          : "Outgoing transfer reference is required",
      );
      return;
    }
    setCancellationRefundConfirmation({
      collectionTransactionId,
      refundMethod: normalizedMethod,
      refundReference: String(refundReference).trim(),
      idempotencyKey: cancellationRefundDraft?.idempotencyKey,
    });
    setCancellationRefundDraft(null);
  };

  const confirmCreditCancellationRefundAction = async () => {
    if (!cancellationRefundConfirmation) return;
    try {
      await dispatch(
        confirmCreditCancellationRefund(cancellationRefundConfirmation),
      ).unwrap();
      setCancellationRefundConfirmation(null);
      toast.success(
        isArabic
          ? "تم تأكيد استرداد تسوية الائتمان"
          : "Credit cancellation refund confirmed",
      );
      await refreshCreditTransaction();
    } catch (refundError) {
      reportOperationError(refundError);
    }
  };

  const requestAllocationConfirmation = ({
    creditTransactionId,
    creditAmount,
  }) => {
    const amount = Number(creditAmount);
    if (!creditTransactionId || !Number.isFinite(amount) || amount <= 0) {
      toast.error(
        isArabic
          ? "اختر المديونية وأدخل مبلغًا صحيحًا"
          : "Select a debt and enter a valid amount",
      );
      return;
    }
    const selectedDebt = (advanceAllocationQuote?.outstandingCredit || []).find(
      (item) => String(item.transactionId) === String(creditTransactionId),
    );
    const maximumForDebt = Math.min(
      Number(advanceAllocationQuote?.remainingAllocatableAmount || 0),
      Number(selectedDebt?.remainingAmount || 0),
    );
    if (!selectedDebt || amount > maximumForDebt) {
      toast.error(
        isArabic
          ? `مبلغ التسوية لا يمكن أن يتجاوز ${formatPrice(maximumForDebt, transaction?.currency || "SAR")}`
          : `Settlement cannot exceed ${formatPrice(maximumForDebt, transaction?.currency || "SAR")}`,
      );
      return;
    }
    setAllocationConfirmation({
      creditTransactionId,
      creditAmount: amount,
      balanceAmount: Math.max(
        0,
        Number(advanceAllocationQuote?.receivedAmount || 0) - amount,
      ),
      idempotencyKey:
        window.crypto?.randomUUID?.() ||
        `advance-allocation-${transactionId}-${Date.now()}`,
    });
    setAllocationDraft(null);
  };
  const confirmAllocation = async () => {
    if (!allocationConfirmation) return;
    try {
      await dispatch(
        allocateAdvanceTopUpToCredit({
          transactionId,
          ...allocationConfirmation,
        }),
      ).unwrap();
      toast.success(
        isArabic ? "تم تخصيص التحصيل بنجاح" : "Top-up allocation completed",
      );
      setAllocationConfirmation(null);
      await refreshCreditTransaction();
      await dispatch(
        fetchAdvanceTopUpAllocationQuote({ transactionId }),
      ).unwrap();
    } catch (issue) {
      reportOperationError(issue);
    }
  };
  const openAdvanceTopUpAllocation = () => {
    const firstDebt = (advanceAllocationQuote?.outstandingCredit || [])[0];
    const amount = Math.min(
      Number(advanceAllocationQuote?.remainingAllocatableAmount || 0),
      Number(firstDebt?.remainingAmount || 0),
    );
    if (!firstDebt || amount <= 0) {
      toast.info(
        isArabic
          ? "لا توجد مديونية CREDIT مؤهلة لنفس العميل والعملة."
          : "No eligible CREDIT debt exists for the same customer and currency.",
      );
      return;
    }
    setAllocationDraft({
      creditTransactionId: firstDebt.transactionId,
      creditAmount: String(amount),
    });
  };
  const submitPayoutProof = async ({ payoutReference }) => {
    if (!payoutFiles.length) {
      toast.error(isArabic ? "أرفق إثبات الصرف" : "Attach payout evidence");
      return;
    }
    try {
      await dispatch(
        uploadAdvanceWithdrawalPayoutProof({
          transactionId,
          payoutReference,
          proofAttachments: payoutFiles,
        }),
      ).unwrap();
      setPayoutDraft(null);
      setPayoutFiles([]);
      toast.success(
        isArabic
          ? "تم حفظ إثبات الصرف؛ ما زال الاعتماد مطلوبًا."
          : "Payout proof saved; approval is still required.",
      );
      await refreshDetails();
    } catch (issue) {
      reportOperationError(issue);
    }
  };

  const executeAction = async ({ reason = "" } = {}) => {
    const payload = { transactionId };
    try {
      if (dialog === ACTIONS.APPROVE) {
        payload.notes = reason.trim();
        await dispatch(approveBankTransfer(payload)).unwrap();
      } else if (dialog === ACTIONS.REJECT) {
        payload.reason = reason.trim();
        await dispatch(rejectBankTransfer(payload)).unwrap();
      } else if (dialog === ACTIONS.APPROVE_CREDIT) {
        await dispatch(approveCredit(payload)).unwrap();
      } else if (dialog === ACTIONS.REJECT_CREDIT) {
        payload.reason = reason.trim();
        await dispatch(rejectCredit(payload)).unwrap();
      } else if (dialog === ACTIONS.CAPTURE) {
        payload.notes = reason.trim();
        await dispatch(capturePaymentTransaction(payload)).unwrap();
      } else if (dialog === ACTIONS.REFUND) {
        payload.reason = reason.trim();
        await dispatch(refundPaymentTransaction(payload)).unwrap();
      } else if (dialog === ACTIONS.CANCEL) {
        payload.reason = reason.trim();
        await dispatch(cancelPaymentTransaction(payload)).unwrap();
      } else if (dialog === ACTIONS.APPROVE_WITHDRAWAL) {
        await dispatch(
          approveAdvanceWithdrawal({
            transactionId,
            payoutReference: transaction?.transferReference || "",
          }),
        ).unwrap();
      } else if (dialog === ACTIONS.REJECT_WITHDRAWAL) {
        await dispatch(
          rejectAdvanceWithdrawal({ transactionId, reason: reason.trim() }),
        ).unwrap();
      }

      setDialog(null);
      toast.success(
        dialog === ACTIONS.APPROVE_CREDIT
          ? isArabic
            ? "تم اعتماد الائتمان وتأكيد الحجز دون تحصيل"
            : "Credit approved and the booking was confirmed without collection"
          : dialog === ACTIONS.REJECT_CREDIT
            ? isArabic
              ? "تم رفض طلب الائتمان"
              : "Credit request rejected"
            : isArabic
              ? "تم تنفيذ عملية الدفع بنجاح"
              : "Payment operation completed",
      );
      await refreshCreditTransaction();
    } catch (operationError) {
      reportOperationError(operationError);
    }
  };

  const verifyProviderPayment = async () => {
    try {
      await dispatch(
        verifyProviderPaymentTransaction({ transactionId }),
      ).unwrap();
      toast.success(
        isArabic ? "تم تحديث حالة الدفع" : "Payment status updated",
      );
      await refreshDetails();
    } catch (verificationError) {
      reportOperationError(verificationError);
    }
  };

  const isCreditTransaction =
    String(transaction?.paymentMethodCode || "").toUpperCase() === "CREDIT";
  const credit = isCreditTransaction ? transaction?.credit : null;
  const creditSummaryFields = credit
    ? [
        [
          isArabic ? "حالة اعتماد الائتمان" : "Credit approval status",
          <StatusBadge
            value={String(credit.approvalStatus || "").toLowerCase()}
            type="credit"
            isArabic={isArabic}
          />,
        ],
        [
          isArabic ? "قيمة طلب الائتمان" : "Credit request amount",
          formatPrice(transaction.amount, transaction.currency || "SAR"),
        ],
        [
          isArabic ? "المبلغ المدفوع" : "Paid amount",
          transaction.booking?.paidAmount == null
            ? "—"
            : formatPrice(
                transaction.booking.paidAmount,
                transaction.currency || "SAR",
              ),
        ],
        [
          isArabic ? "المبلغ المتبقي" : "Remaining amount",
          transaction.booking?.remainingAmount == null
            ? "—"
            : formatPrice(
                transaction.booking.remainingAmount,
                transaction.currency || "SAR",
              ),
        ],
        [
          isArabic ? "تاريخ الاستحقاق" : "Due date",
          credit.dueDate ? formatDate(credit.dueDate, { isArabic }) : "—",
        ],
        [
          isArabic ? "تنتهي مهلة الاعتماد" : "Approval expires at",
          credit.approvalExpiresAt
            ? formatDate(credit.approvalExpiresAt, { isArabic })
            : "—",
        ],
        [
          isArabic ? "سبب الرفض" : "Rejection reason",
          transaction.rejectionReason || "—",
        ],
      ]
    : [];
  const creditTransactionReference =
    transaction?.paymentReference ||
    transaction?.displayReference ||
    transaction?.transactionId ||
    transactionId;
  const creditCollections = transaction?.creditCollections?.items || [];
  const creditCollectionsHasMore = Boolean(
    transaction?.creditCollections?.hasMore,
  );
  const refundableCreditCollections = creditCollections.filter((item) =>
    ["CAPTURED", "SUCCESS"].includes(String(item.status || "").toUpperCase()),
  );
  const canConfirmCreditCancellationRefund =
    isAdmin &&
    isCreditTransaction &&
    String(credit?.cancellationSettlement?.status || "").toUpperCase() ===
      "REFUND_PENDING" &&
    refundableCreditCollections.length > 0;
  const cancellationRefundFormConfig = useMemo(
    () => ({
      conditionKey: "refundMethod",
      commonFields: [
        {
          name: "collectionTransactionId",
          labelAr: "التحصيل المراد استرداده",
          labelEn: "Collection to refund",
          type: "select",
          options: refundableCreditCollections.map((item) => ({
            value: item.transactionId,
            labelAr: `${formatPrice(item.amount, item.currency || transaction?.currency || "SAR")} — ${item.paymentMethodCode}`,
            labelEn: `${formatPrice(item.amount, item.currency || transaction?.currency || "SAR")} — ${item.paymentMethodCode}`,
          })),
          required: true,
          col: 12,
        },
        {
          name: "refundMethod",
          labelAr: "وجهة الاسترداد المعتمدة",
          labelEn: "Approved refund destination",
          type: "select",
          options: [
            { value: "CASH", labelAr: "نقدي", labelEn: "Cash" },
            {
              value: "BANK_TRANSFER",
              labelAr: "تحويل بنكي",
              labelEn: "Bank transfer",
            },
            {
              value: "ADVANCE_BALANCE",
              labelAr: "رصيد مقدم",
              labelEn: "Advance balance",
            },
          ],
          required: true,
          col: 12,
        },
      ],
      conditionalFields: {
        BANK_TRANSFER: [
          {
            name: "refundReference",
            labelAr: "مرجع التحويل الصادر",
            labelEn: "Outgoing transfer reference",
            type: "text",
            required: true,
            col: 12,
          },
        ],
      },
    }),
    [refundableCreditCollections, transaction?.currency],
  );
  const creditCollectionColumns = useMemo(
    () => [
      {
        header: isArabic ? "المبلغ" : "Amount",
        render: (item) =>
          formatPrice(
            item.amount,
            item.currency || transaction?.currency || "SAR",
          ),
      },
      { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
      {
        header: isArabic ? "الطريقة" : "Method",
        accessor: "paymentMethodCode",
      },
      {
        header: isArabic ? "الحالة" : "Status",
        render: (item) => (
          <StatusBadge
            value={String(item.status || "").toLowerCase()}
            type="payment"
            isArabic={isArabic}
          />
        ),
      },
      {
        header: isArabic ? "المرجع" : "Reference",
        render: (item) =>
          item.transferReference || item.paymentReference || "—",
      },
      {
        header: isArabic ? "التاريخ" : "Date",
        render: (item) =>
          formatDate(item.verifiedAt || item.transferDate || item.createdAt, {
            isArabic,
          }),
      },
      {
        header: isArabic ? "سبب الرفض" : "Rejection reason",
        render: (item) => item.rejectionReason || "—",
      },
      {
        header: isArabic ? "الإجراءات" : "Actions",
        exportable: false,
        render: (item) => (
          <ActionButton
            action="view"
            label={
              String(item.status || "").toUpperCase() === "PENDING_PROOF"
                ? isArabic
                  ? "بانتظار الإثبات"
                  : "Awaiting proof"
                : isArabic
                  ? "مراجعة"
                  : "Review"
            }
            onClick={() =>
              navigate(
                `/admin/payments/payment-transactions/${item.transactionId}`,
              )
            }
          />
        ),
      },
    ],
    [isArabic, navigate, transaction?.currency],
  );

  const summaryFields = transaction
    ? [
        [
          isArabic ? "صاحب الدفعة" : "Payer",
          userName(transaction.payer || transaction.customer),
        ],
        [
          isArabic ? "نوع الحساب" : "Account type",
          String(transaction.payer?.commercialProfile?.accountType || "CUSTOMER")
            .toUpperCase() === "AGENT"
            ? isArabic
              ? "وكيل"
              : "Agent"
            : isArabic
              ? "عميل"
              : "Customer",
        ],
        [
          isArabic ? "البريد الإلكتروني لصاحب الدفعة" : "Payer email",
          transaction.payer?.email || transaction.customer?.email || "—",
        ],
        [
          isArabic ? "الحالة" : "Status",
          <StatusBadge
            value={status.toLowerCase()}
            type="payment"
            isArabic={isArabic}
          />,
        ],
        [
          isArabic ? "مرجع الدفع" : "Payment reference",
          transaction.paymentReference || "—",
        ],
        [
          isArabic ? "مرجع المزود" : "Provider reference",
          transaction.providerReference || "—",
        ],
        [
          isArabic ? "المبلغ" : "Amount",
          formatPrice(transaction.amount, transaction.currency || "SAR"),
        ],
        [
          isArabic ? "طريقة الدفع" : "Payment method",
          transaction.paymentMethodCode || "—",
        ],
        [
          isArabic ? "غرض العملية" : "Transaction purpose",
          (() => {
            const purpose = String(
              transaction.purpose || "BOOKING_PAYMENT",
            ).toUpperCase();
            if (purpose === "ADVANCE_TOP_UP")
              return isArabic ? "شحن رصيد مقدم" : "Advance top-up";
            if (purpose === "ADVANCE_WITHDRAWAL")
              return isArabic
                ? "طلب سحب أو استرداد رصيد"
                : "Advance withdrawal/refund request";
            return isArabic ? "دفع حجز" : "Booking payment";
          })(),
        ],
        [
          isArabic ? "مزود الدفع" : "Payment provider",
          transaction.providerCode || "—",
        ],
        [
          isArabic ? "رقم الحجز" : "Booking number",
          transaction.bookingNumber ||
            transaction.booking?.bookingNumber ||
            "—",
        ],
        [
          isArabic ? "تاريخ الإنشاء" : "Created date",
          formatDate(transaction.createdAt, { isArabic }),
        ],
        [
          isArabic ? "وقت الإنشاء" : "Created time",
          formatTime(transaction.createdAt, { isArabic }),
        ],
        [
          isArabic ? "تم التحقق بواسطة" : "Verified by",
          userName(transaction.verifiedBy),
        ],
        [
          isArabic ? "تاريخ التحقق" : "Verified date",
          formatDate(transaction.verifiedAt, { isArabic }),
        ],
        [
          isArabic ? "وقت التحقق" : "Verified time",
          formatTime(transaction.verifiedAt, { isArabic }),
        ],
        ...creditSummaryFields,
      ]
    : [];

  return (
    <div
      className="container-fluid position-relative py-4"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <LoadingOverlay
        show={detailsLoading && !transaction}
        text={
          isArabic
            ? "جاري تحميل تفاصيل المعاملة..."
            : "Loading transaction details..."
        }
      />

      <PageHeader
        titleAr="تفاصيل معاملة الدفع"
        titleEn="Payment Transaction Details"
        subtitleAr={transaction?.paymentReference || transactionId}
        subtitleEn={transaction?.paymentReference || transactionId}
        actions={
          transaction ? (
            <AdminPageActions>
              {availableActions.approve && (
                <ActionButton
                  action="activate"
                  label={
                    status === "PAID_PENDING_BOOKING"
                      ? isArabic
                        ? "استكمال إنشاء الحجز"
                        : "Complete booking creation"
                      : isArabic
                        ? "اعتماد التحويل"
                        : "Approve transfer"
                  }
                  onClick={() => setDialog(ACTIONS.APPROVE)}
                />
              )}
              {availableActions.reject && (
                <ActionButton
                  action="deactivate"
                  label={isArabic ? "رفض التحويل" : "Reject transfer"}
                  onClick={() => setDialog(ACTIONS.REJECT)}
                />
              )}
              {availableActions.approveCredit && (
                <ActionButton
                  action="activate"
                  disabled={operationLoading}
                  label={isArabic ? "اعتماد الائتمان" : "Approve credit"}
                  onClick={() => setDialog(ACTIONS.APPROVE_CREDIT)}
                />
              )}
              {availableActions.rejectCredit && (
                <ActionButton
                  action="deactivate"
                  disabled={operationLoading}
                  label={isArabic ? "رفض الائتمان" : "Reject credit"}
                  onClick={() => setDialog(ACTIONS.REJECT_CREDIT)}
                />
              )}
              {canRecordCashCollection && (
                <ActionButton
                  action="apply"
                  disabled={operationLoading}
                  label={isArabic ? "تسجيل تحصيل" : "Record collection"}
                  onClick={openCreditCollection}
                />
              )}
              {isAdvanceTopUp &&
                advanceAllocationQuote?.eligible &&
                isAdmin && (
                  <ActionButton
                    action="apply"
                    disabled={
                      operationLoading ||
                      !(advanceAllocationQuote.outstandingCredit || []).length
                    }
                    label={
                      isArabic ? "توزيع على مديونية" : "Allocate to credit"
                    }
                    onClick={openAdvanceTopUpAllocation}
                  />
                )}
              {isAdvanceWithdrawal &&
                status === "PENDING_APPROVAL" &&
                isSuperAdmin && (
                  <>
                    <ActionButton
                      action="view"
                      disabled={operationLoading}
                      label={
                        isArabic ? "رفع إثبات الصرف" : "Upload payout proof"
                      }
                      onClick={() =>
                        setPayoutDraft({
                          payoutReference: transaction?.transferReference || "",
                        })
                      }
                    />
                    <ActionButton
                      action="activate"
                      disabled={operationLoading}
                      label={isArabic ? "اعتماد الصرف" : "Approve payout"}
                      onClick={() => setDialog(ACTIONS.APPROVE_WITHDRAWAL)}
                    />
                    <ActionButton
                      action="deactivate"
                      disabled={operationLoading}
                      label={isArabic ? "رفض السحب" : "Reject withdrawal"}
                      onClick={() => setDialog(ACTIONS.REJECT_WITHDRAWAL)}
                    />
                  </>
                )}
              {availableActions.capture && (
                <ActionButton
                  action="apply"
                  label={
                    transaction?.paymentMethodCode === "CASH"
                      ? status === "CAPTURED"
                        ? isArabic
                          ? "إكمال الحجز"
                          : "Complete booking"
                        : isArabic
                          ? "تأكيد استلام النقد"
                          : "Confirm cash receipt"
                      : isArabic
                        ? "تأكيد التحصيل"
                        : "Capture"
                  }
                  onClick={() => setDialog(ACTIONS.CAPTURE)}
                />
              )}
              {availableActions.verify && (
                <ActionButton
                  action="view"
                  disabled={operationLoading}
                  label={isArabic ? "التحقق من الدفع" : "Verify payment"}
                  onClick={verifyProviderPayment}
                />
              )}
              {availableActions.refund && (
                <ActionButton
                  action="default"
                  label={isArabic ? "استرداد" : "Refund"}
                  onClick={() => setDialog(ACTIONS.REFUND)}
                />
              )}
              {availableActions.cancel && (
                <ActionButton
                  action="delete"
                  label={isArabic ? "إلغاء المعاملة" : "Cancel transaction"}
                  onClick={() => setDialog(ACTIONS.CANCEL)}
                />
              )}
            </AdminPageActions>
          ) : null
        }
      />

      <ErrorOverlay show={Boolean(error)} message={error} />

      {!detailsLoading && !error && !transaction && (
        <EmptyState
          title={
            isArabic
              ? "معاملة الدفع غير موجودة"
              : "Payment transaction not found"
          }
        />
      )}

      {transaction && !error && (
        <div className="d-grid gap-4">
          {operationBlocked && (
            <div className="alert alert-warning mb-0" role="status">
              {operationStatus === "UNKNOWN"
                ? isArabic
                  ? "نتيجة العملية لدى مزود الدفع غير محسومة. أُوقفت إعادة المحاولة الآلية لحين التسوية."
                  : "The provider operation outcome is ambiguous. Automatic retry is blocked until reconciliation."
                : isArabic
                  ? "توجد عملية مالية قيد المعالجة لدى مزود الدفع."
                  : "A financial operation is currently being processed by the payment provider."}
            </div>
          )}
          <PublicSectionCard
            title={isArabic ? "ملخص المعاملة" : "Transaction summary"}
            subtitle={
              isArabic
                ? "البيانات التشغيلية الآمنة للمعاملة."
                : "Safe operational transaction data."
            }
          >
            <dl className="row g-3 mb-0">
              {summaryFields.map(([label, value]) => (
                <div className="col-12 col-md-6 col-xl-4" key={label}>
                  <dt className="small text-muted mb-1">{label}</dt>
                  <dd className="mb-0 fw-semibold text-break">{value}</dd>
                </div>
              ))}
            </dl>
            {transaction.bookingId && (
              <div className="mt-4">
                <ActionButton
                  action="view"
                  label={isArabic ? "فتح الحجز 360°" : "Open Booking 360°"}
                  onClick={() =>
                    navigate(
                      `/admin/operations/bookings/${transaction.bookingId}`,
                    )
                  }
                />
              </div>
            )}
          </PublicSectionCard>

          <PublicSectionCard
            title={isArabic ? "مرفقات التحويل" : "Transfer attachments"}
            subtitle={
              isArabic
                ? "الإيصالات والمستندات التي أرسلها العميل لاعتماد التحويل."
                : "Receipts and documents submitted by the customer for transfer approval."
            }
          >
            {transaction.proofAttachments?.length ? (
              <div className="row g-3">
                {transaction.proofAttachments.map((attachment, index) => (
                  <div
                    className="col-12 col-sm-6 col-xl-4"
                    key={attachment.publicId || attachment.url || index}
                  >
                    <AttachmentPreviewCard
                      label={
                        attachment.name ||
                        (isArabic
                          ? `إيصال التحويل ${index + 1}`
                          : `Transfer receipt ${index + 1}`)
                      }
                      value={attachment}
                      isArabic={isArabic}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title={
                  isArabic
                    ? "لم يرفق العميل إيصالًا للتحويل"
                    : "No transfer receipt was submitted"
                }
              />
            )}
          </PublicSectionCard>

          {isCreditTransaction && (
            <PublicSectionCard
              title={
                isArabic ? "سجل تحصيلات المديونية" : "Credit collection history"
              }
              subtitle={
                creditCollectionsHasMore
                  ? isArabic
                    ? "يعرض هذا الجدول آخر 20 عملية فقط؛ ليس السجل المالي الكامل."
                    : "This table shows the latest 20 entries only; it is not the complete financial ledger."
                  : isArabic
                    ? "التحصيلات المسجلة مرتبطة بهذه المديونية الائتمانية."
                    : "Recorded collections linked to this credit debt."
              }
            >
              {creditCollectionsHasMore && (
                <div className="alert alert-info mb-3" role="status">
                  {isArabic
                    ? "يوجد المزيد من عمليات التحصيل خارج الحد المعروض."
                    : "Additional collection records exist beyond the displayed limit."}
                </div>
              )}
              {canConfirmCreditCancellationRefund && (
                <div className="mb-3">
                  <ActionButton
                    action="default"
                    disabled={operationLoading}
                    label={
                      isArabic
                        ? "تأكيد استرداد تسوية الإلغاء"
                        : "Confirm cancellation refund"
                    }
                    onClick={openCreditCancellationRefund}
                  />
                </div>
              )}
              <UniversalTable
                columns={creditCollectionColumns}
                data={creditCollections}
                lang={lang}
                getRowKey={(item) => item.transactionId}
                emptyMessage={
                  isArabic ? "لا توجد تحصيلات مسجلة" : "No collections recorded"
                }
              />
            </PublicSectionCard>
          )}

          {isAdvanceTopUp && advanceAllocationQuote && (
            <PublicSectionCard
              title={
                isArabic ? "توزيع الشحن المؤكد" : "Confirmed top-up allocation"
              }
              subtitle={
                isArabic
                  ? "القيم المعروضة من الخادم، ويعاد التحقق منها عند التنفيذ."
                  : "Values come from the server and are checked again on execution."
              }
            >
              <dl className="row g-3 mb-0">
                {[
                  [
                    isArabic ? "المبلغ المؤكد" : "Confirmed amount",
                    advanceAllocationQuote.receivedAmount,
                  ],
                  [
                    isArabic ? "المخصص للمديونية" : "Allocated to credit",
                    advanceAllocationQuote.allocatedCreditAmount,
                  ],
                  [
                    isArabic ? "المتبقي للتخصيص" : "Remaining allocatable",
                    advanceAllocationQuote.remainingAllocatableAmount,
                  ],
                ].map(([label, value]) => (
                  <div className="col-12 col-md-4" key={label}>
                    <dt className="small text-muted">{label}</dt>
                    <dd className="mb-0 fw-semibold">
                      {formatPrice(value || 0, transaction.currency || "SAR")}
                    </dd>
                  </div>
                ))}
              </dl>
              {advanceAllocationQuote.eligible && (
                <div className="mt-4 rounded-3 border bg-light p-3">
                  <h3 className="h6 mb-3">
                    {isArabic ? "مديونيات CREDIT المؤهلة للتسوية" : "Eligible CREDIT debts"}
                  </h3>
                  {advanceAllocationQuote.outstandingCredit?.length ? (
                    <div className="d-grid gap-2">
                      {advanceAllocationQuote.outstandingCredit.map((debt) => (
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 rounded-2 border bg-white px-3 py-2" key={debt.transactionId}>
                          <span className="fw-semibold">{debt.bookingNumber || debt.bookingId || "—"}</span>
                          <span dir="ltr">{formatPrice(debt.remainingAmount, debt.currency || transaction.currency || "SAR")}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mb-0 small text-muted">
                      {isArabic
                        ? "لا توجد مديونية مؤهلة لنفس العميل ونفس العملة؛ لا يمكن توزيع هذا الشحن على مديونية أخرى."
                        : "No eligible debt exists for the same customer and currency; this top-up cannot be allocated to another account's debt."}
                    </p>
                  )}
                </div>
              )}
              {!advanceAllocationQuote.eligible && (
                <p className="mb-0 mt-3 text-muted">
                  {isArabic
                    ? "لا يمكن تخصيص هذه العملية مرة أخرى."
                    : "This transaction is not eligible for another allocation."}
                </p>
              )}
            </PublicSectionCard>
          )}

          {isAdvanceWithdrawal && isSuperAdmin && (
            <PublicSectionCard
              title={
                isArabic
                  ? "إثبات الصرف الإداري"
                  : "Administrative payout evidence"
              }
              subtitle={
                isArabic
                  ? "لا يظهر هذا الإثبات لصاحب الرصيد."
                  : "This evidence is not exposed to the balance owner."
              }
            >
              {transaction.payoutAttachments?.length ? (
                <div className="row g-3">
                  {transaction.payoutAttachments.map((attachment, index) => (
                    <div
                      className="col-12 col-sm-6 col-xl-4"
                      key={attachment.publicId || attachment.url || index}
                    >
                      <AttachmentPreviewCard
                        label={
                          attachment.name ||
                          (isArabic
                            ? `إثبات صرف ${index + 1}`
                            : `Payout proof ${index + 1}`)
                        }
                        value={attachment}
                        isArabic={isArabic}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title={
                    isArabic
                      ? "لم يُرفع إثبات صرف بعد"
                      : "No payout proof uploaded yet"
                  }
                />
              )}
            </PublicSectionCard>
          )}

          <PublicSectionCard
            title={isArabic ? "سجل الأحداث" : "Events timeline"}
            subtitle={
              isArabic
                ? "مرتب زمنيًا من الأقدم إلى الأحدث."
                : "Ordered chronologically from oldest to newest."
            }
          >
            {timeline.length ? (
              <div className="d-grid gap-3">
                {timeline.map((event, index) => (
                  <article
                    key={`${event.eventCode}-${event.createdAt}-${index}`}
                    className="rounded-3 border bg-light p-3"
                  >
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <strong>
                        {event.eventCode ||
                          (isArabic ? "حدث دفع" : "Payment event")}
                      </strong>
                      <time
                        dateTime={event.createdAt}
                        className="d-flex flex-column text-muted"
                      >
                        <span>{formatDate(event.createdAt, { isArabic })}</span>
                        <small>
                          {formatTime(event.createdAt, { isArabic })}
                        </small>
                      </time>
                    </div>
                    <div className="mt-2 d-flex flex-wrap align-items-center gap-2">
                      <StatusBadge
                        value={String(event.fromStatus || "").toLowerCase()}
                        type="payment"
                        isArabic={isArabic}
                      />
                      <span aria-hidden="true">→</span>
                      <StatusBadge
                        value={String(event.toStatus || "").toLowerCase()}
                        type="payment"
                        isArabic={isArabic}
                      />
                    </div>
                    {event.message && (
                      <p className="mb-0 mt-2 text-muted">{event.message}</p>
                    )}
                    <small className="d-block mt-2 text-muted">
                      {isArabic ? "نفذ بواسطة: " : "Performed by: "}
                      {userName(event.createdBy)}
                    </small>
                  </article>
                ))}
              </div>
            ) : (
              <EmptyState
                title={isArabic ? "لا توجد أحداث مسجلة" : "No events recorded"}
              />
            )}
          </PublicSectionCard>
        </div>
      )}

      <ConfirmDialog
        show={dialog === ACTIONS.APPROVE_CREDIT}
        onHide={() => setDialog(null)}
        onConfirm={() => executeAction()}
        loading={operationLoading}
        variant="success"
        title={isArabic ? "اعتماد طلب الائتمان" : "Approve credit request"}
        message={
          isArabic
            ? `المعاملة ${creditTransactionReference}: سيتم تأكيد الحجز بقيمة ${formatPrice(transaction?.amount, transaction?.currency || "SAR")} دون تحصيل، وتسجيل المبلغ كمديونية مستحقة.`
            : `Transaction ${creditTransactionReference}: this confirms the booking for ${formatPrice(transaction?.amount, transaction?.currency || "SAR")} without collecting payment and records it as an outstanding balance.`
        }
        confirmText={isArabic ? "نعم، اعتماد الائتمان" : "Yes, approve credit"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />

      <ConfirmDialog
        show={Boolean(allocationConfirmation)}
        onHide={() => !operationLoading && setAllocationConfirmation(null)}
        onConfirm={confirmAllocation}
        loading={operationLoading}
        variant="success"
        title={isArabic ? "تأكيد توزيع الشحن" : "Confirm top-up allocation"}
        message={
          isArabic
            ? `سيُسدد ${formatPrice(allocationConfirmation?.creditAmount || 0, transaction?.currency || "SAR")} من المديونية المختارة، ويبقى ${formatPrice(allocationConfirmation?.balanceAmount || 0, transaction?.currency || "SAR")} في الرصيد المقدم. يعيد الخادم التحقق قبل التنفيذ.`
            : `${formatPrice(allocationConfirmation?.creditAmount || 0, transaction?.currency || "SAR")} will settle the selected debt and ${formatPrice(allocationConfirmation?.balanceAmount || 0, transaction?.currency || "SAR")} remains in advance balance. The server rechecks before execution.`
        }
        confirmText={isArabic ? "تأكيد التوزيع" : "Confirm allocation"}
      />

      <ConfirmDialog
        show={Boolean(collectionConfirmation)}
        onHide={() => !operationLoading && setCollectionConfirmation(null)}
        onConfirm={confirmCreditCollection}
        loading={operationLoading}
        variant="success"
        title={
          collectionConfirmation?.paymentMethodCode === "BANK_TRANSFER"
            ? isArabic
              ? "إنشاء طلب تحويل بنكي"
              : "Create bank-transfer request"
            : isArabic
              ? "تأكيد التحصيل النقدي"
              : "Confirm cash collection"
        }
        message={
          collectionConfirmation?.paymentMethodCode === "BANK_TRANSFER"
            ? isArabic
              ? `سيُنشأ طلب تحويل بقيمة ${formatPrice(collectionConfirmation?.amount, transaction?.currency || "SAR")} لصاحب المعاملة. لن تنخفض المديونية أو الائتمان المستخدم قبل اعتماد إثبات الإيداع.`
              : `A transfer-proof request for ${formatPrice(collectionConfirmation?.amount, transaction?.currency || "SAR")} will be created for the transaction owner. The debt and used credit remain unchanged until the deposit is verified.`
            : isArabic
              ? `هل تؤكد استلام ${formatPrice(collectionConfirmation?.amount, transaction?.currency || "SAR")} نقدًا؟ سيخفض ذلك المديونية والحد الائتماني المستخدم بعد نجاح التسجيل.`
              : `Do you confirm receipt of ${formatPrice(collectionConfirmation?.amount, transaction?.currency || "SAR")} in cash? The debt and used credit will be reduced after successful recording.`
        }
        confirmText={
          collectionConfirmation?.paymentMethodCode === "BANK_TRANSFER"
            ? isArabic
              ? "نعم، إنشاء الطلب"
              : "Yes, create request"
            : isArabic
              ? "نعم، تم الاستلام"
              : "Yes, cash received"
        }
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />

      <UniversalFormModal
        show={Boolean(collectionDraft)}
        onHide={() => !operationLoading && setCollectionDraft(null)}
        onSave={requestCollectionConfirmation}
        config={collectionFormConfig}
        initialData={
          collectionDraft || { amount: "", paymentMethodCode: "CASH" }
        }
        errors={{}}
        loading={operationLoading || bankAccountsLoading}
        titleAr="تسجيل تحصيل للمديونية"
        titleEn="Record credit collection"
        afterFormContent={
          <FileAttachmentUploader
            name="proofAttachments"
            labelAr="سند قبض أو إثبات تحويل (اختياري)"
            labelEn="Receipt or transfer proof (optional)"
            maxFiles={3}
            maxSizeMB={10}
            acceptedTypes=".pdf,.jpg,.jpeg,.png"
            initialFiles={collectionFiles}
            onChange={setCollectionFiles}
          />
        }
      />

      <UniversalFormModal
        show={Boolean(cancellationRefundDraft)}
        onHide={() => !operationLoading && setCancellationRefundDraft(null)}
        onSave={requestCreditCancellationRefundConfirmation}
        config={cancellationRefundFormConfig}
        initialData={
          cancellationRefundDraft || {
            collectionTransactionId: "",
            refundMethod: "CASH",
            refundReference: "",
          }
        }
        errors={{}}
        loading={operationLoading}
        titleAr="تأكيد استرداد تسوية الإلغاء"
        titleEn="Confirm cancellation settlement refund"
      />

      <ConfirmDialog
        show={Boolean(cancellationRefundConfirmation)}
        onHide={() =>
          !operationLoading && setCancellationRefundConfirmation(null)
        }
        onConfirm={confirmCreditCancellationRefundAction}
        loading={operationLoading}
        variant="warning"
        title={isArabic ? "تأكيد صرف الاسترداد" : "Confirm refund payout"}
        message={
          cancellationRefundConfirmation?.refundMethod === "BANK_TRANSFER"
            ? isArabic
              ? `سيُسجل الاسترداد بالتحويل البنكي وفق المرجع ${cancellationRefundConfirmation.refundReference}. لا يمكن تكرار الصرف بنفس العملية.`
              : `The refund will be recorded as a bank transfer with reference ${cancellationRefundConfirmation.refundReference}. The operation cannot be paid twice.`
            : isArabic
              ? "سيُسجل الاسترداد على التحصيل المختار مرة واحدة فقط بعد تحقق الخادم من تسوية الإلغاء."
              : "The refund is recorded once against the selected collection after the server revalidates the cancellation settlement."
        }
        confirmText={isArabic ? "تأكيد الصرف" : "Confirm payout"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />

      <UniversalFormModal
        show={Boolean(allocationDraft)}
        onHide={() => !operationLoading && setAllocationDraft(null)}
        onSave={requestAllocationConfirmation}
        config={allocationFormConfig}
        initialData={
          allocationDraft || { creditTransactionId: "", creditAmount: "" }
        }
        errors={{}}
        loading={operationLoading}
        titleAr="توزيع شحن على CREDIT"
        titleEn="Allocate top-up to credit"
      />

      <UniversalFormModal
        show={Boolean(payoutDraft)}
        onHide={() => !operationLoading && setPayoutDraft(null)}
        onSave={submitPayoutProof}
        config={payoutFormConfig}
        initialData={payoutDraft || { payoutReference: "" }}
        errors={{}}
        loading={operationLoading}
        titleAr="إثبات الصرف الخارجي"
        titleEn="External payout proof"
        afterFormContent={
          <FileAttachmentUploader
            name="proofAttachments"
            labelAr="مرفق إثبات الصرف"
            labelEn="Payout evidence"
            maxFiles={3}
            maxSizeMB={10}
            acceptedTypes=".pdf,.jpg,.jpeg,.png"
            initialFiles={payoutFiles}
            onChange={setPayoutFiles}
          />
        }
      />

      <UniversalFormModal
        show={Boolean(dialog) && dialog !== ACTIONS.APPROVE_CREDIT}
        onHide={() => setDialog(null)}
        onSave={executeAction}
        config={actionFormConfig}
        initialData={{ reason: "" }}
        errors={{}}
        loading={operationLoading}
        titleAr={
          dialog === ACTIONS.CAPTURE &&
          transaction?.paymentMethodCode === "CASH"
            ? status === "CAPTURED"
              ? "إكمال الحجز"
              : "تأكيد استلام النقد"
            : dialogLabels[dialog]?.ar || "تأكيد العملية"
        }
        titleEn={
          dialog === ACTIONS.CAPTURE &&
          transaction?.paymentMethodCode === "CASH"
            ? status === "CAPTURED"
              ? "Complete booking"
              : "Confirm cash receipt"
            : dialogLabels[dialog]?.en || "Confirm operation"
        }
      />
    </div>
  );
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import ActionButton from "../../../Components/common/buttons/ActionButton";
import EntityFilter from "../../../Components/common/EntityFilter";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import FileAttachmentUploader from "../../../Components/common/FileAttachmentUploader";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import {
  createAdvanceBalanceCashTopUp,
  fetchAdvanceTopUpBankAccounts,
  fetchAdminAdvanceBalanceAccounts,
  fetchAdminAdvanceBalanceLedger,
} from "../../../redux/payments/advanceBalanceSlice";
import { fetchUsers } from "../../../redux/auth/usersSlice";
import { formatDate } from "../../../Utils/dateUtils";
import { formatPrice } from "../../../Utils/roundPrice";
import {
  CURRENCY_OPTIONS,
  DEFAULT_CURRENCY,
} from "../../../constants/currencies";

const initialFilters = {
  page: 1,
  limit: 20,
  search: "",
  accountType: "",
  currency: "",
};

export const updateAdvanceBalanceFilters = (currentFilters, update) => {
  const nextFilters =
    typeof update === "function" ? update(currentFilters) : update;
  return {
    ...nextFilters,
    page: 1,
    limit: currentFilters.limit,
  };
};

export default function AdminAdvanceBalancesPage() {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const dispatch = useDispatch();
  const [filters, setFilters] = useState(initialFilters);
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [topUpDraft, setTopUpDraft] = useState(null);
  const [topUpConfirmation, setTopUpConfirmation] = useState(null);
  const [topUpFiles, setTopUpFiles] = useState([]);
  const [recipientSearch, setRecipientSearch] = useState("");
  const [topUpCurrency, setTopUpCurrency] = useState("");
  const {
    adminAccounts,
    adminPagination,
    adminLedger,
    adminLedgerPagination,
    adminLoading,
    adminLedgerLoading,
    topUpLoading,
    error,
  } = useSelector((state) => state.advanceBalance || {});
  const { usersList = [], loading: usersLoading = {} } = useSelector(
    (state) => state.users || {},
  );
  const { bankAccounts = [], bankAccountsLoading } = useSelector(
    (state) => state.advanceBalance || {},
  );

  useEffect(() => {
    dispatch(fetchAdminAdvanceBalanceAccounts(filters));
  }, [dispatch, filters]);
  useEffect(() => {
    if (!selectedAccount?._id) return;
    const refreshedAccount = (adminAccounts || []).find(
      (account) => String(account._id) === String(selectedAccount._id),
    );
    if (refreshedAccount && refreshedAccount !== selectedAccount) {
      setSelectedAccount(refreshedAccount);
    }
  }, [adminAccounts, selectedAccount]);
  useEffect(() => {
    if (!selectedAccount?._id) return;
    const refreshedAccount = (adminAccounts || []).find(
      (account) => String(account._id) === String(selectedAccount._id),
    );
    if (refreshedAccount && refreshedAccount !== selectedAccount) {
      setSelectedAccount(refreshedAccount);
    }
  }, [adminAccounts, selectedAccount]);
  const handleRecipientSearch = useCallback((search) => {
    setRecipientSearch(search);
  }, []);
  const handleRecipientMenuOpen = useCallback(() => {
    if (!usersList.length && !usersLoading.fetch) {
      void dispatch(
        fetchUsers({ page: 1, limit: 100, search: recipientSearch }),
      );
    }
  }, [dispatch, recipientSearch, usersList.length, usersLoading.fetch]);
  useEffect(() => {
    if (topUpDraft) {
      void dispatch(
        fetchUsers({ page: 1, limit: 100, search: recipientSearch }),
      );
    }
  }, [dispatch, recipientSearch, topUpDraft]);
  useEffect(() => {
    if (selectedAccount?._id)
      dispatch(
        fetchAdminAdvanceBalanceLedger({
          accountId: selectedAccount._id,
          page: 1,
          limit: 20,
        }),
      );
  }, [dispatch, selectedAccount?._id]);

  const filterConfig = useMemo(
    () => ({
      search: {
        col: 4,
        placeholder: isArabic ? "اسم أو بريد المستخدم" : "User name or email",
      },
      accountType: {
        type: "select",
        col: 3,
        placeholder: isArabic ? "نوع الحساب" : "Account type",
        options: [
          { value: "CUSTOMER", label: isArabic ? "عميل" : "Customer" },
          { value: "AGENT", label: isArabic ? "وكيل" : "Agent" },
        ],
      },
      currency: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "العملة" : "Currency",
        options: CURRENCY_OPTIONS,
      },
    }),
    [isArabic],
  );
  const accountColumns = useMemo(
    () => [
      {
        header: isArabic ? "المستخدم" : "User",
        render: (row) =>
          row.user?.name ||
          [row.user?.firstName, row.user?.lastName].filter(Boolean).join(" ") ||
          row.user?.username ||
          row.user?.email ||
          "—",
      },
      {
        header: isArabic ? "النوع" : "Type",
        render: (row) => row.user?.accountType || "CUSTOMER",
      },
      {
        header: isArabic ? "المتاح" : "Available",
        render: (row) => formatPrice(row.availableAmount, row.currency),
      },
      {
        header: isArabic ? "شحن قيد الاعتماد" : "Top-up pending approval",
        render: (row) =>
          row.pendingTopUpCount ? (
            <div>
              <strong className="text-amber-700">
                {formatPrice(row.pendingTopUpAmount, row.currency)}
              </strong>
              <small className="d-block text-muted">
                {isArabic
                  ? `${row.pendingTopUpCount} طلب بانتظار المراجعة`
                  : `${row.pendingTopUpCount} request(s) awaiting review`}
              </small>
            </div>
          ) : (
            <span className="text-muted">—</span>
          ),
      },
      {
        header: isArabic ? "المحجوز" : "Reserved",
        render: (row) => formatPrice(row.reservedAmount, row.currency),
      },
      { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
      {
        header: isArabic ? "الإجراء" : "Action",
        exportable: false,
        render: (row) => (
          <ActionButton
            action="view"
            label={isArabic ? "الحركات" : "Ledger"}
            onClick={() => setSelectedAccount(row)}
          />
        ),
      },
    ],
    [isArabic],
  );
  const ledgerColumns = useMemo(
    () => [
      {
        header: isArabic ? "النوع" : "Type",
        render: (row) => row.entryType || row.sourceType || "—",
      },
      { header: isArabic ? "الاتجاه" : "Direction", accessor: "direction" },
      {
        header: isArabic ? "المبلغ" : "Amount",
        render: (row) => formatPrice(row.amount, row.currency),
      },
      {
        header: isArabic ? "المصدر" : "Source",
        render: (row) => row.sourceType || "—",
      },
      {
        header: isArabic ? "المرجع" : "Reference",
        render: (row) => row.sourceId || "—",
      },
      {
        header: isArabic ? "التاريخ" : "Date",
        render: (row) => formatDate(row.createdAt, { isArabic }),
      },
    ],
    [isArabic],
  );
  const pendingTopUpColumns = useMemo(
    () => [
      {
        header: isArabic ? "المبلغ المطلوب" : "Requested amount",
        render: (row) => formatPrice(row.amount, row.currency),
      },
      {
        header: isArabic ? "الحالة" : "Status",
        render: (row) =>
          ({
            PENDING_PROOF: isArabic
              ? "بانتظار إثبات التحويل"
              : "Proof required",
            PENDING_VERIFICATION: isArabic
              ? "بانتظار التحقق"
              : "Pending verification",
            PENDING_REVIEW: isArabic ? "بانتظار المراجعة" : "Pending review",
          })[row.status] ||
          row.status ||
          "—",
      },
      {
        header: isArabic ? "مرجع التحويل" : "Transfer reference",
        render: (row) => row.transferReference || row.paymentReference || "—",
      },
      {
        header: isArabic ? "تاريخ الطلب" : "Requested at",
        render: (row) => formatDate(row.createdAt, { isArabic }),
      },
    ],
    [isArabic],
  );
  const userLabel = (user) =>
    user?.name ||
    [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
    user?.username ||
    user?.email ||
    "—";
  const recipientOptions = useMemo(() => {
    const selectedUser = selectedAccount?.user;
    const optionsUsers =
      selectedUser &&
      !usersList.some((user) => String(user._id) === String(selectedUser._id))
        ? [selectedUser, ...usersList]
        : usersList;
    return optionsUsers.map((user) => ({
      value: user._id,
      labelAr: `${userLabel(user)} — ${user.email || ""}`,
      labelEn: `${userLabel(user)} — ${user.email || ""}`,
    }));
  }, [selectedAccount?.user, usersList]);
  const topUpConfig = useMemo(
    () => ({
      conditionKey: "paymentMethodCode",
      commonFields: [
        {
          name: "userId",
          labelAr: "العميل أو الوكيل",
          labelEn: "Customer or agent",
          type: "searchable-select",
          searchableOptions: true,
          options: recipientOptions,
          onSearch: handleRecipientSearch,
          onMenuOpen: handleRecipientMenuOpen,
          loading: usersLoading.fetch,
          noOptionsMessage: isArabic
            ? "لا يوجد عميل أو وكيل مطابق"
            : "No matching customer or agent",
          loadingMessage: isArabic
            ? "جارٍ تحميل المستخدمين..."
            : "Loading users...",
          col: 12,
          required: true,
        },
        {
          name: "amount",
          labelAr: "مبلغ الشحن",
          labelEn: "Top-up amount",
          type: "number",
          min: 0.01,
          step: 0.01,
          col: 6,
          required: true,
        },
        {
          name: "currency",
          labelAr: "العملة",
          labelEn: "Currency",
          type: "select",
          options: CURRENCY_OPTIONS,
          onValueChange: ({ next }) => ({ ...next, bankAccountId: "" }),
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
            {
              value: "BANK_TRANSFER",
              labelAr: "تحويل بنكي",
              labelEn: "Bank transfer",
            },
          ],
          col: 12,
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
            options: bankAccounts
              .filter(
                (account) =>
                  String(account.currency || "").toUpperCase() ===
                  topUpCurrency,
              )
              .map((account) => ({
                value: account._id,
                labelAr: `${account.bankNameAr || account.bankNameEn} — ${account.iban || ""}`,
                labelEn: `${account.bankNameEn || account.bankNameAr} — ${account.iban || ""}`,
              })),
            col: 12,
            required: true,
          },
          {
            name: "transferReference",
            labelAr: "مرجع التحويل",
            labelEn: "Transfer reference",
            type: "text",
            col: 12,
            required: false,
          },
        ],
      },
    }),
    [
      bankAccounts,
      handleRecipientMenuOpen,
      handleRecipientSearch,
      isArabic,
      recipientOptions,
      topUpCurrency,
      usersLoading.fetch,
    ],
  );
  const handleTopUpFormStateChange = useCallback(
    (formState) => {
      const currency = String(formState?.currency || "")
        .trim()
        .toUpperCase();
      if (!currency || currency === topUpCurrency) return;
      setTopUpCurrency(currency);
      dispatch(fetchAdvanceTopUpBankAccounts({ currency }));
    },
    [dispatch, topUpCurrency],
  );
  const openTopUp = (account = null) => {
    const currency = account?.currency || DEFAULT_CURRENCY;
    dispatch(fetchAdvanceTopUpBankAccounts({ currency }));
    setTopUpFiles([]);
    setRecipientSearch("");
    setTopUpCurrency(currency);
    setTopUpDraft({
      userId: account?.user?._id || "",
      amount: "",
      currency,
      paymentMethodCode: "CASH",
      bankAccountId: "",
      transferReference: "",
      idempotencyKey:
        window.crypto?.randomUUID?.() ||
        `advance-topup-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    });
  };
  const requestTopUpConfirmation = (payload = {}) => {
    const amount = Number(payload.amount);
    const method = String(payload.paymentMethodCode || "").toUpperCase();
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(
        isArabic ? "أدخل مبلغ شحن صحيحًا" : "Enter a valid top-up amount",
      );
      return;
    }
    if (method === "BANK_TRANSFER" && !payload.bankAccountId) {
      toast.error(
        isArabic
          ? "اختر الحساب البنكي المستلم"
          : "Select the receiving bank account",
      );
      return;
    }
    if (
      method === "BANK_TRANSFER" &&
      topUpFiles.length &&
      !String(payload.transferReference || "").trim()
    ) {
      toast.error(
        isArabic
          ? "أدخل مرجع التحويل مع الإثبات"
          : "Enter the transfer reference with the proof",
      );
      return;
    }
    setTopUpConfirmation({
      ...payload,
      amount,
      paymentMethodCode: method,
      proofAttachments: topUpFiles,
      idempotencyKey: topUpDraft?.idempotencyKey,
    });
    setTopUpFiles([]);
    setTopUpDraft(null);
  };
  const confirmTopUp = async () => {
    if (!topUpConfirmation) return;
    try {
      await dispatch(createAdvanceBalanceCashTopUp(topUpConfirmation)).unwrap();
      toast.success(
        topUpConfirmation.paymentMethodCode === "BANK_TRANSFER"
          ? isArabic
            ? "تم إنشاء طلب التحويل؛ لن يزداد الرصيد قبل الاعتماد."
            : "Transfer request created; balance remains unchanged until approval."
          : isArabic
            ? "تم تسجيل الشحن النقدي بعد تأكيد الاستلام."
            : "Cash top-up was recorded after confirmed receipt.",
      );
      setTopUpConfirmation(null);
      dispatch(fetchAdminAdvanceBalanceAccounts(filters));
      if (selectedAccount?._id)
        dispatch(
          fetchAdminAdvanceBalanceLedger({
            accountId: selectedAccount._id,
            page: 1,
            limit: 20,
          }),
        );
    } catch (issue) {
      toast.error(
        issue?.message ||
          (isArabic ? "تعذر تسجيل الشحن" : "Unable to record top-up"),
      );
    }
  };
  return (
    <div
      className="container-fluid position-relative py-4"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <PageHeader
        titleAr="الأرصدة المقدمة"
        titleEn="Advance Balances"
        subtitleAr="إدارة الشحن والحركات دون تعديل مباشر على الرصيد."
        subtitleEn="Manage top-ups and ledger movements without direct balance edits."
        actions={
          <ActionButton
            action="add"
            label={isArabic ? "شحن رصيد" : "Top up balance"}
            onClick={() => openTopUp()}
          />
        }
      />
      <EntityFilter
        filters={filters}
        setFilters={(update) =>
          setFilters((currentFilters) =>
            updateAdvanceBalanceFilters(currentFilters, update),
          )
        }
        config={filterConfig}
      />
      <LoadingOverlay
        show={adminLoading}
        text={isArabic ? "جارٍ تحميل الحسابات..." : "Loading accounts..."}
      />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!error && (
        <UniversalTable
          columns={accountColumns}
          data={adminAccounts || []}
          lang={isArabic ? "ar" : "en"}
          emptyMessage={
            isArabic ? "لا توجد حسابات رصيد" : "No advance-balance accounts"
          }
        />
      )}
      {adminPagination && (
        <div className="mt-4">
          <PaginationComponent
            total={adminPagination.total || 0}
            page={adminPagination.page || 1}
            limit={adminPagination.limit || 20}
            totalPages={adminPagination.pages || 0}
            onPageChange={(page) => setFilters({ ...filters, page })}
            onLimitChange={(limit) =>
              setFilters({ ...filters, page: 1, limit })
            }
          />
        </div>
      )}
      {selectedAccount && (
        <PublicSectionCard
          className="mt-4"
          title={isArabic ? "حركات الرصيد" : "Balance ledger"}
          subtitle={selectedAccount.user?.email || selectedAccount.currency}
        >
          {selectedAccount.pendingTopUpCount > 0 && (
            <section className="mb-4 rounded-app border border-amber-200 bg-amber-50 p-app-4">
              <h3 className="mb-1 text-base font-bold text-amber-900">
                {isArabic
                  ? "شحنات بانتظار الاعتماد"
                  : "Top-ups awaiting approval"}
              </h3>
              <p className="mb-3 text-sm text-amber-800">
                {isArabic
                  ? `المبلغ الظاهر أدناه لم يُضف إلى الرصيد المتاح بعد، وسيُضاف بعد التحقق من التحويل واعتماده. الإجمالي المعلّق: ${formatPrice(selectedAccount.pendingTopUpAmount, selectedAccount.currency)}.`
                  : `These amounts are not part of the available balance yet. They will be credited after transfer review and approval. Pending total: ${formatPrice(selectedAccount.pendingTopUpAmount, selectedAccount.currency)}.`}
              </p>
              <UniversalTable
                columns={pendingTopUpColumns}
                data={selectedAccount.pendingTopUps || []}
                lang={isArabic ? "ar" : "en"}
                emptyMessage={
                  isArabic ? "لا توجد شحنات معلقة" : "No pending top-ups"
                }
              />
            </section>
          )}
          <div className="mb-3">
            <ActionButton
              action="apply"
              label={isArabic ? "شحن هذا المستخدم" : "Top up this user"}
              disabled={topUpLoading}
              onClick={() => openTopUp(selectedAccount)}
            />
          </div>
          <LoadingOverlay
            show={adminLedgerLoading}
            text={isArabic ? "جارٍ تحميل الحركات..." : "Loading ledger..."}
          />
          <UniversalTable
            columns={ledgerColumns}
            data={adminLedger || []}
            lang={isArabic ? "ar" : "en"}
            emptyMessage={isArabic ? "لا توجد حركات" : "No ledger entries"}
          />
          {adminLedgerPagination && (
            <div className="mt-3">
              <PaginationComponent
                total={adminLedgerPagination.total || 0}
                page={adminLedgerPagination.page || 1}
                limit={adminLedgerPagination.limit || 20}
                totalPages={adminLedgerPagination.pages || 0}
                onPageChange={(page) =>
                  dispatch(
                    fetchAdminAdvanceBalanceLedger({
                      accountId: selectedAccount._id,
                      page,
                      limit: adminLedgerPagination.limit || 20,
                    }),
                  )
                }
                onLimitChange={(limit) =>
                  dispatch(
                    fetchAdminAdvanceBalanceLedger({
                      accountId: selectedAccount._id,
                      page: 1,
                      limit,
                    }),
                  )
                }
              />
            </div>
          )}
        </PublicSectionCard>
      )}
      <UniversalFormModal
        show={Boolean(topUpDraft)}
        onHide={() => !topUpLoading && setTopUpDraft(null)}
        onSave={requestTopUpConfirmation}
        config={topUpConfig}
        initialData={topUpDraft || {}}
        loading={topUpLoading || bankAccountsLoading || usersLoading.fetch}
        onFormStateChange={handleTopUpFormStateChange}
        titleAr="شحن رصيد مقدم"
        titleEn="Create advance-balance top-up"
        afterFormContent={
          <FileAttachmentUploader
            name="proofAttachments"
            labelAr="سند قبض أو إثبات تحويل (اختياري)"
            labelEn="Receipt or transfer proof (optional)"
            maxFiles={3}
            maxSizeMB={10}
            acceptedTypes=".pdf,.jpg,.jpeg,.png"
            initialFiles={topUpFiles}
            onChange={setTopUpFiles}
          />
        }
      />
      <ConfirmDialog
        show={Boolean(topUpConfirmation)}
        onHide={() => !topUpLoading && setTopUpConfirmation(null)}
        onConfirm={confirmTopUp}
        loading={topUpLoading}
        variant="success"
        title={
          topUpConfirmation?.paymentMethodCode === "BANK_TRANSFER"
            ? isArabic
              ? "تأكيد طلب التحويل البنكي"
              : "Confirm bank-transfer request"
            : isArabic
              ? "تأكيد استلام النقد"
              : "Confirm cash receipt"
        }
        message={
          topUpConfirmation?.paymentMethodCode === "BANK_TRANSFER"
            ? isArabic
              ? "لن يزداد الرصيد قبل مراجعة إثبات التحويل واعتماده."
              : "The balance will not increase until the transfer proof is reviewed and approved."
            : isArabic
              ? "سيُسجل التحصيل النقدي ويُضاف الرصيد داخل معاملة مالية ذرية."
              : "The confirmed cash collection will be posted in one atomic financial transaction."
        }
        confirmText={isArabic ? "تأكيد" : "Confirm"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import PageHeader from "../../../Components/layout/PageHeader";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import PaginationComponent from "../../../Components/common/Pagination";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import buildPaymentConfigurationFormConfig from "../../../Components/common/ModalForms/payments/paymentConfigurationFormConfig";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import { extractFieldErrors } from "../../../Utils/formData/extractFieldErrors";
import { handleApiError } from "../../../Utils/handleApiError";

import {
  fetchPaymentConfigurations,
  createPaymentConfiguration,
  updatePaymentConfiguration,
  updatePaymentConfigurationStatus,
  deletePaymentConfiguration,
  selectPaymentConfigurations,
  selectPaymentConfigurationPagination,
  selectPaymentConfigurationLoading,
  selectPaymentConfigurationActionLoading,
  selectPaymentConfigurationError,
  selectPaymentConfigurationFieldErrors,
} from "../../../redux/payments/paymentConfigurationSlice";
import {
  PAYMENT_SECTION_OPTIONS,
  isPaymentMethodAvailableForConfiguration,
} from "../../../constants/payments/paymentConfigurationConstants";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import { formatPrice } from "../../../Utils/roundPrice";
import { apiGetPaymentCurrencySettings, apiUpdatePaymentCurrencySettings, apiGetPaymentExchangeRates, apiCreatePaymentExchangeRate, apiSetPaymentExchangeRateStatus } from "../../../services/api/admin/paymentConfiguration";

const EMPTY_LOOKUP = [];

const PAGE_LIMIT = 10;
const INITIAL_FILTERS = {
  search: "",
  sectionCode: "",
  paymentMethodCode: "",
  configurationType: "",
  isActive: "",
};
const CONFIGURATION_TYPE_OPTIONS = [
  { value: "PROVIDER", labelAr: "مزود دفع", labelEn: "Provider" },
  { value: "BANK_ACCOUNT", labelAr: "حساب بنكي", labelEn: "Bank Account" },
  { value: "MANUAL", labelAr: "يدوي", labelEn: "Manual" },
];
const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "مفعّل", labelEn: "Active" },
  { value: "false", labelAr: "غير مفعّل", labelEn: "Inactive" },
];
export const buildPaymentConfigurationListQuery = (filters, page, limit) => ({
  ...filters,
  page,
  limit,
});
const getId = (item) => item?._id || item?.id || null;
const relationId = (value) => value?._id || value?.id || value || "";
const relationIds = (values) =>
  Array.isArray(values) ? values.map(relationId).filter(Boolean) : [];
const dateForForm = (value) => (value ? String(value).slice(0, 10) : "");
const CREDIT_POLICY_DEFAULTS = {
  customer: {
    enabled: false,
    defaultGrantEnabled: false,
    defaultLimitMode: "LIMITED",
    defaultCreditLimit: 0,
    defaultTermsDays: 30,
    currency: "SAR",
  },
  agent: {
    enabled: false,
    defaultLimitMode: "LIMITED",
    defaultCreditLimit: 0,
    defaultTermsDays: 30,
    currency: "SAR",
  },
  overdue: {
    graceDays: 0,
    reminderEnabled: false,
    reminderLeadDays: 0,
    reminderIntervalDays: 7,
  },
};
const normalizeCreditPolicy = (value = {}) => ({
  customer: { ...CREDIT_POLICY_DEFAULTS.customer, ...(value?.customer || {}) },
  agent: { ...CREDIT_POLICY_DEFAULTS.agent, ...(value?.agent || {}) },
  overdue: { ...CREDIT_POLICY_DEFAULTS.overdue, ...(value?.overdue || {}) },
});
export const buildCreditGrantDetailFields = (policy = {}, isArabic = true) => {
  const normalized = normalizeCreditPolicy(policy);
  const customer = normalized.customer;
  const agent = normalized.agent;
  const fields = [];

  if (customer.defaultGrantEnabled)
    fields.push(
      {
        label: isArabic ? "مبلغ المنحة الافتراضية" : "Default grant amount",
        value:
          customer.defaultLimitMode === "UNLIMITED"
            ? isArabic
              ? "غير محدود"
              : "Unlimited"
            : formatPrice(
                customer.defaultCreditLimit,
                customer.currency || "SAR",
              ),
      },
      {
        label: isArabic ? "مهلة السداد الافتراضية" : "Default repayment term",
        value: `${customer.defaultTermsDays} ${isArabic ? "يوم" : "days"}`,
      },
    );
  if (agent.enabled)
    fields.push(
      {
        label: isArabic ? "حد الوكلاء الافتراضي" : "Agent default limit",
        value:
          agent.defaultLimitMode === "UNLIMITED"
            ? isArabic
              ? "غير محدود"
              : "Unlimited"
            : formatPrice(agent.defaultCreditLimit, agent.currency || "SAR"),
      },
      {
        label: isArabic
          ? "مهلة الوكلاء الافتراضية"
          : "Agent default repayment term",
        value: `${agent.defaultTermsDays} ${isArabic ? "يوم" : "days"}`,
      },
    );
  return fields;
};
const isCreditConfiguration = (item = {}) =>
  String(item?.paymentMethodCode || "").toUpperCase() === "CREDIT";
const isAdvanceBalanceConfiguration = (item = {}) =>
  String(item?.paymentMethodCode || "").toUpperCase() === "ADVANCE_BALANCE";
const normalizeAdvanceBalancePolicy = (value = {}) => ({
  customer: { enabled: Boolean(value?.customer?.enabled) },
  agent: { enabled: Boolean(value?.agent?.enabled) },
});
const prepareForForm = (item = {}) => ({
  ...item,
  providerId: relationId(item.providerId),
  bankAccountIds: relationIds(item.bankAccountIds),
  supportedCurrencies: Array.isArray(item.supportedCurrencies)
    ? item.supportedCurrencies
    : ["SAR"],
  availableFrom: dateForForm(item.availableFrom),
  availableUntil: dateForForm(item.availableUntil),
  creditPolicy: normalizeCreditPolicy(item.creditPolicy),
  advanceBalancePolicy: normalizeAdvanceBalancePolicy(
    item.advanceBalancePolicy,
  ),
});
const prepareClone = (item) => {
  const prepared = prepareForForm(item);
  ["_id", "id", "createdAt", "updatedAt", "createdBy", "updatedBy"].forEach(
    (key) => delete prepared[key],
  );
  return { ...prepared, isActive: false };
};
const preparePayload = (formData) => {
  const state = formData?.formState || formData || {};
  const payload = {
    ...state,
    providerId: relationId(state.providerId) || null,
    bankAccountIds: Array.isArray(state.bankAccountIds)
      ? state.bankAccountIds
      : [],
    supportedCurrencies: Array.isArray(state.supportedCurrencies)
      ? state.supportedCurrencies
      : [],
    minimumAmount:
      state.minimumAmount === "" || state.minimumAmount == null
        ? null
        : Number(state.minimumAmount),
    maximumAmount:
      state.maximumAmount === "" || state.maximumAmount == null
        ? null
        : Number(state.maximumAmount),
    sortOrder: Number(state.sortOrder) || 0,
    availableFrom: state.availableFrom || null,
    availableUntil: state.availableUntil || null,
    isActive: state.isActive !== false,
    requiresAttachment: Boolean(state.requiresAttachment),
    requiresReference: Boolean(state.requiresReference),
  };
  if (isCreditConfiguration(state)) {
    const policy = normalizeCreditPolicy(state.creditPolicy);
    payload.creditPolicy = {
      customer: {
        enabled: Boolean(policy.customer.enabled),
        defaultGrantEnabled: Boolean(policy.customer.defaultGrantEnabled),
        defaultLimitMode:
          policy.customer.defaultLimitMode === "UNLIMITED"
            ? "UNLIMITED"
            : "LIMITED",
        defaultCreditLimit:
          policy.customer.defaultCreditLimit === ""
            ? 0
            : Number(policy.customer.defaultCreditLimit || 0),
        defaultTermsDays:
          policy.customer.defaultTermsDays === ""
            ? 0
            : Number(policy.customer.defaultTermsDays || 0),
        currency: policy.customer.currency || "SAR",
      },
      agent: {
        enabled: Boolean(policy.agent.enabled),
        defaultLimitMode:
          policy.agent.defaultLimitMode === "UNLIMITED"
            ? "UNLIMITED"
            : "LIMITED",
        defaultCreditLimit:
          policy.agent.defaultCreditLimit === ""
            ? 0
            : Number(policy.agent.defaultCreditLimit || 0),
        defaultTermsDays:
          policy.agent.defaultTermsDays === ""
            ? 0
            : Number(policy.agent.defaultTermsDays || 0),
        currency: policy.agent.currency || "SAR",
      },
      overdue: {
        graceDays: Number(policy.overdue.graceDays || 0),
        reminderEnabled: Boolean(policy.overdue.reminderEnabled),
        reminderLeadDays: Number(policy.overdue.reminderLeadDays || 0),
        reminderIntervalDays: Number(policy.overdue.reminderIntervalDays || 7),
      },
    };
  } else {
    delete payload.creditPolicy;
  }
  if (isAdvanceBalanceConfiguration(state)) {
    const policy = normalizeAdvanceBalancePolicy(state.advanceBalancePolicy);
    payload.advanceBalancePolicy = {
      customer: { enabled: Boolean(policy.customer.enabled) },
      agent: { enabled: Boolean(policy.agent.enabled) },
    };
  } else {
    delete payload.advanceBalancePolicy;
  }
  [
    "displayNameAr",
    "displayNameEn",
    "instructionsAr",
    "instructionsEn",
  ].forEach((key) => {
    if (typeof payload[key] === "string" && !payload[key].trim())
      delete payload[key];
  });
  return payload;
};

export default function AdminPaymentConfigurationsPage({
  creditOnly = false,
  embedded = false,
  onCreditPolicySaved = undefined,
}) {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const { isSuperAdmin } = useAuthorization();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const [currencySettings, setCurrencySettings] = useState(null);
  const [currencyError, setCurrencyError] = useState("");
  const [currencySaving, setCurrencySaving] = useState(false);
  const [exchangeRates, setExchangeRates] = useState([]);
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [exchangeConfirm, setExchangeConfirm] = useState(null);
  const [exchangeBusy, setExchangeBusy] = useState(false);
  const [exchangeError, setExchangeError] = useState("");
  const refreshExchangeRates = async () => { const response = await apiGetPaymentExchangeRates(); setExchangeRates(response.data); };
  useEffect(() => {
    if (creditOnly) return undefined;
    let active = true;
    apiGetPaymentCurrencySettings().then((response) => { if (active) setCurrencySettings(response.data); }).catch(() => { if (active) setCurrencyError(isArabic ? "تعذر تحميل عملات الدفع" : "Unable to load payment currencies"); });
    apiGetPaymentExchangeRates().then((response) => { if (active) setExchangeRates(response.data); }).catch(() => { if (active) setExchangeError(isArabic ? "تعذر تحميل أسعار الصرف" : "Unable to load exchange rates"); });
    return () => { active = false; };
  }, [creditOnly, isArabic]);
  const saveCurrencySettings = async () => {
    setCurrencySaving(true); setCurrencyError("");
    try { const response = await apiUpdatePaymentCurrencySettings({ enabledCurrencies: currencySettings.enabledCurrencies, defaultCurrency: currencySettings.defaultCurrency }); setCurrencySettings(response.data); }
    catch (_error) { setCurrencyError(isArabic ? "تعذر حفظ عملات الدفع؛ تأكد من تفعيل العملة الافتراضية" : "Unable to save payment currencies; enable the default currency"); }
    finally { setCurrencySaving(false); }
  };
  const saveExchangeRate = async (data) => {
    setExchangeBusy(true); setExchangeError("");
    try {
      await apiCreatePaymentExchangeRate({ ...data, validFrom: new Date(data.validFrom).toISOString(), validUntil: new Date(data.validUntil).toISOString() });
      await refreshExchangeRates(); setExchangeOpen(false);
    } catch (_error) { setExchangeError(isArabic ? "تعذر الحفظ: تحقق من السعر والعملات والفترة وعدم التداخل." : "Unable to save: check the rate, currencies, period, and overlaps."); }
    finally { setExchangeBusy(false); }
  };
  const confirmExchangeStatus = async () => {
    setExchangeBusy(true); setExchangeError("");
    try { await apiSetPaymentExchangeRateStatus(exchangeConfirm.id, !exchangeConfirm.isActive); await refreshExchangeRates(); setExchangeConfirm(null); }
    catch (_error) { setExchangeError(isArabic ? "تعذر تغيير الحالة؛ تحقق من الصلاحية والتداخل." : "Unable to change status; check expiry and overlaps."); }
    finally { setExchangeBusy(false); }
  };
  const configurations = useSelector(selectPaymentConfigurations);
  const pagination = useSelector(selectPaymentConfigurationPagination);
  const loading = useSelector(selectPaymentConfigurationLoading);
  const actionLoading = useSelector(selectPaymentConfigurationActionLoading);
  const error = useSelector(selectPaymentConfigurationError);
  const sliceFieldErrors = useSelector(selectPaymentConfigurationFieldErrors);
  const { lookups, loadLookup } = useAdminLookups();
  const paymentMethods = lookups.paymentMethod || EMPTY_LOOKUP;
  const paymentProviders = lookups.paymentProvider || EMPTY_LOOKUP;
  const [filters, setFilters] = useState(() => ({
    ...INITIAL_FILTERS,
    paymentMethodCode: creditOnly ? "CREDIT" : "",
  }));
  const [currentPage, setCurrentPage] = useState(1);
  const [pageLimit, setPageLimit] = useState(PAGE_LIMIT);
  const [creditConfirmation, setCreditConfirmation] = useState(null);
  const crud = useAdminEntityCrudState();
  const {
    showModal,
    showDetails,
    currentItem,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate: openCreateBase,
    openEdit: openEditBase,
    openClone: openCloneBase,
    openDetails,
    openDelete,
    closeForm,
    closeDetails,
    closeDelete,
    setFormErrors,
    setLoadingSave,
  } = crud;
  const listQuery = useMemo(
    () => buildPaymentConfigurationListQuery(filters, currentPage, pageLimit),
    [filters, currentPage, pageLimit],
  );
  const formConfig = useMemo(
    () =>
      buildPaymentConfigurationFormConfig({
        paymentMethods: isSuperAdmin
          ? lookups.paymentMethod || EMPTY_LOOKUP
          : (lookups.paymentMethod || EMPTY_LOOKUP).filter(
              (method) =>
                !isCreditConfiguration({ paymentMethodCode: method.code }) &&
                !isAdvanceBalanceConfiguration({
                  paymentMethodCode: method.code,
                }),
            ),
        paymentProviders: lookups.paymentProvider || EMPTY_LOOKUP,
        bankAccounts: lookups.bankAccount || EMPTY_LOOKUP,
      }),
    [
      isSuperAdmin,
      lookups.bankAccount,
      lookups.paymentMethod,
      lookups.paymentProvider,
    ],
  );
  const mergedErrors = useMemo(() => {
    const errors = { ...(sliceFieldErrors || {}), ...(formErrors || {}) };
    if (errors.configurationType && !errors.paymentMethodCode)
      errors.paymentMethodCode = errors.configurationType;
    return errors;
  }, [sliceFieldErrors, formErrors]);

  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 4,
        placeholder: isArabic
          ? "البحث بالاسم أو الطريقة"
          : "Search name or method",
      },
      sectionCode: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "القسم" : "Section",
        options: PAYMENT_SECTION_OPTIONS,
      },
      ...(!creditOnly
        ? {
            paymentMethodCode: {
              type: "select",
              col: 2,
              placeholder: isArabic ? "طريقة الدفع" : "Payment method",
              options: (lookups.paymentMethod || EMPTY_LOOKUP)
                .filter(isPaymentMethodAvailableForConfiguration)
                .map((method) => ({
                  value: method.code,
                  labelAr: method.nameAr || method.nameEn || method.code,
                  labelEn: method.nameEn || method.nameAr || method.code,
                })),
            },
          }
        : {}),
      configurationType: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "نوع الإعداد" : "Type",
        options: CONFIGURATION_TYPE_OPTIONS,
      },
      isActive: {
        type: "select",
        col: 2,
        placeholder: isArabic ? "الحالة" : "Status",
        options: ACTIVE_STATUS_OPTIONS,
      },
    }),
    [creditOnly, isArabic, lookups.paymentMethod],
  );

  useEffect(() => {
    dispatch(fetchPaymentConfigurations(listQuery));
  }, [dispatch, listQuery]);
  useEffect(() => {
    loadLookup("paymentMethod");
  }, [loadLookup]);

  const loadConfigurationFormLookups = () =>
    Promise.all([
      loadLookup("paymentMethod"),
      loadLookup("paymentProvider"),
      loadLookup("bankAccount"),
    ]);
  const reportError = (err, fallback) =>
    toast.error(handleApiError(err, (message) => message, lang) || fallback);
  const openCreate = async () => {
    try {
      await loadConfigurationFormLookups();
      openCreateBase();
    } catch (err) {
      reportError(
        err,
        isArabic
          ? "تعذر تحميل بيانات نموذج إعداد الدفع"
          : "Failed to load payment configuration form data",
      );
    }
  };
  const openEdit = async (item) => {
    try {
      await loadConfigurationFormLookups();
      openEditBase(prepareForForm(item));
    } catch (err) {
      reportError(
        err,
        isArabic
          ? "تعذر تحميل بيانات نموذج إعداد الدفع"
          : "Failed to load payment configuration form data",
      );
    }
  };
  const openClone = async (item) => {
    try {
      await loadConfigurationFormLookups();
      openCloneBase(prepareClone(item));
    } catch (err) {
      reportError(
        err,
        isArabic
          ? "تعذر تحميل بيانات نموذج إعداد الدفع"
          : "Failed to load payment configuration form data",
      );
    }
  };

  const persistSave = async (data) => {
    setLoadingSave(true);
    setFormErrors({});
    try {
      const payload = preparePayload(data);
      if (formMode === "edit")
        await dispatch(
          updatePaymentConfiguration({
            configurationId: getId(currentItem),
            payload,
          }),
        ).unwrap();
      else await dispatch(createPaymentConfiguration(payload)).unwrap();
      toast.success(
        isArabic ? "تم حفظ إعداد الدفع" : "Payment configuration saved",
      );
      closeForm();
      await dispatch(fetchPaymentConfigurations(listQuery)).unwrap();
      if (isCreditConfiguration(payload)) onCreditPolicySaved?.();
    } catch (err) {
      setFormErrors(extractFieldErrors(err));
      reportError(
        err,
        isArabic
          ? "تعذر حفظ إعداد الدفع"
          : "Failed to save payment configuration",
      );
    } finally {
      setLoadingSave(false);
    }
  };
  const handleSave = (data) => {
    if (
      isCreditConfiguration(preparePayload(data)) ||
      isAdvanceBalanceConfiguration(preparePayload(data))
    ) {
      setCreditConfirmation({ type: "save", data });
      return;
    }
    return persistSave(data);
  };
  const persistToggle = async (item) => {
    try {
      await dispatch(
        updatePaymentConfigurationStatus({
          configurationId: getId(item),
          isActive: !item.isActive,
        }),
      ).unwrap();
      toast.success(
        isArabic ? "تم تحديث حالة الإعداد" : "Configuration status updated",
      );
      await dispatch(fetchPaymentConfigurations(listQuery)).unwrap();
      if (isCreditConfiguration(item)) onCreditPolicySaved?.();
    } catch (err) {
      reportError(
        err,
        isArabic ? "تعذر تحديث الحالة" : "Failed to update status",
      );
    }
  };
  const handleToggle = (item) => {
    if (isCreditConfiguration(item) || isAdvanceBalanceConfiguration(item)) {
      setCreditConfirmation({ type: "toggle", item });
      return;
    }
    return persistToggle(item);
  };
  const confirmCreditChange = async () => {
    const pending = creditConfirmation;
    if (!pending) return;
    try {
      if (pending.type === "save") await persistSave(pending.data);
      else await persistToggle(pending.item);
      setCreditConfirmation(null);
    } catch {
      // The persist handler has already surfaced the localized API error.
    }
  };
  const confirmDelete = async () => {
    try {
      await dispatch(deletePaymentConfiguration(deleteModal.id)).unwrap();
      toast.success(
        isArabic ? "تم حذف إعداد الدفع" : "Payment configuration deleted",
      );
      closeDelete();
      await dispatch(fetchPaymentConfigurations(listQuery)).unwrap();
    } catch (err) {
      reportError(
        err,
        isArabic ? "تعذر حذف الإعداد" : "Failed to delete configuration",
      );
    }
  };
  const sectionLabel = (code) => {
    const option = PAYMENT_SECTION_OPTIONS.find((item) => item.value === code);
    return option ? (isArabic ? option.labelAr : option.labelEn) : code || "—";
  };
  const methodLabel = (item) => {
    const method =
      item.paymentMethod ||
      paymentMethods.find((value) => value.code === item.paymentMethodCode);
    return isArabic
      ? method?.nameAr || method?.nameEn || item.paymentMethodCode
      : method?.nameEn || method?.nameAr || item.paymentMethodCode;
  };
  const typeLabel = (type) =>
    ({
      PROVIDER: isArabic ? "مزود دفع" : "Provider",
      BANK_ACCOUNT: isArabic ? "حساب بنكي" : "Bank account",
      MANUAL: isArabic ? "يدوي" : "Manual",
    })[type] ||
    type ||
    "—";
  const providerLabel = (item) => {
    const provider =
      typeof item.providerId === "object"
        ? item.providerId
        : paymentProviders.find(
            (value) => String(value._id) === String(item.providerId),
          );
    return provider
      ? isArabic
        ? provider.nameAr || provider.nameEn || provider.code
        : provider.nameEn || provider.nameAr || provider.code
      : "—";
  };
  const columns = creditOnly
    ? [
        {
          header: isArabic ? "القسم" : "Section",
          render: (row) => (
            <>
              <strong>{sectionLabel(row.sectionCode)}</strong>
              <div className="small text-muted">{row.sectionCode}</div>
            </>
          ),
        },
        {
          header: isArabic ? "حالة CREDIT" : "CREDIT status",
          align: "center",
          render: (row) => (
            <StatusBadge
              value={row.isActive ? "active" : "inactive"}
              type="user"
              isArabic={isArabic}
            />
          ),
        },
        {
          header: isArabic ? "سياسة العملاء" : "Customer policy",
          wrap: true,
          render: (row) => {
            const policy = normalizeCreditPolicy(row.creditPolicy);
            if (!policy.customer.enabled)
              return (
                <span className="small text-muted">
                  {isArabic ? "غير مفعلة" : "Disabled"}
                </span>
              );
            if (!policy.customer.defaultGrantEnabled)
              return (
                <>
                  <strong>{isArabic ? "مسموح" : "Allowed"}</strong>
                  <div className="small text-muted">
                    {isArabic ? "دون منحة افتراضية" : "No default grant"}
                  </div>
                </>
              );
            const limit =
              policy.customer.defaultLimitMode === "UNLIMITED" ? (
                isArabic ? (
                  "غير محدود"
                ) : (
                  "Unlimited"
                )
              ) : (
                <bdi dir="ltr">
                  {policy.customer.defaultCreditLimit}{" "}
                  {policy.customer.currency}
                </bdi>
              );
            return (
              <>
                <strong>
                  {isArabic
                    ? "مسموح مع منحة افتراضية"
                    : "Allowed with default grant"}
                </strong>
                <div className="small text-muted">
                  {limit} ·{" "}
                  <bdi dir="ltr">{policy.customer.defaultTermsDays}</bdi>{" "}
                  {isArabic ? "يوم" : "days"}
                </div>
              </>
            );
          },
        },
        {
          header: isArabic ? "سياسة الوكلاء" : "Agent policy",
          wrap: true,
          render: (row) => {
            const agent = normalizeCreditPolicy(row.creditPolicy).agent;
            const hasUsableDefault =
              agent.defaultLimitMode === "UNLIMITED" ||
              (Number(agent.defaultCreditLimit) > 0 &&
                Number(agent.defaultTermsDays) > 0);
            return agent.enabled ? (
              hasUsableDefault ? (
                <>
                  <strong>{isArabic ? "مسموح" : "Allowed"}</strong>
                  <div className="small text-muted">
                    {agent.defaultLimitMode === "UNLIMITED" ? (
                      isArabic ? (
                        "غير محدود"
                      ) : (
                        "Unlimited"
                      )
                    ) : (
                      <bdi dir="ltr">
                        {agent.defaultCreditLimit} {agent.currency}
                      </bdi>
                    )}{" "}
                    · <bdi dir="ltr">{agent.defaultTermsDays}</bdi>{" "}
                    {isArabic ? "يوم" : "days"}
                  </div>
                  <div className="small text-muted">
                    {isArabic
                      ? "يتطلب وكيلًا معتمدًا ومصرحًا له؛ يرث السياسة."
                      : "Requires an approved, authorized agent; inherits this policy."}
                  </div>
                </>
              ) : (
                <>
                  <strong>
                    {isArabic ? "تحتاج استكمالًا" : "Needs configuration"}
                  </strong>
                  <div className="small text-muted">
                    {isArabic
                      ? "أدخل حدًا افتراضيًا موجبًا ومهلة سداد قبل تفعيلها للوكلاء."
                      : "Set a positive default limit and repayment term before enabling agents."}
                  </div>
                </>
              )
            ) : (
              <span className="small text-muted">
                {isArabic ? "غير مفعلة" : "Disabled"}
              </span>
            );
          },
        },
        {
          header: isArabic ? "فترة السماح" : "Grace period",
          render: (row) => (
            <bdi dir="ltr">
              {normalizeCreditPolicy(row.creditPolicy).overdue.graceDays}{" "}
              {isArabic ? "يوم" : "days"}
            </bdi>
          ),
        },
        {
          header: isArabic ? "الإجراءات" : "Actions",
          align: "center",
          render: (row) => (
            <div className="d-flex justify-content-center gap-1">
              {isSuperAdmin && (
                <ActionButton action="edit" onClick={() => openEdit(row)} />
              )}
              <ActionButton action="view" onClick={() => openDetails(row)} />
            </div>
          ),
        },
      ]
    : [
        {
          header: "#",
          align: "center",
          render: (_row, index) => (currentPage - 1) * pageLimit + index + 1,
        },
        {
          header: isArabic ? "القسم" : "Section",
          render: (row) => (
            <>
              <strong>{sectionLabel(row.sectionCode)}</strong>
              <div className="small text-muted">{row.sectionCode}</div>
            </>
          ),
        },
        {
          header: isArabic ? "طريقة الدفع" : "Payment method",
          render: (row) => (
            <>
              <strong>{methodLabel(row)}</strong>
              <div className="small text-muted">{row.paymentMethodCode}</div>
            </>
          ),
        },
        {
          header: isArabic ? "نوع الإعداد" : "Type",
          align: "center",
          render: (row) => (
            <StatusBadge
              value={typeLabel(row.configurationType)}
              isArabic={isArabic}
            />
          ),
        },
        { header: isArabic ? "المزود" : "Provider", render: providerLabel },
        {
          header: isArabic ? "العملات" : "Currencies",
          render: (row) => (row.supportedCurrencies || []).join(", ") || "—",
        },
        {
          header: isArabic ? "الحالة" : "Status",
          align: "center",
          render: (row) => (
            <StatusBadge
              value={row.isActive ? "active" : "inactive"}
              type="user"
              isArabic={isArabic}
            />
          ),
        },
        {
          header: isArabic ? "الإجراءات" : "Actions",
          align: "center",
          render: (row) => (
            <div className="d-flex justify-content-center gap-1">
              {(!(
                isCreditConfiguration(row) || isAdvanceBalanceConfiguration(row)
              ) ||
                isSuperAdmin) && (
                <ActionButton action="edit" onClick={() => openEdit(row)} />
              )}
              {(!(
                isCreditConfiguration(row) || isAdvanceBalanceConfiguration(row)
              ) ||
                isSuperAdmin) && (
                <ActionButton action="clone" onClick={() => openClone(row)} />
              )}
              <ActionButton action="view" onClick={() => openDetails(row)} />
              {(!(
                isCreditConfiguration(row) || isAdvanceBalanceConfiguration(row)
              ) ||
                isSuperAdmin) && (
                <ActionButton
                  action={row.isActive ? "deactivate" : "activate"}
                  disabled={actionLoading}
                  onClick={() => handleToggle(row)}
                />
              )}
              {(!(
                isCreditConfiguration(row) || isAdvanceBalanceConfiguration(row)
              ) ||
                isSuperAdmin) && (
                <ActionButton
                  action="delete"
                  onClick={() => openDelete(row, methodLabel(row))}
                />
              )}
            </div>
          ),
        },
      ];
  const unavailable = isArabic ? "غير متوفر" : "Not available";
  const detailsFields = [
    {
      label: isArabic ? "القسم" : "Section",
      value: currentItem?.sectionCode
        ? sectionLabel(currentItem.sectionCode)
        : unavailable,
    },
    {
      label: isArabic ? "طريقة الدفع" : "Payment method",
      value: currentItem ? methodLabel(currentItem) : unavailable,
    },
    {
      label: isArabic ? "نوع الإعداد" : "Type",
      value: currentItem?.configurationType
        ? typeLabel(currentItem.configurationType)
        : unavailable,
    },
    {
      label: isArabic ? "مزود الدفع" : "Provider",
      value: currentItem ? providerLabel(currentItem) : unavailable,
    },
    {
      label: isArabic ? "العملات" : "Currencies",
      value: (currentItem?.supportedCurrencies || []).join(", ") || unavailable,
    },
    {
      label: isArabic ? "الحالة" : "Status",
      value: currentItem?.isActive
        ? isArabic
          ? "مفعّل"
          : "Active"
        : isArabic
          ? "غير مفعّل"
          : "Inactive",
    },
    ...(isSuperAdmin && isCreditConfiguration(currentItem)
      ? [
          {
            label: isArabic ? "العملاء" : "Customers",
            value: currentItem?.creditPolicy?.customer?.enabled
              ? isArabic
                ? "مسموح"
                : "Allowed"
              : isArabic
                ? "غير مسموح"
                : "Not allowed",
          },
          {
            label: isArabic ? "المنحة الافتراضية" : "Default grant",
            value: currentItem?.creditPolicy?.customer?.defaultGrantEnabled
              ? isArabic
                ? "مفعلة"
                : "Enabled"
              : isArabic
                ? "غير مفعلة"
                : "Disabled",
          },
          ...buildCreditGrantDetailFields(currentItem?.creditPolicy, isArabic),
          {
            label: isArabic ? "الوكلاء" : "Agents",
            value: currentItem?.creditPolicy?.agent?.enabled
              ? isArabic
                ? "مسموح للوكيل المعتمد والمصرح له"
                : "Allowed for approved, credit-authorized agents"
              : isArabic
                ? "غير مسموح"
                : "Not allowed",
          },
        ]
      : []),
  ];

  return (
    <div className={embedded ? "" : "container-fluid py-4"}>
      {!embedded && (
        <PageHeader
          titleAr="إعدادات الدفع"
          titleEn="Payment Configurations"
          subtitleAr="ربط طرق الدفع بالأقسام والمزودين والحسابات البنكية"
          subtitleEn="Assign payment methods to sections, providers, and bank accounts"
          actions={
            <AdminPageActions>
              <ActionButton
                action="add"
                showLabel
                label={isArabic ? "إضافة إعداد دفع" : "Add Configuration"}
                onClick={openCreate}
              />
            </AdminPageActions>
          }
        />
      )}
      {!creditOnly && !currencySettings && currencyError && <p role="alert">{currencyError}</p>}
      {!creditOnly && currencySettings && <section className="mb-4" aria-label={isArabic ? "عملات الدفع" : "Payment currencies"}>
        <h2>{isArabic ? "عملات الدفع" : "Payment currencies"}</h2>
        <p>{isArabic ? "إعدادات الدفع فقط؛ لا تغيّر عملات تسعير الخدمات. التحويل غير مفعّل بعد." : "Payment settings only; service prices are unchanged. Conversion is not enabled yet."}</p>
        <UniversalTable lang={lang} data={currencySettings.supportedCurrencies.map((currency) => ({ currency }))} columns={[
          { header: isArabic ? "العملة" : "Currency", accessor: "currency" },
          { header: isArabic ? "مفعّلة" : "Enabled", render: ({ currency }) => <input type="checkbox" aria-label={`${isArabic ? "تفعيل" : "Enable"} ${currency}`} checked={currencySettings.enabledCurrencies.includes(currency)} disabled={currencySaving || currencySettings.defaultCurrency === currency} onChange={(event) => setCurrencySettings((old) => ({ ...old, enabledCurrencies: event.target.checked ? [...old.enabledCurrencies, currency] : old.enabledCurrencies.filter((item) => item !== currency) }))} /> },
          { header: isArabic ? "الافتراضية" : "Default", render: ({ currency }) => <input type="radio" name="default-payment-currency" aria-label={`${isArabic ? "افتراضية" : "Default"} ${currency}`} checked={currencySettings.defaultCurrency === currency} disabled={currencySaving || !currencySettings.enabledCurrencies.includes(currency)} onChange={() => setCurrencySettings((old) => ({ ...old, defaultCurrency: currency }))} /> },
        ]} />
        {currencyError && <p role="alert">{currencyError}</p>}
        <ActionButton action="save" showLabel disabled={currencySaving} onClick={saveCurrencySettings} />
      </section>}
      {!creditOnly && currencySettings && <section className="mb-4" aria-label={isArabic ? "أسعار الصرف اليدوية" : "Manual exchange rates"}>
        <h2>{isArabic ? "أسعار الصرف اليدوية" : "Manual exchange rates"}</h2>
        <p>{isArabic ? "كل سعر لاتجاه محدد وبفترة صلاحية؛ لا يُنشأ السعر العكسي تلقائيًا." : "Each rate applies to one direction and period; no inverse rate is inferred."}</p>
        <ActionButton action="add" showLabel onClick={() => { setExchangeError(""); setExchangeOpen(true); }} disabled={currencySettings.enabledCurrencies.length < 2} />
        {exchangeError && <p role="alert">{exchangeError}</p>}
        <UniversalTable lang={lang} data={exchangeRates} columns={[
          { header: isArabic ? "من" : "From", accessor: "fromCurrency" },
          { header: isArabic ? "إلى" : "To", accessor: "toCurrency" },
          { header: isArabic ? "السعر" : "Rate", accessor: "rate" },
          { header: isArabic ? "المصدر" : "Source", render: (row) => `${row.source}: ${row.sourceReference}` },
          { header: isArabic ? "من تاريخ" : "Valid from", render: (row) => new Date(row.validFrom).toLocaleString() },
          { header: isArabic ? "حتى" : "Valid until", render: (row) => new Date(row.validUntil).toLocaleString() },
          { header: isArabic ? "الحالة" : "Status", render: (row) => !row.isActive ? (isArabic ? "معطّل" : "Disabled") : new Date(row.validUntil) <= new Date() ? (isArabic ? "منتهي" : "Expired") : (isArabic ? "مفعّل" : "Enabled") },
          { header: isArabic ? "إجراء" : "Action", render: (row) => <ActionButton action={row.isActive ? "deactivate" : "activate"} onClick={() => setExchangeConfirm(row)} disabled={exchangeBusy} /> },
        ]} />
      </section>}
      <UniversalFormModal show={exchangeOpen} onHide={() => setExchangeOpen(false)} onSave={saveExchangeRate} loading={exchangeBusy} afterFormContent={exchangeError ? <p role="alert">{exchangeError}</p> : null} titleAr="إضافة سعر صرف يدوي" titleEn="Add manual exchange rate" initialData={{}} config={{ commonFields: [
        { name: "fromCurrency", type: "select", labelAr: "من العملة", labelEn: "From currency", required: true, options: (currencySettings?.enabledCurrencies || []).map((value) => ({ value, labelAr: value, labelEn: value })), col: 6 },
        { name: "toCurrency", type: "select", labelAr: "إلى العملة", labelEn: "To currency", required: true, options: (currencySettings?.enabledCurrencies || []).map((value) => ({ value, labelAr: value, labelEn: value })), col: 6 },
        { name: "rate", type: "text", labelAr: "سعر التحويل", labelEn: "Exchange rate", required: true, col: 6 },
        { name: "sourceReference", type: "text", labelAr: "مرجع المصدر", labelEn: "Source reference", required: true, col: 6 },
        { name: "validFrom", type: "datetime-local", labelAr: "صالح من", labelEn: "Valid from", required: true, col: 6 },
        { name: "validUntil", type: "datetime-local", labelAr: "صالح حتى", labelEn: "Valid until", required: true, col: 6 },
      ] }} />
      <ConfirmDialog show={Boolean(exchangeConfirm)} onHide={() => setExchangeConfirm(null)} onConfirm={confirmExchangeStatus} loading={exchangeBusy} title={isArabic ? "تغيير حالة سعر الصرف" : "Change exchange rate status"} message={isArabic ? "هل تريد تغيير حالة سعر الصرف؟" : "Change this exchange rate's status?"} confirmText={isArabic ? "تأكيد" : "Confirm"} cancelText={isArabic ? "إلغاء" : "Cancel"} />
      <EntityFilter
        filters={filters}
        setFilters={(next) => {
          setFilters(next);
          setCurrentPage(1);
        }}
        config={filterConfig}
      />
      <LoadingOverlay
        show={loading}
        text={
          isArabic
            ? "جارٍ تحميل إعدادات الدفع..."
            : "Loading payment configurations..."
        }
      />
      <ErrorOverlay show={Boolean(error)} message={error?.message || error} />
      <UniversalTable
        columns={columns}
        data={configurations}
        lang={lang}
        emptyMessage={
          isArabic ? "لا توجد إعدادات دفع" : "No payment configurations found"
        }
      />
      <PaginationComponent
        total={pagination.total || 0}
        page={pagination.page || currentPage}
        limit={pagination.limit || pageLimit}
        totalPages={pagination.totalPages || 0}
        onPageChange={setCurrentPage}
        onLimitChange={(limit) => {
          setPageLimit(limit);
          setCurrentPage(1);
        }}
      />
      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={handleSave}
        config={formConfig}
        initialData={currentItem || {}}
        errors={mergedErrors}
        loading={loadingSave || actionLoading}
        titleAr={
          formMode === "edit"
            ? "تعديل إعداد الدفع"
            : formMode === "clone"
              ? "نسخ إعداد الدفع"
              : "إضافة إعداد دفع"
        }
        titleEn={
          formMode === "edit"
            ? "Edit Payment Configuration"
            : formMode === "clone"
              ? "Clone Payment Configuration"
              : "Create Payment Configuration"
        }
      />
      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={
          isArabic ? "تفاصيل إعداد الدفع" : "Payment Configuration Details"
        }
        entity={currentItem}
        fields={detailsFields}
      />
      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={confirmDelete}
        loading={actionLoading}
        title={isArabic ? "حذف إعداد الدفع" : "Delete Payment Configuration"}
        message={
          isArabic
            ? `هل أنت متأكد من حذف ${deleteModal.name}؟`
            : `Are you sure you want to delete ${deleteModal.name}?`
        }
        confirmText={isArabic ? "نعم، احذف" : "Yes, Delete"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
        variant="delete"
      />
      <ConfirmDialog
        show={Boolean(creditConfirmation)}
        onHide={() => setCreditConfirmation(null)}
        onConfirm={confirmCreditChange}
        loading={loadingSave || actionLoading}
        title={
          isArabic ? "تأكيد تغيير سياسة الدفع" : "Confirm payment policy change"
        }
        message={
          isArabic
            ? "قد يمنع هذا التغيير استخدام وسيلة الدفع في الحجوزات الجديدة، ولا يغير العمليات المالية القائمة. هل تريد المتابعة؟"
            : "This change may prevent use of this payment method for new bookings and does not alter existing financial operations. Do you want to continue?"
        }
        confirmText={isArabic ? "تأكيد الحفظ" : "Confirm save"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
        variant="warning"
      />
    </div>
  );
}

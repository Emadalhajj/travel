import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { toast } from "react-toastify";
import { useTranslation } from "react-i18next";

import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import PaginationComponent from "../../../Components/common/Pagination";
import ChangePasswordModal from "../../../Components/common/users/ChangePasswordModal";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import {
  normalizeUserForForm,
  userFormConfig,
} from "../../../Components/common/users/userFormConfig";
import {
  createNewUser,
  deleteUserById,
  fetchUsers,
  toggleStatus,
  updateUser,
  fetchUserById,
  fetchUserCreditAccount,
  fetchUserCreditEligibility,
  updateUserCommercialProfile,
  updateUserCreditAccount,
  updateUserCreditSectionGrant,
} from "../../../redux/auth/usersSlice";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import { USER_ROLES } from "../../../constants/auth/roles";
import { buildFormData } from "../../../Utils/formData/buildFormData";
import { extractFieldErrors } from "../../../Utils/formData/extractFieldErrors";
import {
  PAYMENT_CURRENCY_OPTIONS,
  PAYMENT_SECTION_OPTIONS,
} from "../../../constants/payments/paymentConfigurationConstants";

const errorMessage = (error, fallback) => {
  if (typeof error === "string") return error;
  if (typeof error?.message === "string") return error.message;
  return (
    Object.values(error || {}).find((value) => typeof value === "string") ||
    fallback
  );
};

const COMMERCIAL_ACCOUNT_OPTIONS = [
  { value: "CUSTOMER", labelAr: "عميل", labelEn: "Customer" },
  { value: "AGENT", labelAr: "وكيل", labelEn: "Agent" },
];
const AGENT_APPROVAL_OPTIONS = [
  { value: "PENDING", labelAr: "بانتظار الاعتماد", labelEn: "Pending" },
  { value: "APPROVED", labelAr: "معتمد", labelEn: "Approved" },
  { value: "SUSPENDED", labelAr: "موقوف", labelEn: "Suspended" },
];
const GRANT_MODE_OPTIONS = [
  { value: "INHERIT", labelAr: "يرث السياسة", labelEn: "Inherit policy" },
  { value: "CUSTOM", labelAr: "منحة خاصة", labelEn: "Custom grant" },
  { value: "DENY", labelAr: "منع", labelEn: "Deny" },
];

const optionLabel = (options, value, isArabic) => {
  const option = options.find((item) => item.value === value);
  return option ? (isArabic ? option.labelAr : option.labelEn) : value || "—";
};

const CreditAmount = ({ amount, currency }) => (
  <bdi dir="ltr">
    {amount ?? "—"} {currency || ""}
  </bdi>
);

const CreditTerm = ({ days, isArabic }) => (
  <span>
    <bdi dir="ltr">{days ?? "—"}</bdi> {isArabic ? "يوم" : "days"}
  </span>
);

const eligibilityReason = ({ code = "", field = "", isArabic }) => {
  const messages = {
    creditPolicy: isArabic
      ? "سياسة CREDIT لهذا القسم أو فئة الحساب غير مفعلة."
      : "The CREDIT policy is not enabled for this section or account type.",
    "commercialProfile.agentApprovalStatus": isArabic
      ? "الوكيل يحتاج إلى اعتماد قبل استخدام CREDIT."
      : "An agent must be approved before using CREDIT.",
    "creditAccount.enabled": isArabic
      ? "الوكيل معتمد، لكن صلاحية CREDIT للحساب غير مفعلة بعد."
      : "The agent is approved, but account CREDIT authorization is not enabled.",
    creditSectionGrants: isArabic
      ? "المنحة الفردية مرفوضة أو لا تطابق سياسة القسم."
      : "The individual grant is denied or does not match the section policy.",
    sectionCode: isArabic
      ? "القسم المحدد غير صالح لسياسة CREDIT."
      : "The selected section is not valid for the CREDIT policy.",
    currency: isArabic
      ? "عملة المنحة أو السياسة لا تطابق عملة الطلب."
      : "The grant or policy currency does not match the request currency.",
    amount: isArabic
      ? "المبلغ يتجاوز الحد المتاح."
      : "The amount exceeds the available limit.",
  };
  if (messages[field]) return messages[field];
  if (String(code).toUpperCase() === "CREDIT_NOT_ELIGIBLE") {
    return isArabic
      ? "الحساب غير مؤهل حاليًا لـ CREDIT وفق السياسة المعتمدة."
      : "The account is not currently eligible for CREDIT under the approved policy.";
  }
  if (String(code).toUpperCase() === "CREDIT_CURRENCY_MISMATCH") {
    return isArabic
      ? "عملة CREDIT غير متطابقة."
      : "CREDIT currency does not match.";
  }
  if (String(code).toUpperCase() === "CREDIT_LIMIT_EXCEEDED") {
    return isArabic
      ? "تم تجاوز الحد الائتماني المتاح."
      : "The available credit limit is exceeded.";
  }
  return "";
};

export default function AdminUsersPage() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const isArabic = (i18n.language || "ar") === "ar";
  const {
    user: currentActor,
    isSuperAdmin,
    canManageUser,
    canDeactivateUser,
  } = useAuthorization();
  const {
    usersList = [],
    total = 0,
    loading = {},
    error,
  } = useSelector((state) => state.users);

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [formModal, setFormModal] = useState({
    show: false,
    mode: "create",
    user: null,
  });
  const [formErrors, setFormErrors] = useState({});
  const [detailsUser, setDetailsUser] = useState(null);
  const [passwordUser, setPasswordUser] = useState(null);
  const [deactivateUser, setDeactivateUser] = useState(null);
  const [creditModal, setCreditModal] = useState({ show: false, user: null });
  const [creditDetails, setCreditDetails] = useState({
    user: null,
    account: null,
    eligibility: [],
  });
  const [creditFormErrors, setCreditFormErrors] = useState({});
  const [grantModal, setGrantModal] = useState({
    show: false,
    section: null,
    initialData: null,
  });
  const [creditConfirmation, setCreditConfirmation] = useState(null);
  const [commercialProfileFormState, setCommercialProfileFormState] = useState(
    {},
  );
  const [grantFormState, setGrantFormState] = useState({});

  const loadUsers = useCallback(
    () => dispatch(fetchUsers({ page, limit })),
    [dispatch, page, limit],
  );

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const refreshCreditDetails = useCallback(
    async (userId) => {
      const [user, account] = await Promise.all([
        dispatch(fetchUserById(userId)).unwrap(),
        dispatch(fetchUserCreditAccount(userId)).unwrap(),
      ]);
      const eligibility = await Promise.all(
        PAYMENT_SECTION_OPTIONS.map(async (section) => {
          try {
            const data = await dispatch(
              fetchUserCreditEligibility({
                id: userId,
                sectionCode: section.value,
                currency: account?.currency || "SAR",
              }),
            ).unwrap();
            const result = data?.data || data;
            return {
              sectionCode: section.value,
              eligible: result?.eligible === true,
              data: result,
              field: result?.ineligibilityField || "",
              code: result?.ineligibilityCode || "",
              message:
                eligibilityReason({
                  code: result?.ineligibilityCode,
                  field: result?.ineligibilityField,
                  isArabic,
                }) ||
                result?.ineligibilityCode ||
                "",
            };
          } catch (operationError) {
            const field =
              operationError?.field ||
              Object.keys(operationError?.errors || {})[0] ||
              "";
            const code = operationError?.code || "";
            const message =
              eligibilityReason({ code, field, isArabic }) ||
              errorMessage(
                operationError,
                isArabic ? "غير مؤهل" : "Not eligible",
              );
            return {
              sectionCode: section.value,
              eligible: false,
              message: [code, field, message].filter(Boolean).join(" · "),
              field,
              code,
            };
          }
        }),
      );
      setCreditDetails({ user, account, eligibility });
      return { user, account, eligibility };
    },
    [dispatch, isArabic],
  );

  const openCreditManagement = useCallback(
    async (user) => {
      setCreditModal({ show: true, user });
      setCreditDetails({ user, account: null, eligibility: [] });
      setCreditFormErrors({});
      try {
        await refreshCreditDetails(user._id);
      } catch (operationError) {
        toast.error(
          errorMessage(
            operationError,
            isArabic
              ? "تعذر تحميل بيانات الائتمان"
              : "Unable to load credit data",
          ),
        );
      }
    },
    [isArabic, refreshCreditDetails],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const userId = params.get("openUserId");
    const manageCredit = params.get("manageCredit") === "1";
    if (!userId) return undefined;
    let active = true;
    void dispatch(fetchUserById(userId))
      .unwrap()
      .then((response) => {
        if (!active) return;
        const user = response?.data || response;
        if (manageCredit && isSuperAdmin) {
          void openCreditManagement(user);
        } else {
          setDetailsUser(user);
        }
      })
      .catch((operationError) => {
        if (active)
          toast.error(
            errorMessage(
              operationError,
              isArabic ? "تعذر تحميل العميل" : "Unable to load customer",
            ),
          );
      });
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
    return () => {
      active = false;
    };
  }, [dispatch, isArabic, isSuperAdmin, openCreditManagement]);

  const formConfig = useMemo(() => {
    const config = userFormConfig({
      isCreate: formModal.mode === "create",
      allowedRoles: isSuperAdmin
        ? Object.values(USER_ROLES)
        : [USER_ROLES.USER],
    });
    const isEditingSelf =
      formModal.mode === "update" &&
      String(currentActor?._id) === String(formModal.user?._id);

    if (!isEditingSelf) return config;

    return {
      ...config,
      commonFields: config.commonFields.filter(
        ({ name }) => !["role", "isActive"].includes(name),
      ),
    };
  }, [currentActor?._id, formModal.mode, formModal.user?._id, isSuperAdmin]);

  const commercialProfileFormConfig = useMemo(
    () => ({
      commonFields: [
        {
          name: "accountType",
          type: "select",
          labelAr: "نوع الحساب التجاري",
          labelEn: "Commercial account type",
          options: COMMERCIAL_ACCOUNT_OPTIONS,
          required: true,
          col: 6,
        },
        {
          name: "agentApprovalStatus",
          type: "select",
          labelAr: "حالة اعتماد الوكيل",
          labelEn: "Agent approval status",
          options: AGENT_APPROVAL_OPTIONS,
          required: true,
          visibleWhen: (formState) => formState?.accountType === "AGENT",
          col: 6,
        },
        {
          name: "commercialProfileNotice",
          type: "section",
          labelAr: "سياسة الائتمان",
          labelEn: "Credit policy",
          helpTextAr:
            "اعتماد الوكيل تجاريًا منفصل عن صلاحية CREDIT. بعد تفعيل الصلاحية، يرث الوكيل المعتمد سياسة القسم ما لم توجد CUSTOM أو DENY.",
          helpTextEn:
            "Commercial approval is separate from CREDIT authorization. An approved, authorized agent inherits the section policy unless CUSTOM or DENY exists.",
          col: 12,
        },
        {
          name: "creditAccountEnabled",
          type: "checkbox",
          labelAr: "تفعيل صلاحية CREDIT للحساب",
          labelEn: "Enable account CREDIT authorization",
          helpTextAr: "للوكيل: هذا تصريح استخدام CREDIT مستقل عن الاعتماد. للسقف الإجمالي المشترك اختر حدًا محددًا أدناه؛ غير محدود يعني عدم وجود سقف إضافي.",
          helpTextEn: "For an agent, this authorizes CREDIT separately from approval. Choose a limited global cap below; Unlimited means no extra shared cap.",
          col: 12,
        },
        {
          name: "creditAccountLimitMode",
          type: "select",
          labelAr: "السقف الإجمالي المشترك (اختياري)",
          labelEn: "Optional shared global cap",
          options: [
            { value: "LIMITED", labelAr: "حد محدد", labelEn: "Limited" },
            { value: "UNLIMITED", labelAr: "غير محدود", labelEn: "Unlimited" },
          ],
          required: true,
          visibleWhen: (formState) => formState?.creditAccountEnabled === true,
          col: 6,
        },
        {
          name: "creditAccountLimit",
          type: "number",
          labelAr: "قيمة السقف الإجمالي المشترك",
          labelEn: "Shared global cap amount",
          min: 0,
          step: 0.01,
          required: true,
          visibleWhen: (formState) =>
            formState?.creditAccountEnabled === true &&
            formState?.creditAccountLimitMode !== "UNLIMITED",
          col: 6,
        },
      ],
    }),
    [],
  );

  const grantFormConfig = useMemo(
    () => ({
      conditionKey: "mode",
      commonFields: [
        {
          name: "mode",
          type: "select",
          labelAr: "حالة المنحة",
          labelEn: "Grant mode",
          options: GRANT_MODE_OPTIONS,
          required: true,
          col: 12,
        },
      ],
      conditionalFields: {
        CUSTOM: [
          {
            name: "limitMode",
            type: "select",
            labelAr: "نوع الحد",
            labelEn: "Limit type",
            options: [
              { value: "LIMITED", labelAr: "حد محدد", labelEn: "Limited" },
              {
                value: "UNLIMITED",
                labelAr: "غير محدود",
                labelEn: "Unlimited",
              },
            ],
            defaultValue: "LIMITED",
            required: true,
            col: 4,
          },
          {
            name: "creditLimit",
            type: "number",
            labelAr: "حد القسم",
            labelEn: "Section limit",
            min: 0,
            step: 0.01,
            required: true,
            visibleWhen: (formState) => formState?.limitMode !== "UNLIMITED",
            col: 4,
          },
          {
            name: "termsDays",
            type: "number",
            labelAr: "مهلة السداد (يوم)",
            labelEn: "Repayment term (days)",
            min: 1,
            step: 1,
            required: true,
            col: 4,
          },
          {
            name: "currency",
            type: "select",
            labelAr: "العملة",
            labelEn: "Currency",
            options: PAYMENT_CURRENCY_OPTIONS,
            required: true,
            col: 4,
          },
        ],
        DENY: [
          {
            name: "denyNotice",
            type: "section",
            labelAr: "منع CREDIT",
            labelEn: "Credit denied",
            helpTextAr:
              "سيُمنع هذا المستخدم من إنشاء طلبات دفع آجل جديدة في هذا القسم حتى لو كانت السياسة الافتراضية مفعلة.",
            helpTextEn:
              "This user will be prevented from new credit requests in this section even when the default policy is enabled.",
            col: 12,
          },
        ],
      },
    }),
    [],
  );

  const closeForm = () => {
    setFormModal({ show: false, mode: "create", user: null });
    setFormErrors({});
  };

  const handleSave = async (payload) => {
    try {
      const requestPayload = payload?.imageState
        ? buildFormData(payload, formConfig)
        : payload;
      if (formModal.mode === "update") {
        await dispatch(
          updateUser({ id: formModal.user._id, payload: requestPayload }),
        ).unwrap();
      } else {
        await dispatch(createNewUser(requestPayload)).unwrap();
      }
      toast.success(
        isArabic
          ? formModal.mode === "update"
            ? "تم تحديث المستخدم"
            : "تم إنشاء المستخدم"
          : formModal.mode === "update"
            ? "User updated"
            : "User created",
      );
      closeForm();
      loadUsers();
    } catch (operationError) {
      setFormErrors(extractFieldErrors(operationError));
      toast.error(
        errorMessage(
          operationError,
          isArabic ? "تعذر حفظ المستخدم" : "Unable to save user",
        ),
      );
    }
  };

  const handleActivate = useCallback(
    async (user) => {
      try {
        await dispatch(toggleStatus(user._id)).unwrap();
        toast.success(isArabic ? "تم تفعيل المستخدم" : "User activated");
      } catch (operationError) {
        toast.error(
          errorMessage(
            operationError,
            isArabic ? "تعذر تفعيل المستخدم" : "Unable to activate user",
          ),
        );
      }
    },
    [dispatch, isArabic],
  );

  const confirmDeactivate = async () => {
    if (!deactivateUser) return;
    try {
      await dispatch(deleteUserById(deactivateUser._id)).unwrap();
      toast.success(isArabic ? "تم تعطيل المستخدم" : "User deactivated");
      setDeactivateUser(null);
      loadUsers();
    } catch (operationError) {
      toast.error(
        errorMessage(
          operationError,
          isArabic ? "تعذر تعطيل المستخدم" : "Unable to deactivate user",
        ),
      );
    }
  };

  const requestCommercialProfileSave = (payload) => {
    setCreditFormErrors({});
    setCreditConfirmation({ type: "commercialProfile", payload });
  };

  const openGrantModal = (sectionCode) => {
    const currentGrant = (creditDetails.user?.creditSectionGrants || []).find(
      (grant) => grant.sectionCode === sectionCode,
    );
    const initialData = currentGrant
      ? {
          ...currentGrant,
          limitMode: currentGrant.limitMode || "LIMITED",
        }
      : {
          mode: "INHERIT",
          limitMode: "LIMITED",
          currency: creditDetails.account?.currency || "SAR",
        };
    setCreditFormErrors({});
    setGrantModal({
      show: true,
      sectionCode,
      initialData,
    });
    setGrantFormState(initialData);
  };

  const requestGrantSave = (payload) => {
    setCreditFormErrors({});
    setCreditConfirmation({
      type: "grant",
      payload,
      sectionCode: grantModal.sectionCode,
    });
  };

  const confirmCreditChange = async () => {
    const pending = creditConfirmation;
    const userId = creditModal.user?._id;
    if (!pending || !userId) return;
    try {
      if (pending.type === "commercialProfile") {
        await dispatch(
          updateUserCommercialProfile({
            id: userId,
            payload: {
              accountType: pending.payload.accountType,
              ...(pending.payload.accountType === "AGENT"
                ? { agentApprovalStatus: pending.payload.agentApprovalStatus }
                : {}),
            },
          }),
        ).unwrap();
        await dispatch(
          updateUserCreditAccount({
            id: userId,
            payload: {
              enabled: Boolean(pending.payload.creditAccountEnabled),
              limitMode:
                pending.payload.creditAccountLimitMode === "UNLIMITED"
                  ? "UNLIMITED"
                  : "LIMITED",
              ...(pending.payload.creditAccountLimitMode === "UNLIMITED"
                ? {}
                : {
                    creditLimit: Number(
                      pending.payload.creditAccountLimit || 0,
                    ),
                  }),
            },
          }),
        ).unwrap();
        toast.success(
          isArabic ? "تم تحديث التصنيف التجاري" : "Commercial profile updated",
        );
      } else {
        const payload = {
          mode: pending.payload.mode,
          ...(pending.payload.mode === "CUSTOM"
            ? {
                limitMode:
                  pending.payload.limitMode === "UNLIMITED"
                    ? "UNLIMITED"
                    : "LIMITED",
                ...(pending.payload.limitMode === "UNLIMITED"
                  ? {}
                  : { creditLimit: Number(pending.payload.creditLimit) }),
                termsDays: Number(pending.payload.termsDays),
                currency: pending.payload.currency,
              }
            : {}),
        };
        await dispatch(
          updateUserCreditSectionGrant({
            id: userId,
            sectionCode: pending.sectionCode,
            payload,
          }),
        ).unwrap();
        setGrantModal({ show: false, sectionCode: null, initialData: null });
        toast.success(
          isArabic ? "تم تحديث المنحة الائتمانية" : "Credit grant updated",
        );
      }
      setCreditConfirmation(null);
      await refreshCreditDetails(userId);
      await loadUsers();
    } catch (operationError) {
      setCreditConfirmation(null);
      setCreditFormErrors(extractFieldErrors(operationError));
      toast.error(
        errorMessage(
          operationError,
          isArabic ? "تعذر حفظ سياسة الائتمان" : "Unable to save credit policy",
        ),
      );
    }
  };

  const columns = useMemo(
    () => [
      {
        header: isArabic ? "الاسم الكامل" : "Full name",
        render: (user) =>
          `${user.firstName || ""} ${user.lastName || ""}`.trim() || "-",
      },
      { header: isArabic ? "اسم المستخدم" : "Username", accessor: "username" },
      { header: isArabic ? "البريد الإلكتروني" : "Email", accessor: "email" },
      {
        header: isArabic ? "الدور" : "Role",
        render: (user) =>
          ({
            [USER_ROLES.USER]: isArabic ? "مستخدم" : "User",
            [USER_ROLES.ADMIN]: isArabic ? "مدير" : "Admin",
            [USER_ROLES.SUPER_ADMIN]: isArabic ? "مشرف عام" : "Super Admin",
          })[user.role] || user.role,
      },
      ...(isSuperAdmin
        ? [
            {
              header: isArabic ? "نوع الحساب" : "Account type",
              render: (user) => {
                const profile = user.commercialProfile || {};
                const accountType = profile.accountType || "CUSTOMER";
                const approval =
                  accountType === "AGENT"
                    ? profile.agentApprovalStatus || "PENDING"
                    : "NOT_APPLICABLE";
                return (
                  <>
                    <strong>
                      {optionLabel(
                        COMMERCIAL_ACCOUNT_OPTIONS,
                        accountType,
                        isArabic,
                      )}
                    </strong>
                    <div className="small text-muted">
                      {accountType === "AGENT"
                        ? optionLabel(
                            AGENT_APPROVAL_OPTIONS,
                            approval,
                            isArabic,
                          )
                        : isArabic
                          ? "لا ينطبق"
                          : "Not applicable"}
                    </div>
                  </>
                );
              },
            },
          ]
        : []),
      {
        header: isArabic ? "الحالة" : "Status",
        render: (user) => (
          <StatusBadge
            value={user.isActive ? "active" : "inactive"}
            type="user"
            isArabic={isArabic}
          />
        ),
      },
      {
        header: isArabic ? "الإجراءات" : "Actions",
        render: (user) => (
          <div className="d-flex flex-wrap gap-2 justify-content-center">
            <ActionButton action="view" onClick={() => setDetailsUser(user)} />
            {isSuperAdmin && (
              <ActionButton
                action="manage"
                showLabel
                label={isArabic ? "الائتمان" : "Credit"}
                onClick={() => openCreditManagement(user)}
              />
            )}
            {canManageUser(user) && (
              <>
                <ActionButton
                  action="edit"
                  onClick={() => {
                    setFormErrors({});
                    setFormModal({ show: true, mode: "update", user });
                  }}
                />
                {String(currentActor?._id) !== String(user._id) && (
                  <ActionButton
                    action="resetPassword"
                    onClick={() => setPasswordUser(user)}
                  />
                )}
                {user.isActive ? (
                  canDeactivateUser(user) && (
                    <ActionButton
                      action="deactivate"
                      onClick={() => setDeactivateUser(user)}
                    />
                  )
                ) : (
                  <ActionButton
                    action="activate"
                    onClick={() => handleActivate(user)}
                  />
                )}
              </>
            )}
          </div>
        ),
      },
    ],
    [
      currentActor?._id,
      isArabic,
      canManageUser,
      canDeactivateUser,
      handleActivate,
      isSuperAdmin,
      openCreditManagement,
    ],
  );

  const creditUser = creditDetails.user || creditModal.user;
  const creditAccount = creditDetails.account;
  const eligibilityBySection = new Map(
    (creditDetails.eligibility || []).map((entry) => [
      entry.sectionCode,
      entry,
    ]),
  );
  const sectionLabel = (sectionCode) => {
    const section = PAYMENT_SECTION_OPTIONS.find(
      (item) => item.value === sectionCode,
    );
    return section
      ? isArabic
        ? section.labelAr
        : section.labelEn
      : sectionCode;
  };
  const grantColumns = [
    {
      header: isArabic ? "القسم" : "Section",
      render: (row) => sectionLabel(row.sectionCode),
    },
    {
      header: isArabic ? "المنحة الفردية" : "Individual grant",
      render: (row) => {
        const grant = (creditUser?.creditSectionGrants || []).find(
          (item) => item.sectionCode === row.sectionCode,
        );
        const mode = grant?.mode || "INHERIT";
        return (
          <>
            <strong>{optionLabel(GRANT_MODE_OPTIONS, mode, isArabic)}</strong>
            {mode === "CUSTOM" && (
              <div className="small text-muted">
                {grant?.limitMode === "UNLIMITED" ? (
                  isArabic ? (
                    "غير محدود"
                  ) : (
                    "Unlimited"
                  )
                ) : (
                  <CreditAmount
                    amount={grant?.creditLimit}
                    currency={grant?.currency}
                  />
                )}
                {" · "}
                <CreditTerm days={grant?.termsDays} isArabic={isArabic} />
              </div>
            )}
          </>
        );
      },
    },
    {
      header: isArabic ? "الإعداد المحفوظ" : "Saved source and limit",
      render: (row) => {
        const result = eligibilityBySection.get(row.sectionCode);
        const grant = (creditUser?.creditSectionGrants || []).find(
          (item) => item.sectionCode === row.sectionCode,
        );
        if (grant?.mode === "CUSTOM")
          return (
            <>
              <strong>
                {isArabic ? "منحة خاصة للمستخدم" : "User custom grant"}
              </strong>
              <div className="small text-muted">
                {grant.limitMode === "UNLIMITED" ? (
                  isArabic ? (
                    "غير محدود"
                  ) : (
                    "Unlimited"
                  )
                ) : (
                  <CreditAmount
                    amount={grant.creditLimit}
                    currency={grant.currency}
                  />
                )}{" "}
                · <CreditTerm days={grant.termsDays} isArabic={isArabic} />
              </div>
            </>
          );
        if (grant?.mode === "DENY")
          return (
            <span className="small text-muted">
              {isArabic ? "منع محفوظ للمستخدم" : "User-level denial is saved"}
            </span>
          );
        const policy = result?.data?.policyContext;
        return (
          <>
            <strong>
              {isArabic ? "سياسة القسم الافتراضية" : "Section default policy"}
            </strong>
            <div className="small text-muted">
              {policy?.defaultGrantEnabled
                ? policy.defaultLimitMode === "UNLIMITED"
                  ? isArabic
                    ? "مفعلة · غير محدودة"
                    : "Enabled · Unlimited"
                  : `${isArabic ? "مفعلة" : "Enabled"} · ${policy.defaultCreditLimit ?? "—"} ${policy.currency || ""} · ${policy.defaultTermsDays ?? "—"} ${isArabic ? "يوم" : "days"}`
                : isArabic
                  ? "غير مفعلة لهذه الفئة"
                  : "Disabled for this account type"}
            </div>
          </>
        );
      },
    },
    {
      header: isArabic ? "الأهلية الفعلية" : "Effective eligibility",
      render: (row) => {
        const result = eligibilityBySection.get(row.sectionCode);
        if (!result)
          return (
            <span className="small text-muted">
              {isArabic ? "جارٍ التحقق" : "Checking"}
            </span>
          );
        return (
          <StatusBadge
            value={result.eligible ? "active" : "inactive"}
            type="user"
            isArabic={isArabic}
          />
        );
      },
    },
    {
      header: isArabic ? "سبب الحالة" : "Eligibility reason",
      render: (row) => {
        const result = eligibilityBySection.get(row.sectionCode);
        if (!result) return "—";
        if (!result.eligible)
          return (
            <span className="small text-muted">{result.message || "—"}</span>
          );
        return (
          <span className="small text-muted">
            {result.data?.grantSource === "USER_CUSTOM"
              ? isArabic
                ? "منحة خاصة فعالة"
                : "Active custom grant"
              : isArabic
                ? "سياسة القسم الافتراضية فعالة"
                : "Active section default policy"}
          </span>
        );
      },
    },
    {
      header: isArabic ? "المتاح والمهلة" : "Available and term",
      render: (row) => {
        const result = eligibilityBySection.get(row.sectionCode);
        if (!result?.eligible) return "—";
        return (
          <>
            <strong>
              {result.data?.availableAmount == null ? (
                isArabic ? (
                  "غير محدود"
                ) : (
                  "Unlimited"
                )
              ) : (
                <CreditAmount
                  amount={result.data.availableAmount}
                  currency={result.data?.currency}
                />
              )}
            </strong>
            <div className="small text-muted">
              <CreditTerm days={result.data?.termsDays} isArabic={isArabic} />
            </div>
          </>
        );
      },
    },
    {
      header: isArabic ? "إجراء" : "Action",
      align: "center",
      render: (row) => (
        <ActionButton
          action="edit"
          onClick={() => openGrantModal(row.sectionCode)}
        />
      ),
    },
  ];
  const commercialProfileInitialData = {
    accountType: creditUser?.commercialProfile?.accountType || "CUSTOMER",
    agentApprovalStatus:
      creditUser?.commercialProfile?.agentApprovalStatus || "PENDING",
    creditAccountEnabled: Boolean(creditAccount?.enabled),
    creditAccountLimitMode: creditAccount?.limitMode || (
      creditUser?.commercialProfile?.accountType === "AGENT" ? "UNLIMITED" : "LIMITED"
    ),
    creditAccountLimit: creditAccount?.creditLimit ?? 0,
  };
  const activeGrantEligibility = grantModal.sectionCode
    ? eligibilityBySection.get(grantModal.sectionCode)
    : null;
  const selectedGrantMode =
    grantFormState.mode || grantModal.initialData?.mode || "INHERIT";
  const selectedAccountType =
    commercialProfileFormState.accountType ||
    commercialProfileInitialData.accountType;
  const grantAfterFormContent = grantModal.sectionCode && (
    <div className="mt-4 space-y-3 rounded-app border border-line bg-surface-muted p-app-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <span className="text-sm text-content-muted">
            {isArabic ? "المستخدم" : "User"}
          </span>
          <strong className="block text-content">
            {creditUser?.username || creditUser?.email || "—"}
          </strong>
        </div>
        <div>
          <span className="text-sm text-content-muted">
            {isArabic ? "القسم" : "Section"}
          </span>
          <strong className="block text-content">
            {sectionLabel(grantModal.sectionCode)}
          </strong>
        </div>
      </div>
      <p className="mb-0 text-sm leading-6 text-content-muted">
        {selectedGrantMode === "CUSTOM"
          ? isArabic
            ? "منحة خاصة محفوظة لهذا المستخدم؛ تبقى خاضعة لتفعيل سياسة CREDIT للقسم وفئة الحساب."
            : "A custom grant is saved for this user; it remains subject to the section and account-class CREDIT policy being enabled."
          : selectedGrantMode === "DENY"
            ? isArabic
              ? "هذا المنع محفوظ للمستخدم وسيمنع طلبات CREDIT الجديدة في القسم."
              : "This saved denial blocks new CREDIT requests in this section."
            : isArabic
              ? "يرث المستخدم سياسة القسم الافتراضية عند تفعيلها لهذه الفئة."
              : "The user inherits the section default policy when it is enabled for this account class."}
      </p>
      {activeGrantEligibility?.data?.policyContext && (
        <div className="rounded-app border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
          <strong>
            {isArabic ? "سياسة القسم الافتراضية" : "Section default policy"}
          </strong>
          <div className="mt-1">
            {activeGrantEligibility.data.policyContext.defaultGrantEnabled
              ? isArabic
                ? `مفعلة: ${activeGrantEligibility.data.policyContext.defaultCreditLimit} ${activeGrantEligibility.data.policyContext.currency || ""} لمدة ${activeGrantEligibility.data.policyContext.defaultTermsDays || "—"} يومًا لكل عميل يرث السياسة.`
                : `Enabled: ${activeGrantEligibility.data.policyContext.defaultCreditLimit} ${activeGrantEligibility.data.policyContext.currency || ""} for ${activeGrantEligibility.data.policyContext.defaultTermsDays || "—"} days per customer inheriting the policy.`
              : isArabic
                ? "لا توجد منحة افتراضية فعالة لهذه الفئة في القسم."
                : "No active default grant exists for this account class in this section."}
          </div>
        </div>
      )}
      {activeGrantEligibility?.eligible ? (
        <div className="rounded-app border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <strong>
            {isArabic
              ? "الأهلية الفعلية من Backend"
              : "Effective backend eligibility"}
          </strong>
          <div className="mt-1">
            {activeGrantEligibility.data?.grantSource || "—"} ·{" "}
            {activeGrantEligibility.data?.sectionLimitMode === "UNLIMITED"
              ? isArabic
                ? "غير محدود"
                : "Unlimited"
              : `${activeGrantEligibility.data?.sectionLimit ?? "—"} ${activeGrantEligibility.data?.currency || ""}`}{" "}
            · {activeGrantEligibility.data?.termsDays ?? "—"}{" "}
            {isArabic ? "يومًا" : "days"}
          </div>
        </div>
      ) : (
        <div className="rounded-app border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <strong>{isArabic ? "الحالة الحالية" : "Current status"}</strong>
          <div className="mt-1">
            {activeGrantEligibility?.message ||
              (isArabic
                ? "لم تتوفر أهلية فعالة من Backend."
                : "No effective eligibility was returned by the backend.")}
          </div>
        </div>
      )}
    </div>
  );
  const creditAfterFormContent = creditUser && (
    <div className="mt-4 space-y-4">
      <div className="rounded-app border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
        <strong>
          {isArabic
            ? "تأثير نوع الحساب المختار"
            : "Selected account type effect"}
        </strong>
        <div className="mt-1">
          {selectedAccountType === "AGENT"
            ? isArabic
              ? "الوكيل يحتاج اعتمادًا تجاريًا وصلاحية CREDIT للحساب، ثم يرث سياسة الوكلاء للقسم. CUSTOM استثناء وDENY منع صريح."
              : "An agent needs commercial approval and account CREDIT authorization, then inherits the section's agent policy. CUSTOM is an exception and DENY is an explicit block."
            : isArabic
              ? "العميل يمكنه وراثة سياسة القسم الافتراضية عند تفعيلها، أو استخدام منحة خاصة محفوظة."
              : "A customer can inherit an enabled section default policy or use a saved custom grant."}
        </div>
      </div>
      <div className="rounded-app border border-line bg-surface-muted p-app-4">
        <h3 className="mb-3 text-base font-bold text-content">
          {isArabic ? "ملخص صلاحية CREDIT والسقف الإجمالي" : "CREDIT authorization and global cap"}
        </h3>
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <span className="text-sm text-content-muted">
              {selectedAccountType === "AGENT"
                ? (isArabic ? "تصريح CREDIT" : "CREDIT authorization")
                : (isArabic ? "تحكم الحساب" : "Account control")}
            </span>
            <strong className="block">
              {creditAccount?.enabled
                ? isArabic
                  ? "مفعّل"
                  : "Enabled"
                : isArabic
                  ? "غير مفعّل"
                  : "Disabled"}
            </strong>
          </div>
          <div>
            <span className="text-sm text-content-muted">
              {isArabic ? "السقف المشترك" : "Shared cap"}
            </span>
            <strong className="block">
              {creditAccount?.limitMode === "UNLIMITED" ? (
                isArabic ? (
                  "غير محدود"
                ) : (
                  "Unlimited"
                )
              ) : (
                <CreditAmount
                  amount={creditAccount?.creditLimit}
                  currency={creditAccount?.currency}
                />
              )}
            </strong>
          </div>
          <div>
            <span className="text-sm text-content-muted">
              {isArabic ? "المستخدم" : "Used"}
            </span>
            <strong className="block">
              <CreditAmount
                amount={creditAccount?.usedAmount}
                currency={creditAccount?.currency}
              />
            </strong>
          </div>
          <div>
            <span className="text-sm text-content-muted">
              {isArabic ? "المتاح" : "Available"}
            </span>
            <strong className="block">
              {creditAccount?.availableAmount == null &&
              creditAccount?.isUnlimited ? (
                isArabic ? (
                  "غير محدود"
                ) : (
                  "Unlimited"
                )
              ) : (
                <CreditAmount
                  amount={creditAccount?.availableAmount}
                  currency={creditAccount?.currency}
                />
              )}
            </strong>
          </div>
        </div>
      </div>
      <div>
        <h3 className="mb-3 text-base font-bold text-content">
          {isArabic ? "المنح الائتمانية حسب القسم" : "Credit grants by section"}
        </h3>
        <UniversalTable
          columns={grantColumns}
          data={PAYMENT_SECTION_OPTIONS.map((section) => ({
            sectionCode: section.value,
          }))}
          lang={isArabic ? "ar" : "en"}
          emptyMessage={isArabic ? "لا توجد أقسام" : "No sections"}
        />
      </div>
    </div>
  );

  const isBusy = Object.values(loading).some(Boolean);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="container-fluid py-5">
      <PageHeader
        titleAr="إدارة المستخدمين"
        titleEn="Users Management"
        subtitleAr="إدارة الحسابات والأدوار والحالة"
        subtitleEn="Manage accounts, roles and status"
        actions={
          <AdminPageActions>
            <ActionButton
              action="add"
              showLabel
              onClick={() => {
                setFormErrors({});
                setFormModal({ show: true, mode: "create", user: null });
              }}
            />
          </AdminPageActions>
        }
      />

      <div className="position-relative bg-white rounded shadow-sm overflow-hidden">
        <LoadingOverlay
          show={isBusy}
          text={isArabic ? "جاري التحميل..." : "Loading..."}
        />
        <ErrorOverlay
          show={Boolean(error)}
          message={errorMessage(error, "Unable to load users")}
        />
        <UniversalTable
          columns={columns}
          data={usersList}
          lang={isArabic ? "ar" : "en"}
          emptyMessage={isArabic ? "لا يوجد مستخدمون" : "No users found"}
        />
      </div>

      <div className="mt-4">
        <PaginationComponent
          total={total}
          page={page}
          limit={limit}
          totalPages={totalPages}
          onPageChange={setPage}
          onLimitChange={(nextLimit) => {
            setLimit(nextLimit);
            setPage(1);
          }}
        />
      </div>

      <UniversalFormModal
        show={formModal.show}
        onHide={closeForm}
        onSave={handleSave}
        config={formConfig}
        initialData={normalizeUserForForm(formModal.user)}
        errors={formErrors}
        loading={loading.create || loading.update}
        titleAr={
          formModal.mode === "create" ? "إضافة مستخدم" : "تعديل المستخدم"
        }
        titleEn={formModal.mode === "create" ? "Create User" : "Edit User"}
      />

      <ChangePasswordModal
        show={Boolean(passwordUser)}
        onHide={() => setPasswordUser(null)}
        userId={passwordUser?._id}
        userName={passwordUser?.username}
        requireCurrentPassword={false}
      />

      <ConfirmDialog
        show={Boolean(deactivateUser)}
        onHide={() => setDeactivateUser(null)}
        onConfirm={confirmDeactivate}
        loading={loading.delete}
        variant="block"
        title={isArabic ? "تعطيل المستخدم" : "Deactivate user"}
        message={
          isArabic
            ? `هل تريد تعطيل حساب ${deactivateUser?.username || "المستخدم"}؟`
            : `Deactivate ${deactivateUser?.username || "this user"}?`
        }
        confirmText={isArabic ? "تأكيد التعطيل" : "Deactivate"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
      />

      <EntityDetailsModal
        show={Boolean(detailsUser)}
        onHide={() => setDetailsUser(null)}
        title={detailsUser?.username || "User"}
        images={detailsUser?.profileImage ? [detailsUser.profileImage] : []}
        fields={
          detailsUser
            ? [
                {
                  label: isArabic ? "الاسم" : "Name",
                  value:
                    `${detailsUser.firstName || ""} ${detailsUser.lastName || ""}`.trim(),
                },
                {
                  label: isArabic ? "البريد" : "Email",
                  value: detailsUser.email,
                },
                { label: isArabic ? "الدور" : "Role", value: detailsUser.role },
                {
                  label: isArabic ? "الحالة" : "Status",
                  value: detailsUser.isActive
                    ? isArabic
                      ? "نشط"
                      : "Active"
                    : isArabic
                      ? "معطل"
                      : "Inactive",
                },
                ...(isSuperAdmin
                  ? [
                      {
                        label: isArabic
                          ? "نوع الحساب التجاري"
                          : "Commercial account type",
                        value:
                          detailsUser.commercialProfile?.accountType ||
                          "CUSTOMER",
                      },
                      {
                        label: isArabic
                          ? "حالة اعتماد الوكيل"
                          : "Agent approval status",
                        value:
                          detailsUser.commercialProfile?.agentApprovalStatus ||
                          "NOT_APPLICABLE",
                      },
                      {
                        label: isArabic
                          ? "حالة الحد الإجمالي"
                          : "Global credit status",
                        value: detailsUser.creditAccount?.enabled
                          ? isArabic
                            ? "مفعّل"
                            : "Enabled"
                          : isArabic
                            ? "غير مفعّل"
                            : "Disabled",
                      },
                      {
                        label: isArabic
                          ? "الحد الإجمالي"
                          : "Global credit limit",
                        value: detailsUser.creditAccount?.creditLimit ?? "—",
                      },
                      {
                        label: isArabic ? "المستخدم" : "Used amount",
                        value: detailsUser.creditAccount?.usedAmount ?? "—",
                      },
                    ]
                  : []),
              ]
            : []
        }
      />

      <UniversalFormModal
        show={creditModal.show && !grantModal.show}
        onHide={() => {
          setCreditModal({ show: false, user: null });
          setGrantModal({ show: false, sectionCode: null, initialData: null });
          setCreditConfirmation(null);
          setCreditFormErrors({});
          setCommercialProfileFormState({});
        }}
        onSave={requestCommercialProfileSave}
        config={commercialProfileFormConfig}
        initialData={commercialProfileInitialData}
        onFormStateChange={setCommercialProfileFormState}
        errors={creditFormErrors}
        loading={
          loading.commercialProfile || loading.credit || loading.creditGrant
        }
        afterFormContent={creditAfterFormContent}
        titleAr="إدارة الحساب التجاري والمنح الائتمانية"
        titleEn="Commercial profile and credit grants"
      />

      <UniversalFormModal
        show={grantModal.show}
        onHide={() => {
          if (!loading.creditGrant) {
            setGrantModal({
              show: false,
              sectionCode: null,
              initialData: null,
            });
            setGrantFormState({});
          }
        }}
        onSave={requestGrantSave}
        config={grantFormConfig}
        initialData={
          grantModal.initialData || {
            mode: "INHERIT",
            currency: creditAccount?.currency || "SAR",
          }
        }
        onFormStateChange={setGrantFormState}
        errors={creditFormErrors}
        loading={loading.creditGrant}
        afterFormContent={grantAfterFormContent}
        titleAr={`منحة ائتمانية: ${creditUser?.username || creditUser?.email || "المستخدم"} — ${sectionLabel(grantModal.sectionCode)}`}
        titleEn={`Credit grant: ${creditUser?.username || creditUser?.email || "User"} — ${sectionLabel(grantModal.sectionCode)}`}
      />

      <ConfirmDialog
        show={Boolean(creditConfirmation)}
        onHide={() => setCreditConfirmation(null)}
        onConfirm={confirmCreditChange}
        loading={
          loading.commercialProfile || loading.credit || loading.creditGrant
        }
        title={isArabic ? "تأكيد تحديث الائتمان" : "Confirm credit update"}
        message={
          creditConfirmation?.type === "commercialProfile"
            ? isArabic
              ? "قد يؤثر تغيير نوع الحساب أو اعتماد الوكيل على طلبات CREDIT الجديدة فقط. هل تريد المتابعة؟"
              : "Changing the account type or agent approval may affect new credit requests only. Continue?"
            : isArabic
              ? "سيتم تطبيق المنحة الفردية على طلبات CREDIT الجديدة وفق سياسة القسم. هل تريد المتابعة؟"
              : "The individual grant will apply to new credit requests under the section policy. Continue?"
        }
        confirmText={isArabic ? "تأكيد الحفظ" : "Confirm save"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
        variant="warning"
      />
    </div>
  );
}

/*
=============================================================================
paymentConfigurationFormConfig.js
=============================================================================

Config ذكي لإعدادات الدفع.

يعتمد على:
-----------------------------------------------------------------------------
- PaymentMethod.configurationType
- PaymentProvider.supportedPaymentMethods
- BankAccount
=============================================================================
*/

import {
  PAYMENT_CONFIGURATION_TYPES,
  PAYMENT_CURRENCY_OPTIONS,
  PAYMENT_SECTION_OPTIONS,
  isPaymentMethodAvailableForConfiguration,
} from "../../../../constants/payments/paymentConfigurationConstants";

/*
=============================================================================
Payment Method Options
=============================================================================
*/

const HIDDEN_CONFIGURATION_METHOD_CODES =
  new Set([
    "ONLINE_PAYMENT",
  ]);

/*
هذه الطرق الأساسية ينشئها Payment Method Seeder.
تستخدم فقط قبل وصول أي بيانات من Redux، ولا تضاف فوق
قائمة Backend حتى لا يظهر خيار محذوف أو غير مفعّل.
*/
const REQUIRED_CONFIGURATION_METHODS = [
  ["BANK_TRANSFER", "تحويل بنكي", "Bank Transfer", "offline"],
  ["SADAD", "سداد", "SADAD", "invoice"],
  ["CARD", "الدفع الإلكتروني", "Online Payment", "online"],
  ["CREDIT", "آجل", "Credit", "credit"],
  ["ADVANCE_BALANCE", "الرصيد المقدم", "Advance Balance", "wallet"],
  ["CASH", "نقداً", "Cash", "cash"],
].map(([code, nameAr, nameEn]) => ({
  code,
  nameAr,
  nameEn,
  type:
    code === "BANK_TRANSFER"
      ? "offline"
      : code === "SADAD"
        ? "invoice"
        : code === "CARD"
          ? "online"
          : code.toLowerCase(),
  requiresBankAccount:
    code === "BANK_TRANSFER",
  requiresPaymentProvider:
    ["SADAD", "CARD"].includes(code),
  requiresProofUpload:
    code === "BANK_TRANSFER",
  isActive: true,
  isDeleted: false,
}));

const buildConfigurationPaymentMethods = (
  paymentMethods = [],
) => {
  const methodsByCode = new Map();

  paymentMethods.forEach((method) => {
    const code = String(
      method?.code || "",
    )
      .trim()
      .toUpperCase();

    if (
      !code ||
      method.isActive === false ||
      HIDDEN_CONFIGURATION_METHOD_CODES.has(
        code,
      )
    ) {
      return;
    }

    methodsByCode.set(code, {
      ...method,
      code,
    });
  });

  if (!paymentMethods.length) {
    REQUIRED_CONFIGURATION_METHODS.forEach((method) => {
      methodsByCode.set(method.code, method);
    });
  }

  return Array.from(
    methodsByCode.values(),
  );
};

const buildPaymentMethodOptions = (paymentMethods = []) =>
  paymentMethods
    .filter(
      isPaymentMethodAvailableForConfiguration,
    )
    .map((method) => ({
      value: method.code,

      labelAr: method.nameAr || method.nameEn || method.code,

      labelEn: method.nameEn || method.nameAr || method.code,
    }));

/*
=============================================================================
Provider Options
=============================================================================
*/

const buildProviderOptions = (paymentProviders = [], paymentMethodCode) =>
  paymentProviders
    .filter((provider) => {
      if (!provider || provider.isActive === false) {
        return false;
      }

      const supportedMethods =
        provider.supportedPaymentMethods || provider.paymentMethodCodes || [];

      return supportedMethods.includes(paymentMethodCode);
    })
    .map((provider) => ({
      value: provider._id,

      labelAr: provider.nameAr || provider.nameEn || provider.code,

      labelEn: provider.nameEn || provider.nameAr || provider.code,
    }));

/*
=============================================================================
Bank Account Options
=============================================================================
*/

const buildBankAccountOptions = (bankAccounts = []) =>
  bankAccounts
    .filter((account) => account && account.isActive !== false)
    .map((account) => {
      const bankNameAr =
        account.bankNameAr || account.bankName || account.bankNameEn || "";

      const bankNameEn =
        account.bankNameEn || account.bankName || account.bankNameAr || "";

      const accountNameAr =
        account.accountNameAr ||
        account.beneficiaryName ||
        account.accountNameEn ||
        "";

      const accountNameEn =
        account.accountNameEn ||
        account.beneficiaryName ||
        account.accountNameAr ||
        "";

      const iban = account.iban || "";

      return {
        value: account._id,

        labelAr: [bankNameAr, accountNameAr, iban].filter(Boolean).join(" — "),

        labelEn: [bankNameEn, accountNameEn, iban].filter(Boolean).join(" — "),
      };
    });

const getPaymentMethodConfigurationType = (
  paymentMethod,
) => {
  if (
    paymentMethod?.configurationType
  ) {
    return paymentMethod.configurationType;
  }

  if (
    paymentMethod?.requiresBankAccount
  ) {
    return PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT;
  }

  if (
    paymentMethod?.requiresPaymentProvider
  ) {
    return PAYMENT_CONFIGURATION_TYPES.PROVIDER;
  }

  return PAYMENT_CONFIGURATION_TYPES.MANUAL;
};

const buildCreditPolicyFields = () => [
  {
    name: "configurationType",
    type: "hidden",
    defaultValue: PAYMENT_CONFIGURATION_TYPES.MANUAL,
    order: 3,
  },
  {
    name: "creditPolicy.customer.enabled",
    type: "checkbox",
    labelAr: "السماح للعملاء باستخدام الدفع الآجل",
    labelEn: "Allow customers to use credit",
    defaultValue: false,
    order: 4,
    col: 12,
  },
  {
    name: "creditPolicy.customer.defaultGrantEnabled",
    type: "checkbox",
    labelAr: "منحة افتراضية لكل عميل",
    labelEn: "Default grant for every customer",
    defaultValue: false,
    visibleWhen: (formState) => formState?.creditPolicy?.customer?.enabled === true,
    order: 5,
    col: 12,
  },
  {
    name: "creditPolicy.customer.defaultLimitMode",
    type: "select",
    labelAr: "نوع الحد الافتراضي",
    labelEn: "Default limit type",
    options: [
      { value: "LIMITED", labelAr: "حد محدد", labelEn: "Limited" },
      { value: "UNLIMITED", labelAr: "غير محدود", labelEn: "Unlimited" },
    ],
    defaultValue: "LIMITED",
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.customer?.enabled === true
      && formState?.creditPolicy?.customer?.defaultGrantEnabled === true,
    order: 6,
    col: 4,
  },
  {
    name: "creditPolicy.customer.defaultCreditLimit",
    type: "number",
    labelAr: "الحد الافتراضي لكل عميل",
    labelEn: "Default credit limit per customer",
    min: 0,
    step: 0.01,
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.customer?.enabled === true
      && formState?.creditPolicy?.customer?.defaultGrantEnabled === true
      && formState?.creditPolicy?.customer?.defaultLimitMode !== "UNLIMITED",
    order: 7,
    col: 4,
  },
  {
    name: "creditPolicy.customer.defaultTermsDays",
    type: "number",
    labelAr: "مهلة السداد الافتراضية (يوم)",
    labelEn: "Default repayment term (days)",
    min: 1,
    step: 1,
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.customer?.enabled === true
      && formState?.creditPolicy?.customer?.defaultGrantEnabled === true,
    order: 8,
    col: 4,
  },
  {
    name: "creditPolicy.customer.currency",
    type: "select",
    labelAr: "عملة المنحة الافتراضية",
    labelEn: "Default grant currency",
    options: PAYMENT_CURRENCY_OPTIONS,
    defaultValue: "SAR",
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.customer?.enabled === true
      && formState?.creditPolicy?.customer?.defaultGrantEnabled === true,
    order: 9,
    col: 4,
  },
  {
    name: "creditPolicy.agent.enabled",
    type: "checkbox",
    labelAr: "السماح للوكلاء باستخدام الدفع الآجل",
    labelEn: "Allow agents to use credit",
    defaultValue: false,
    order: 10,
    col: 12,
  },
  {
    name: "creditPolicy.agent.defaultLimitMode",
    type: "select",
    labelAr: "نوع الحد الافتراضي للوكلاء",
    labelEn: "Agent default limit type",
    options: [
      { value: "LIMITED", labelAr: "حد محدد", labelEn: "Limited" },
      { value: "UNLIMITED", labelAr: "غير محدود", labelEn: "Unlimited" },
    ],
    defaultValue: "LIMITED",
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.agent?.enabled === true,
    order: 11,
    col: 4,
  },
  {
    name: "creditPolicy.agent.defaultCreditLimit",
    type: "number",
    labelAr: "الحد الافتراضي لكل وكيل",
    labelEn: "Default credit limit per agent",
    min: 0,
    step: 0.01,
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.agent?.enabled === true
      && formState?.creditPolicy?.agent?.defaultLimitMode !== "UNLIMITED",
    order: 12,
    col: 4,
  },
  {
    name: "creditPolicy.agent.defaultTermsDays",
    type: "number",
    labelAr: "مهلة السداد الافتراضية للوكلاء (يوم)",
    labelEn: "Default agent repayment term (days)",
    min: 1,
    step: 1,
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.agent?.enabled === true,
    order: 13,
    col: 4,
  },
  {
    name: "creditPolicy.agent.currency",
    type: "select",
    labelAr: "عملة سياسة الوكلاء",
    labelEn: "Agent policy currency",
    options: PAYMENT_CURRENCY_OPTIONS,
    defaultValue: "SAR",
    required: true,
    visibleWhen: (formState) => formState?.creditPolicy?.agent?.enabled === true,
    order: 14,
    col: 4,
  },
  {
    name: "creditPolicy.agent.notice",
    type: "section",
    labelAr: "توريث الوكلاء",
    labelEn: "Agent inheritance",
    helpTextAr: "الوكيل المعتمد والمصرح له بالائتمان يرث هذه السياسة. تبقى CUSTOM استثناءً وDENY منعًا صريحًا.",
    helpTextEn: "An approved, credit-authorized agent inherits this policy. CUSTOM remains an exception and DENY remains an explicit block.",
    visibleWhen: (formState) => formState?.creditPolicy?.agent?.enabled === true,
    order: 15,
    col: 12,
  },
  {
    name: "creditPolicy.overdue.graceDays",
    type: "number",
    labelAr: "فترة السماح بعد الاستحقاق (يوم)",
    labelEn: "Overdue grace period (days)",
    min: 0,
    step: 1,
    defaultValue: 0,
    order: 12,
    col: 4,
  },
  {
    name: "creditPolicy.overdue.reminderEnabled",
    type: "checkbox",
    labelAr: "تفعيل تذكيرات الاستحقاق المؤجلة",
    labelEn: "Enable deferred due reminders",
    defaultValue: false,
    order: 13,
    col: 4,
  },
  {
    name: "creditPolicy.overdue.reminderLeadDays",
    type: "number",
    labelAr: "التذكير قبل الاستحقاق (يوم)",
    labelEn: "Due reminder lead time (days)",
    min: 0,
    step: 1,
    defaultValue: 0,
    visibleWhen: (formState) => formState?.creditPolicy?.overdue?.reminderEnabled === true,
    order: 14,
    col: 4,
  },
  {
    name: "creditPolicy.overdue.reminderIntervalDays",
    type: "number",
    labelAr: "فاصل التذكير للمديونية المتأخرة (يوم)",
    labelEn: "Overdue reminder interval (days)",
    min: 1,
    step: 1,
    defaultValue: 7,
    visibleWhen: (formState) => formState?.creditPolicy?.overdue?.reminderEnabled === true,
    order: 15,
    col: 4,
  },
];

const buildAdvanceBalancePolicyFields = () => [
  {
    name: "configurationType", type: "hidden",
    defaultValue: PAYMENT_CONFIGURATION_TYPES.MANUAL, order: 3,
  },
  {
    name: "advanceBalancePolicy.customer.enabled", type: "checkbox",
    labelAr: "السماح للعملاء بالدفع من الرصيد المقدم",
    labelEn: "Allow customers to pay from advance balance",
    defaultValue: false, order: 4, col: 12,
  },
  {
    name: "advanceBalancePolicy.agent.enabled", type: "checkbox",
    labelAr: "السماح للوكلاء بالدفع من الرصيد المقدم",
    labelEn: "Allow agents to pay from advance balance",
    defaultValue: false, order: 5, col: 12,
  },
];

/*
=============================================================================
Common Fields
=============================================================================

هذه الحقول مشتركة بين جميع طرق الدفع، لذلك لا توضع داخل الفروع الشرطية.
=============================================================================
*/

const buildCommonFields = ({ paymentMethods, sectionOptions }) => [
  {
    name: "sectionCode",

    type: "select",

    labelAr: "القسم",

    labelEn: "Section",

    options: sectionOptions,

    required: true,

    defaultValue: "",

    order: 1,

    col: 6,
  },

  {
    name: "paymentMethodCode",

    type: "select",

    labelAr: "طريقة الدفع",

    labelEn: "Payment method",

    options: buildPaymentMethodOptions(paymentMethods),

    required: true,

    defaultValue: "",

    order: 2,

    col: 6,

    onValueChange: ({
      value,
      next,
    }) => {
      const method =
        paymentMethods.find(
          (item) =>
            String(
              item?.code || "",
            ).toUpperCase() ===
            String(value || "").toUpperCase(),
        );

      const configurationType =
        getPaymentMethodConfigurationType(
          method,
        );

      return {
        ...next,
        paymentMethodCode: value,
        configurationType,
        providerId: "",
        bankAccountIds: [],
        displayNameAr:
          method?.nameAr || "",
        displayNameEn:
          method?.nameEn || "",
        instructionsAr: "",
        instructionsEn: "",
        requiresAttachment: Boolean(
          method?.requiresProofUpload,
        ),
        requiresReference:
          String(value).toUpperCase() ===
          "BANK_TRANSFER",
      };
    },
  },

  {
    name: "supportedCurrencies",

    type: "checkbox-group",

    valueMode: "array",

    labelAr: "العملات المدعومة",

    labelEn: "Supported currencies",

    options: PAYMENT_CURRENCY_OPTIONS,

    defaultValue: ["SAR"],

    required: true,

    order: 10,

    col: 12,
  },

  {
    name: "displayNameAr",

    type: "text",

    labelAr: "الاسم الظاهر بالعربية",

    labelEn: "Arabic display name",

    order: 20,

    col: 6,
  },

  {
    name: "displayNameEn",

    type: "text",

    labelAr: "الاسم الظاهر بالإنجليزية",

    labelEn: "English display name",

    order: 21,

    col: 6,
  },

  {
    name: "instructionsAr",

    type: "textarea",

    labelAr: "التعليمات بالعربية",

    labelEn: "Arabic instructions",

    rows: 4,

    order: 30,

    col: 6,
  },

  {
    name: "instructionsEn",

    type: "textarea",

    labelAr: "التعليمات بالإنجليزية",

    labelEn: "English instructions",

    rows: 4,

    order: 31,

    col: 6,
  },

  {
    name: "requiresAttachment",

    type: "checkbox",

    labelAr: "يتطلب إرفاق ملف",

    labelEn: "Requires attachment",

    defaultValue: false,

    order: 40,

    col: 6,
  },

  {
    name: "requiresReference",

    type: "checkbox",

    labelAr: "يتطلب رقمًا مرجعيًا",

    labelEn: "Requires reference number",

    defaultValue: false,

    order: 41,

    col: 6,
  },

  {
    name: "minimumAmount",

    type: "number",

    labelAr: "الحد الأدنى للمبلغ",

    labelEn: "Minimum amount",

    min: 0,

    step: 0.01,

    order: 50,

    col: 6,
  },

  {
    name: "maximumAmount",

    type: "number",

    labelAr: "الحد الأعلى للمبلغ",

    labelEn: "Maximum amount",

    min: 0,

    step: 0.01,

    order: 51,

    col: 6,
  },

  {
    name: "availableFrom",

    type: "date",

    labelAr: "متاح من",

    labelEn: "Available from",

    order: 60,

    col: 6,
  },

  {
    name: "availableUntil",

    type: "date",

    labelAr: "متاح حتى",

    labelEn: "Available until",

    order: 61,

    col: 6,
  },

  {
    name: "sortOrder",

    type: "number",

    labelAr: "ترتيب العرض",

    labelEn: "Display order",

    defaultValue: 0,

    min: 0,

    step: 1,

    order: 70,

    col: 6,
  },

  {
    name: "isActive",

    type: "checkbox",

    labelAr: "مفعّل",

    labelEn: "Active",

    defaultValue: true,

    order: 71,

    col: 6,
  },
];

/*
=============================================================================
Conditional Fields
=============================================================================

كل فرع يحتوي فقط الحقول الخاصة به.
=============================================================================
*/

const buildConditionalFields = ({
  paymentMethods = [],
  paymentProviders = [],
  bankAccounts = [],
}) =>
  paymentMethods.reduce((conditionalFields, paymentMethod) => {
    if (
      !paymentMethod?.code ||
      paymentMethod.isActive === false ||
      HIDDEN_CONFIGURATION_METHOD_CODES.has(
        String(paymentMethod.code).toUpperCase(),
      )
    ) {
      return conditionalFields;
    }

    const { code } = paymentMethod;

    if (String(code).toUpperCase() === "CREDIT") {
      conditionalFields[code] = buildCreditPolicyFields();
      return conditionalFields;
    }

    if (String(code).toUpperCase() === "ADVANCE_BALANCE") {
      conditionalFields[code] = buildAdvanceBalancePolicyFields();
      return conditionalFields;
    }

    const configurationType =
      getPaymentMethodConfigurationType(
        paymentMethod,
      );

    /*
      =======================================================================
      Bank Account
      =======================================================================
      */

    if (configurationType === PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT) {
      conditionalFields[code] = [
        {
          name: "configurationType",

          type: "hidden",

          defaultValue: PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT,

          order: 3,
        },

        {
          name: "bankAccountIds",

          type: "checkbox-group",

          valueMode: "array",

          labelAr: "الحسابات البنكية",

          labelEn: "Bank accounts",

          options: buildBankAccountOptions(bankAccounts),

          defaultValue: [],

          required: true,

          order: 4,

          col: 12,
        },
      ];

      return conditionalFields;
    }

    /*
      =======================================================================
      Provider
      =======================================================================
      */

    if (configurationType === PAYMENT_CONFIGURATION_TYPES.PROVIDER) {
      conditionalFields[code] = [
        {
          name: "configurationType",

          type: "hidden",

          defaultValue: PAYMENT_CONFIGURATION_TYPES.PROVIDER,

          order: 3,
        },

        {
          name: "providerId",

          type: "select",

          labelAr: "مزود الدفع",

          labelEn: "Payment provider",

          options: buildProviderOptions(paymentProviders, code),

          defaultValue: "",

          required: true,

          order: 4,

          col: 12,
        },
      ];

      return conditionalFields;
    }

    /*
      =======================================================================
      Manual
      =======================================================================
      */

    conditionalFields[code] = [
      {
        name: "configurationType",

        type: "hidden",

        defaultValue: PAYMENT_CONFIGURATION_TYPES.MANUAL,

        order: 3,
      },
    ];

    return conditionalFields;
  }, {});

/*
=============================================================================
Main Config Builder
=============================================================================
*/

export const buildPaymentConfigurationFormConfig = ({
  paymentMethods = [],
  paymentProviders = [],
  bankAccounts = [],

  sectionOptions = PAYMENT_SECTION_OPTIONS,
} = {}) => {
  const configurationPaymentMethods =
    buildConfigurationPaymentMethods(
      paymentMethods,
    );

  return {
    conditionKey: "paymentMethodCode",

    commonFields: buildCommonFields({
      paymentMethods:
        configurationPaymentMethods,
      sectionOptions,
    }),

    conditionalFields: buildConditionalFields({
      paymentMethods:
        configurationPaymentMethods,
      paymentProviders,
      bankAccounts,
    }),
  };
};

export default buildPaymentConfigurationFormConfig;

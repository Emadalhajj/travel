import mongoose from "mongoose";
import { USER_ROLES, USER_ROLE_VALUES } from "../constants/auth/roles.js";
import {
  DEFAULT_CURRENCY,
  SUPPORTED_CURRENCIES,
} from "../constants/currencies.js";
import {
  CREDIT_DEFAULT_TERMS_DAYS,
  CREDIT_MAX_LIMIT,
  CREDIT_MAX_TERMS_DAYS,
} from "../constants/payments/credit-constants.js";
import {
  AGENT_APPROVAL_STATUSES,
  AGENT_APPROVAL_STATUS_VALUES,
  COMMERCIAL_ACCOUNT_TYPES,
  COMMERCIAL_ACCOUNT_TYPE_VALUES,
  CREDIT_SECTION_GRANT_MODE_VALUES,
  CREDIT_SECTION_GRANT_MODES,
  CREDIT_LIMIT_MODE_VALUES,
  CREDIT_LIMIT_MODES,
} from "../constants/payments/credit-eligibility-constants.js";
import { PAYMENT_SECTION_CODE_VALUES } from "../constants/payments/payment-section-codes.js";

/*
أهلية الائتمان والحد لكل عميل/وكيل. usedAmount هو مجموع الالتزامات
المثبتة (RESERVED) فقط، ويُعدَّل من خدمة الائتمان داخل معاملة MongoDB
مع PaymentTransaction؛ ولا يُعدَّل من نماذج الإدارة العامة.
*/
const creditAccountSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    limitMode: {
      type: String,
      enum: CREDIT_LIMIT_MODE_VALUES,
      default: CREDIT_LIMIT_MODES.LIMITED,
      required: true,
    },
    creditLimit: { type: Number, default: 0, min: 0, max: CREDIT_MAX_LIMIT },
    currency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      default: DEFAULT_CURRENCY,
      uppercase: true,
      trim: true,
    },
    defaultTermsDays: {
      type: Number,
      default: CREDIT_DEFAULT_TERMS_DAYS,
      min: 1,
      max: CREDIT_MAX_TERMS_DAYS,
      validate: {
        validator: Number.isInteger,
        message: "defaultTermsDays must be an integer",
      },
    },
    usedAmount: { type: Number, default: 0, min: 0 },
    // Section counters are updated only by the atomic credit reservation
    // service. They make a per-section limit enforceable without a second
    // ledger or a migration of every customer.
    sectionUsage: [
      {
        sectionCode: {
          type: String,
          enum: PAYMENT_SECTION_CODE_VALUES,
          required: true,
          uppercase: true,
          trim: true,
        },
        usedAmount: { type: Number, default: 0, min: 0 },
      },
    ],
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const commercialProfileSchema = new mongoose.Schema(
  {
    accountType: {
      type: String,
      enum: COMMERCIAL_ACCOUNT_TYPE_VALUES,
      default: COMMERCIAL_ACCOUNT_TYPES.CUSTOMER,
      required: true,
    },
    agentApprovalStatus: {
      type: String,
      enum: AGENT_APPROVAL_STATUS_VALUES,
      default: AGENT_APPROVAL_STATUSES.NOT_APPLICABLE,
      required: true,
    },
  },
  { _id: false },
);

const creditSectionGrantSchema = new mongoose.Schema(
  {
    sectionCode: {
      type: String,
      enum: PAYMENT_SECTION_CODE_VALUES,
      required: true,
      uppercase: true,
      trim: true,
    },
    mode: {
      type: String,
      enum: CREDIT_SECTION_GRANT_MODE_VALUES,
      default: CREDIT_SECTION_GRANT_MODES.INHERIT,
      required: true,
    },
    limitMode: {
      type: String,
      enum: CREDIT_LIMIT_MODE_VALUES,
      default: CREDIT_LIMIT_MODES.LIMITED,
      required: true,
    },
    creditLimit: { type: Number, default: null, min: 0, max: CREDIT_MAX_LIMIT },
    termsDays: {
      type: Number,
      default: null,
      min: 1,
      max: CREDIT_MAX_TERMS_DAYS,
    },
    currency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      default: null,
      uppercase: true,
      trim: true,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedAt: { type: Date, default: null },
  },
  { _id: false },
);

const userModel = new mongoose.Schema(
  {
    firstName: {
      type: String,
      // required: true,
      trim: true,
    },
    lastName: {
      type: String,
      // required: true,
      trim: true,
    },
    username: {
      type: String,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      unique: true,
      lowercase: true,
    },
    password: {
      type: String,
      trim: true,
      minlength: [6, "(الحد الأدنى 6 أحرف) : must be long 6 minimam"],
      required: function () {
        return !this.googleId;
      },
      select: false, // ← مهم: لا يُرجع كلمة المرور في أي query تلقائيًا
    },
    profileImage: {
      type: String,
    },
    // avatar: { type: String, default: "" },
    resetPasswordToken: {
      type: String,
      select: false,
    },
    resetPasswordExpires: {
      type: Date,
      select: false,
    },
    googleId: {
      type: String,
      select: false,
    },
    passwordChangedAt: {
      type: Date,
      select: false,
    },
    isActive: { type: Boolean, default: true }, // لتحديد ما إذا كان المستخدم نشطًا أم لا

    // إذا كان المستخدم نشطًا، يمكنه تسجيل الدخول واستخدام التطبيق
    role: {
      type: String,
      enum: USER_ROLE_VALUES,
      default: USER_ROLES.USER,
    },
    // Missing values on existing documents intentionally mean CUSTOMER.
    // Mongoose applies this default only to a new write; eligibility also
    // handles physically absent legacy fields without any migration.
    commercialProfile: {
      type: commercialProfileSchema,
      default: () => ({
        accountType: COMMERCIAL_ACCOUNT_TYPES.CUSTOMER,
        agentApprovalStatus: AGENT_APPROVAL_STATUSES.NOT_APPLICABLE,
      }),
    },
    creditSectionGrants: { type: [creditSectionGrantSchema], default: undefined },
    creditAccount: { type: creditAccountSchema, default: undefined },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
    collection: "User", // اسم المجموعه في قاعدة البيانات
  },
);

const removeSecurityMetadata = (_document, value) => {
  delete value.password;
  delete value.resetPasswordToken;
  delete value.resetPasswordExpires;
  delete value.googleId;
  delete value.passwordChangedAt;
  return value;
};

userModel.set("toJSON", { transform: removeSecurityMetadata });
userModel.set("toObject", { transform: removeSecurityMetadata });

export default mongoose.model("User", userModel);

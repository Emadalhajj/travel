import mongoose from "mongoose";
import { USER_ROLES, USER_ROLE_VALUES } from "../constants/auth/roles.js";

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

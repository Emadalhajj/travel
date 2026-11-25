import mongoose, { Schema } from "mongoose";
import { productPricingPolicySchema } from "./shared/product-pricing-policy-schema.js";

const visaSchema = new Schema(
  {
    //id
    // visaId:{ type: Number , unique : true} ,
    // اسم نوع التأشيرة (مثل: تأشيرة زيارة عائلية)
    name: {
      ar: {
        type: String,
        required: [true, "اسم التأشيرة بالعربية مطلوب"],
        trim: true,
      },
      en: {
        type: String,
        required: [true, "اسم التأشيرة بالإنجليزية مطلوب"],
        trim: true,
      },
    },
    // وصف التأشيرة وتفاصيلها
    description: {
         ar: {
        type: String,
        required: [true, "الوصف بالعربية مطلوب"],
        trim: true,
      },
      en: {
        type: String,
        required: [true, "الوصف بالإنجليزية مطلوب"],
        trim: true,
      },
    },
    // مدة الإقامة المسموح بها
    duration: {
      type: String,
      required: [true, "مدة التأشيرة مطلوبة"],
    },
    // مدة الصلاحية (مثلاً: 3 أشهر من تاريخ الإصدار)
    validity: {
      type: String,
      required: [true, "صلاحية التأشيرة مطلوبة"],
    },
    // السعر (لأغراض الفواتير والعروض)
    price: {
      type: Number,
      required: [true, "السعر مطلوب"],
    },
    // Administrative estimate only. Booking cancellation deductions use confirmed booking evidence.
    estimatedExternalFees: {
      type: Number,
      min: 0,
      default: null,
    },
    pricingPolicy: {
      type: productPricingPolicySchema,
      default: undefined,
    },
    // صورة أو أيقونة للتأشيرة
    images: [{ type: String }],   // ← مصفوفة من المسارات
    // نوع التأشيرة (زيارة – عمل – حج – عمرة – أخرى)
    visaType: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "VisaType",
      required: true,
    },
    // ISO code is the canonical administrative value; bilingual names are derived server-side.
    countryCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 2,
      default: "SA",
    },
    country: {
      ar: { type: String, required: true, default: "المملكة العربية السعودية" },
      en: { type: String, required: true, default: "Saudi Arabia" },
    },
  // منتج من ضمن المنتجات الدائمة الوفرة 
  isAlwaysAvailable: {
  type: Boolean,
  default: true,
},
  createdBy:{
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  updatedBy:{
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
  },
    // حالة التأشيرة (نشطة أو متوقفة)
    isActive: {
      type: Boolean,
      default: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true, collection: "Visas" }
);
export default  mongoose.model("Visa" , visaSchema)

import mongoose from "mongoose";

const customFeatureSchema = new mongoose.Schema(
  {
    nameAr: { type: String, required: true, trim: true },
    nameEn: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const transportSchema = new mongoose.Schema(
  {
    vehicleType: {
      type: String,
      enum: ["bus", "van", "car", "plane", "ship", "train", "other"],
      required: true,
    },
    nameAr: { type: String, required: true },
    nameEn: { type: String, required: true },

    descriptionAr: String,
    descriptionEn: String,
    capacity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isInteger,
    },

    specs: {
      // type: Object,
      type: Map,
      of: mongoose.Schema.Types.Mixed,
      default: {},
    },

    features: {
      // like wifi , food , etc
      // type: Object,

      type: Map,
      of: Boolean,
      default: {},
    },
    customFeatures: {
      type: [customFeatureSchema],
      default: [],
    },

    images: [
      {
        type: String,
      },
    ],
    // منتج دائم الوفرة
    isAlwaysAvailable: {
  type: Boolean,
  default: true,
},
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
  { timestamps: true },
);
export default mongoose.model("Transport", transportSchema);

// models/visaType-model.js
import mongoose from "mongoose";

const visaTypeSchema = new mongoose.Schema(
  {
    nameEn: {
      type: String,
      required: [true, "Visa type name (English) is required"],
      trim: true,
    }, 
    nameAr: {
      type: String,
      required: [true, "Visa type name (Arabic) is required"],
      trim: true,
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
  { timestamps: true }
);
export default mongoose.model("VisaType", visaTypeSchema);

import mongoose from "mongoose";

const privateDocumentSchema = new mongoose.Schema({
  ownerType: { type: String, enum: ["DRAFT_BOOKING", "BOOKING"], required: true, index: true },
  ownerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  storageName: { type: String, required: true, trim: true },
  originalName: { type: String, required: true, trim: true },
  documentType: { type: String, required: true, trim: true, uppercase: true },
  mimeType: { type: String, required: true, trim: true },
  size: { type: Number, required: true, min: 0 },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  migration: {
    source: { type: String, trim: true, default: "" },
    legacyReference: { type: String, trim: true, default: "" },
    migratedAt: { type: Date, default: null },
  },
}, { timestamps: true });

privateDocumentSchema.index(
  { ownerType: 1, ownerId: 1, storageName: 1 },
  { unique: true },
);

export default mongoose.model("PrivateDocument", privateDocumentSchema);

import mongoose from "mongoose";
import { LEGAL_DOCUMENT_SECTION_VALUES, LEGAL_DOCUMENT_TYPE_VALUES } from "../constants/legal/legal-document-constants.js";

const legalDocumentSchema = new mongoose.Schema({
  sectionCode: { type: String, enum: LEGAL_DOCUMENT_SECTION_VALUES, required: true, uppercase: true, trim: true },
  documentType: { type: String, enum: LEGAL_DOCUMENT_TYPE_VALUES, required: true, uppercase: true, trim: true },
  titleAr: { type: String, required: true, trim: true, maxlength: 250 },
  titleEn: { type: String, required: true, trim: true, maxlength: 250 },
  contentAr: { type: String, required: true, trim: true, maxlength: 50000 },
  contentEn: { type: String, required: true, trim: true, maxlength: 50000 },
  version: { type: String, required: true, trim: true, maxlength: 100 },
  isActive: { type: Boolean, default: true },
  effectiveFrom: { type: Date, required: true },
  effectiveUntil: { type: Date, default: null },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true, collection: "legaldocuments" });

legalDocumentSchema.index({ sectionCode: 1, documentType: 1, version: 1 }, { unique: true, name: "legal_document_version_unique" });
legalDocumentSchema.index({ sectionCode: 1, documentType: 1, isActive: 1, isDeleted: 1, effectiveFrom: -1, effectiveUntil: 1 }, { name: "legal_document_effective_lookup" });

export default mongoose.model("LegalDocument", legalDocumentSchema);


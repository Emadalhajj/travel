import asyncHandler from "express-async-handler";
import { createLegalDocument, createLegalDocumentVersion, deleteLegalDocument, getEffectiveLegalDocuments, getLegalDocument, listLegalDocuments, prepareLegalDocumentData, publishLegalDocument, updateLegalDocument } from "../services/legal-document-service.js";
export const getPublicLegalDocuments = asyncHandler(async (req, res) => res.json({ success: true, data: await getEffectiveLegalDocuments({ sectionCode: req.query.sectionCode }) }));
export const getAdminLegalDocuments = asyncHandler(async (req, res) => { const result = await listLegalDocuments(req.query); res.json({ success: true, data: result.items, pagination: result.pagination }); });
export const getAdminLegalDocument = asyncHandler(async (req, res) => res.json({ success: true, data: await getLegalDocument({ id: req.params.id }) }));
export const previewAdminLegalDocumentNotice = asyncHandler(async (req, res) => {
  const prepared = await prepareLegalDocumentData({ data: req.body });
  res.json({ success: true, data: {
    titleAr: prepared.titleAr, titleEn: prepared.titleEn,
    contentAr: prepared.contentAr, contentEn: prepared.contentEn,
    cancellationPolicySnapshot: prepared.cancellationPolicySnapshot,
  } });
});
export const createAdminLegalDocument = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await createLegalDocument({ data: req.body, userId: req.user?._id, req }) }));
export const updateAdminLegalDocument = asyncHandler(async (req, res) => res.json({ success: true, data: await updateLegalDocument({ id: req.params.id, data: req.body, userId: req.user?._id, req }) }));
export const createAdminLegalDocumentVersion = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await createLegalDocumentVersion({ id: req.params.id, data: req.body, userId: req.user?._id, req }) }));
export const publishAdminLegalDocument = asyncHandler(async (req, res) => res.json({ success: true, data: await publishLegalDocument({ id: req.params.id, userId: req.user?._id, req }) }));
export const deleteAdminLegalDocument = asyncHandler(async (req, res) => { await deleteLegalDocument({ id: req.params.id, userId: req.user?._id, req }); res.status(204).send(); });

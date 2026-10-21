import asyncHandler from "express-async-handler";
import { createLegalDocument, deleteLegalDocument, getEffectiveLegalDocuments, listLegalDocuments, updateLegalDocument } from "../services/legal-document-service.js";
export const getPublicLegalDocuments = asyncHandler(async (req, res) => res.json({ success: true, data: await getEffectiveLegalDocuments({ sectionCode: req.query.sectionCode }) }));
export const getAdminLegalDocuments = asyncHandler(async (req, res) => { const result = await listLegalDocuments(req.query); res.json({ success: true, data: result.items, pagination: result.pagination }); });
export const createAdminLegalDocument = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await createLegalDocument({ data: req.body, userId: req.user?._id, req }) }));
export const updateAdminLegalDocument = asyncHandler(async (req, res) => res.json({ success: true, data: await updateLegalDocument({ id: req.params.id, data: req.body, userId: req.user?._id, req }) }));
export const deleteAdminLegalDocument = asyncHandler(async (req, res) => { await deleteLegalDocument({ id: req.params.id, userId: req.user?._id, req }); res.status(204).send(); });


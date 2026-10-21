import asyncHandler from "express-async-handler";
import {
  cloneCancellationPolicyVersion,
  createCancellationPolicy,
  getCancellationPolicy,
  listCancellationPolicies,
  setCancellationPolicyActive,
} from "../services/cancellation-policy-admin-service.js";

export const listAdminCancellationPolicies = asyncHandler(async (req, res) => {
  const result = await listCancellationPolicies(req.query);
  res.json({ success: true, data: result.items, pagination: result.pagination });
});
export const getAdminCancellationPolicy = asyncHandler(async (req, res) =>
  res.json({ success: true, data: await getCancellationPolicy(req.params.id) }));
export const createAdminCancellationPolicy = asyncHandler(async (req, res) =>
  res.status(201).json({ success: true, data: await createCancellationPolicy({ data: req.body, userId: req.user?._id, req }) }));
export const cloneAdminCancellationPolicy = asyncHandler(async (req, res) =>
  res.status(201).json({ success: true, data: await cloneCancellationPolicyVersion({ id: req.params.id, data: req.body, userId: req.user?._id, req }) }));
export const setAdminCancellationPolicyStatus = asyncHandler(async (req, res) =>
  res.json({ success: true, data: await setCancellationPolicyActive({ id: req.params.id, isActive: req.body.isActive, userId: req.user?._id, req }) }));

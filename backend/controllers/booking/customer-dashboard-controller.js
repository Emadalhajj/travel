import asyncHandler from "express-async-handler";

import { getCustomerDashboardService } from "../../services/reports/customer-dashboard-service.js";

export const buildCustomerDashboardScope = (req) => ({
  userId: req.user?._id,
});

export const getCustomerDashboard = asyncHandler(async (req, res) => {
  const { userId } = buildCustomerDashboardScope(req);
  const data = await getCustomerDashboardService({ userId, query: req.query });
  res.status(200).json({ success: true, data });
});

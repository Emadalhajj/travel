import api from "../api";

export const apiGetReportsOverview = (params = {}, config = {}) =>
  api.get("/reports/overview", { ...config, params });
export const apiGetBookingsReport = (params = {}) => api.get("/reports/bookings", { params });
export const apiGetPaymentsReport = (params = {}) => api.get("/reports/payments", { params });
export const apiGetProgramsReport = (params = {}) => api.get("/reports/programs", { params });
export const apiGetCoreAnalytics = (params = {}, config = {}) =>
  api.get("/reports/analytics/core", { ...config, params });
export const apiGetExtendedAnalytics = (domain, params = {}, config = {}) =>
  api.get("/reports/analytics/extended", { ...config, params: { ...params, domain } });
export const apiGetSalesAttributionDetails = (params = {}, config = {}) =>
  api.get("/reports/sales-attribution/details", { ...config, params });

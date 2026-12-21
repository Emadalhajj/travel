import asyncHandler from "../../middleware/asyncHandler.js";
import {
  getBookingsReportService,
  getCoreAnalyticsService,
  getExtendedAnalyticsService,
  getPaymentsReportService,
  getPaymentReconciliationReportService,
  getPaymentMonitoringReportService,
  getProgramsReportService,
  getReportsOverviewService,
  getSalesAttributionDetailsService,
} from "../../services/reports/report-service.js";
import { createAuditLog } from "../../services/audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const sendReport = (service) => asyncHandler(async (req, res) => {
  const data = await service(req.query);
  res.status(200).json({ success: true, data });
});

export const getReportsOverview = sendReport(getReportsOverviewService);
export const getBookingsReport = sendReport(getBookingsReportService);
export const getPaymentsReport = asyncHandler(async (req, res) => {
  if (req.query.monitoring === "true") {
    const data = await getPaymentMonitoringReportService({ cursor: req.query.cursor, limit: req.query.limit });
    await createAuditLog({ req, action: AUDIT_ACTIONS.FINANCIAL_RECONCILIATION_VIEWED, entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      metadata: { scope: "payment_monitoring", scanned: data.scanned, cases: data.cases.length } });
    return res.status(200).json({ success: true, data });
  }
  if (!Object.prototype.hasOwnProperty.call(req.query, "reconciliationBookingId")) return res.status(200).json({ success: true, data: await getPaymentsReportService(req.query) });
  const data = await getPaymentReconciliationReportService({ bookingId: req.query.reconciliationBookingId });
  await createAuditLog({ req, action: AUDIT_ACTIONS.FINANCIAL_RECONCILIATION_VIEWED, entity: AUDIT_ENTITIES.BOOKING,
    entityId: data.bookingId, metadata: { status: data.status, findings: data.findings.map((item) => item.code) } });
  return res.status(200).json({ success: true, data });
});
export const getProgramsReport = sendReport(getProgramsReportService);
export const getCoreAnalytics = sendReport(getCoreAnalyticsService);
export const getExtendedAnalytics = sendReport(getExtendedAnalyticsService);
export const getSalesAttributionDetails = sendReport(getSalesAttributionDetailsService);

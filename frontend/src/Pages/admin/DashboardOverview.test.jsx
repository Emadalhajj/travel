import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import DashboardOverview from "./DashboardOverview";
import { apiGetReportsOverview } from "../../services/api/admin/reports";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" } }),
}));
jest.mock("../../services/api/admin/reports", () => ({ apiGetReportsOverview: jest.fn() }));
jest.mock("../../Components/layout/PageHeader", () => () => <h1>Dashboard</h1>);
jest.mock("../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../Components/admin/reports/FinancialDataQualityNotice", () => () => null);
jest.mock("../../Components/admin/reports/CurrencyAmounts", () => () => <span>money</span>);
jest.mock("../../Components/common/buttons/ActionButton", () => ({ label }) => <button>{label}</button>);
jest.mock("../../Components/admin/reports/ReportKpiCard", () => ({ label, value }) => (
  <div><strong>{label}</strong><output aria-label={`${label} value`}>{value}</output></div>
));

test("dashboard consumes booked-service totals without treating them as bookings", async () => {
  apiGetReportsOverview.mockResolvedValue({ data: { data: {
    bookings: { total: 2, confirmed: 1, attentionRequired: 0 },
    travelers: { total: 4 },
    payments: { cashFlowMetrics: { grossCaptured: [] } },
    reports: { bookings: { serviceMetrics: { totalBookedServices: 5 } } },
  } } });
  render(<MemoryRouter><DashboardOverview /></MemoryRouter>);
  expect(await screen.findByText("Booked services")).not.toBeNull();
  expect(screen.getByText("5", { selector: 'output[aria-label="Booked services value"]' })).not.toBeNull();
  expect(screen.getByText("2", { selector: 'output[aria-label="Total bookings value"]' })).not.toBeNull();
});

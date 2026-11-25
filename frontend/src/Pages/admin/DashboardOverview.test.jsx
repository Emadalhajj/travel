import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import DashboardOverview from "./DashboardOverview";
import {
  apiGetCoreAnalytics,
  apiGetExtendedAnalytics,
  apiGetReportsOverview,
} from "../../services/api/admin/reports";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" } }),
}));
jest.mock("../../services/api/admin/reports", () => ({
  apiGetReportsOverview: jest.fn(),
  apiGetCoreAnalytics: jest.fn(),
  apiGetExtendedAnalytics: jest.fn(),
}));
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
  apiGetCoreAnalytics.mockResolvedValue({ data: { data: {} } });
  apiGetExtendedAnalytics.mockResolvedValue({ data: { data: {} } });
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

test("dashboard defers every extended analytics domain until its section is opened", async () => {
  apiGetCoreAnalytics.mockResolvedValue({ data: { data: {} } });
  apiGetExtendedAnalytics.mockResolvedValue({ data: { data: { rankings: [] } } });
  apiGetReportsOverview.mockResolvedValue({ data: { data: {
    bookings: { total: 0, confirmed: 0, attentionRequired: 0 },
    payments: { bookingMetrics: {}, cashFlowMetrics: {} },
    reports: { bookings: { serviceMetrics: { totalBookedServices: 0 } }, payments: { transactions: {} } },
  } } });

  render(<MemoryRouter><DashboardOverview /></MemoryRouter>);
  await screen.findByText("Programs & services");
  expect(apiGetExtendedAnalytics).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "Programs & services" }));
  await waitFor(() => expect(apiGetExtendedAnalytics).toHaveBeenCalledWith(
    "PRODUCTS",
    {},
    expect.objectContaining({ signal: expect.anything() }),
  ));
});

test("dashboard loads sales attribution only when the sales section is opened", async () => {
  apiGetCoreAnalytics.mockResolvedValue({ data: { data: {} } });
  apiGetExtendedAnalytics.mockResolvedValue({ data: { data: {
    data: {
      bookings: { byChannel: [], byAgent: [] },
      cashFlow: { byChannel: [] },
    },
  } } });
  apiGetReportsOverview.mockResolvedValue({ data: { data: {
    bookings: { total: 0, confirmed: 0, attentionRequired: 0 },
    payments: { bookingMetrics: {}, cashFlowMetrics: {} },
    reports: { bookings: { serviceMetrics: { totalBookedServices: 0 } }, payments: { transactions: {} } },
  } } });

  render(<MemoryRouter><DashboardOverview /></MemoryRouter>);
  await screen.findByText("Sales & agents");
  expect(apiGetExtendedAnalytics).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("tab", { name: "Sales & agents" }));
  await waitFor(() => expect(apiGetExtendedAnalytics).toHaveBeenCalledWith(
    "SALES_ATTRIBUTION",
    {},
    expect.objectContaining({ signal: expect.anything() }),
  ));
});

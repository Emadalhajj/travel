import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminReportsPage from "./AdminReportsPage";
import {
  apiGetCoreAnalytics,
  apiGetExtendedAnalytics,
  apiGetReportsOverview,
  apiGetPaymentsReport,
  apiGetSalesAttributionDetails,
} from "../../../services/api/admin/reports";

let mockLanguage = "en";
jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: mockLanguage } }) }));
jest.mock("../../../services/api/admin/reports", () => ({
  apiGetReportsOverview: jest.fn(),
  apiGetPaymentsReport: jest.fn(),
  apiGetCoreAnalytics: jest.fn(),
  apiGetExtendedAnalytics: jest.fn(),
  apiGetSalesAttributionDetails: jest.fn(),
}));
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useSearchParams: () => [new URLSearchParams()],
}));
jest.mock("../../../Components/layout/PageHeader", () => ({ titleEn }) => <h1>{titleEn}</h1>);
jest.mock("../../../Components/layout/PublicSectionCard", () => ({ children, title }) => <section><h2>{title}</h2>{children}</section>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => ({ show }) => show ? <div>loading-state</div> : null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => ({ show, message }) => show ? <div>error-state:{message}</div> : null);
jest.mock("../../../Components/common/buttons/ExportTableButtons", () => () => null);
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ action, onClick }) => <button onClick={onClick}>{action}</button>);
jest.mock("../../../Components/common/tables/UniversalTable", () => () => null);
jest.mock("../../../Components/admin/reports/SimpleBarChart", () => ({ data = [] }) => (
  <div>{data.map(({ label, value }) => <span key={label}>{label}:{value}</span>)}</div>
));
jest.mock("../../../Components/common/CalendarField", () => () => null);
jest.mock("../../../Components/admin/reports/ReportKpiCard", () => ({ label, value }) => (
  <div><strong>{label}</strong><output aria-label={`${label} value`}>{value}</output></div>
));

beforeEach(() => {
  mockLanguage = "en";
  apiGetReportsOverview.mockReset();
  apiGetPaymentsReport.mockReset();
  apiGetCoreAnalytics.mockReset();
  apiGetExtendedAnalytics.mockReset();
  apiGetSalesAttributionDetails.mockReset();
});

const operationalBookings = {
  bookingMetrics: { bySource: [
    { code: "READY_PACKAGE", count: 1 },
    { code: "CUSTOM_PACKAGE", count: 1 },
    { code: "SERVICE", count: 2 },
    { code: "UNKNOWN", count: 1 },
  ] },
  serviceMetrics: {
    totalBookedServices: 9,
    byServiceType: [
      "ACCOMMODATION", "TRIP", "FLIGHT", "TRANSPORT", "VISA",
      "EXTRA_SERVICE", "VEHICLE_RENTAL", "ZIYARAT",
    ].map((code) => ({ code, count: code === "ACCOMMODATION" ? 2 : 1 })),
  },
  fulfillmentMetrics: { byStatus: [
    "pending", "in_progress", "action_required", "ready", "completed", "failed", "cancelled",
  ].map((code) => ({ code, count: 1 })) },
};

const mockOverview = () => ({ data: { data: {
  bookings: { total: 5, attentionRequired: 1 },
  travelers: { total: 3 },
  payments: {
    totalAmount: null,
    paidAmount: null,
    remainingAmount: null,
    paidPendingBooking: 0,
    bookingMetrics: {
      bookingValue: [{ currency: "SAR", amount: 1000 }, { currency: "USD", amount: 500 }],
      paidBalance: [{ currency: "SAR", amount: 700 }, { currency: "USD", amount: 200 }],
      outstandingBalance: [{ currency: "SAR", amount: 300 }, { currency: "USD", amount: 300 }],
    },
    cashFlowMetrics: {
      grossCaptured: [{ currency: "SAR", amount: 900 }],
      confirmedRefunded: [{ currency: "SAR", amount: 200 }],
      netCollected: [{ currency: "SAR", amount: -50 }],
      refundPending: [{ currency: "SAR", amount: 100 }],
    },
    dataQuality: {
      complete: false,
      manualReviewCount: 1,
      invalidEvidenceCount: 0,
      unknownPeriodEvidenceCount: 1,
    },
  },
  bankTransfers: { pendingReview: 0 },
  reports: { bookings: operationalBookings, payments: { byMethod: [], transactions: {} }, programs: [] },
} } });

test("admin can display a booking reconciliation without assuming settlement currency", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  apiGetPaymentsReport.mockResolvedValue({ data: { data: { status: "REVIEW_REQUIRED", serviceCurrencies: ["SAR", "USD"], paymentCurrency: "SAR", captured: 475, refunded: 100, pendingRefund: 0, findings: [{ code: "PROVIDER_SETTLEMENT_EVIDENCE_MISSING" }] } } });
  render(<AdminReportsPage />);
  const input = screen.getByLabelText("Booking ID");
  fireEvent.change(input, { target: { value: "507f1f77bcf86cd799439011" } });
  fireEvent.submit(input.closest("form"));
  expect(await screen.findByText("PROVIDER_SETTLEMENT_EVIDENCE_MISSING")).not.toBeNull();
  expect(screen.getByText(/Unavailable from authenticated evidence/)).not.toBeNull();
  expect(apiGetPaymentsReport).toHaveBeenCalledWith({ reconciliationBookingId: "507f1f77bcf86cd799439011" });
});

test("consumes currency-aware financial metrics and shows historical quality", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());

  render(<AdminReportsPage />);
  expect(await screen.findByText("Gross captured")).not.toBeNull();
  expect(screen.getByText("Confirmed refunded")).not.toBeNull();
  expect(screen.getByText("Net collected")).not.toBeNull();
  expect(screen.getByText("Refund pending")).not.toBeNull();
  expect(screen.getByText("-50")).not.toBeNull();
  expect(screen.getAllByText("USD").length).toBeGreaterThan(0);
  expect(screen.getByText(/historical completeness is incomplete/i)).not.toBeNull();
  expect(screen.queryByText("0 SAR")).toBeNull();
});

test("consumes operational source, service and fulfillment metrics without mixing counts", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  render(<AdminReportsPage />);
  expect(await screen.findByText("Total booked services")).not.toBeNull();
  expect(screen.getByText("Ready package:1")).not.toBeNull();
  expect(screen.getByText("Legacy/unknown source:1")).not.toBeNull();
  expect(screen.getByText("Accommodation:2")).not.toBeNull();
  expect(screen.getByText("Trip:1")).not.toBeNull();
  expect(screen.getByText("Flight:1")).not.toBeNull();
  expect(screen.queryByText(/Hotel:/)).toBeNull();
  expect(screen.getByText("Action required:1")).not.toBeNull();
  expect(screen.getByText("5", { selector: 'output[aria-label="Total bookings value"]' })).not.toBeNull();
  expect(screen.getByText("9", { selector: 'output[aria-label="Total booked services value"]' })).not.toBeNull();
});

test("sends canonical operational filter values and supports RTL labels", async () => {
  mockLanguage = "ar";
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  render(<AdminReportsPage />);
  expect(screen.getByTestId("reports-page").getAttribute("dir")).toBe("rtl");
  await screen.findByText("إجمالي الخدمات المحجوزة");
  fireEvent.change(screen.getByLabelText("bookingSource"), { target: { value: "READY_PACKAGE" } });
  fireEvent.change(screen.getByLabelText("serviceType"), { target: { value: "FLIGHT" } });
  fireEvent.change(screen.getByLabelText("fulfillmentStatus"), { target: { value: "in_progress" } });
  fireEvent.click(screen.getByText("apply"));
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenLastCalledWith(expect.objectContaining({
    bookingSource: "READY_PACKAGE",
    serviceType: "FLIGHT",
    fulfillmentStatus: "in_progress",
  })));
});

test("resets every report filter and reloads the unfiltered contract", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  render(<AdminReportsPage />);
  await screen.findByText("Total booked services");

  fireEvent.change(screen.getByLabelText("bookingSource"), { target: { value: "SERVICE" } });
  fireEvent.change(screen.getByLabelText("serviceType"), { target: { value: "TRIP" } });
  fireEvent.click(screen.getByText("apply"));
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenLastCalledWith(expect.objectContaining({
    bookingSource: "SERVICE",
    serviceType: "TRIP",
  })));

  fireEvent.click(screen.getByText("reset"));
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenLastCalledWith({}));
  expect(screen.getByLabelText("bookingSource").value).toBe("");
  expect(screen.getByLabelText("serviceType").value).toBe("");
});

test("distinguishes an empty report from zero-valued financial evidence", async () => {
  apiGetReportsOverview.mockResolvedValue({ data: { data: {
    bookings: { total: 0, attentionRequired: 0 },
    travelers: { total: 0 },
    payments: {
      bookingMetrics: {},
      cashFlowMetrics: {},
      dataQuality: { complete: true },
    },
    bankTransfers: { pendingReview: 0 },
    reports: {
      bookings: { serviceMetrics: { totalBookedServices: 0 } },
      payments: { byMethod: [], transactions: {} },
      programs: [],
    },
  } } });

  render(<AdminReportsPage />);
  expect(await screen.findByText("No report data")).not.toBeNull();
  expect(screen.queryByText("Gross captured")).toBeNull();
  expect(screen.queryByText("0 SAR")).toBeNull();
});

test("keeps operational and financial summaries visibly separated", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  render(<AdminReportsPage />);
  expect(await screen.findByTestId("operational-summary")).not.toBeNull();
  expect(screen.getByTestId("financial-summary")).not.toBeNull();
  expect(screen.getByTestId("report-breakdowns")).not.toBeNull();
  expect(screen.getByText("Booking")).not.toBeNull();
  expect(screen.getByText("Services")).not.toBeNull();
  expect(screen.getByText("Fulfillment")).not.toBeNull();
});

test("distinguishes loading and API error states", async () => {
  let rejectRequest;
  apiGetReportsOverview.mockReturnValue(new Promise((resolve, reject) => {
    rejectRequest = reject;
  }));
  render(<AdminReportsPage />);
  expect(screen.getByText("loading-state")).not.toBeNull();

  rejectRequest(new Error("report unavailable"));
  expect(await screen.findByText("error-state:report unavailable")).not.toBeNull();
  expect(screen.queryByText("No report data")).toBeNull();
});

test("does not show a data-quality warning when historical evidence is complete", async () => {
  const response = mockOverview();
  response.data.data.payments.dataQuality = { complete: true };
  response.data.data.payments.bookingMetrics.bookingValue = [{ currency: "SAR", amount: 1000 }];
  apiGetReportsOverview.mockResolvedValue(response);
  render(<AdminReportsPage />);
  await screen.findByText("Gross booking value");
  expect(screen.queryByText(/historical completeness is incomplete/i)).toBeNull();
});

test("loads the financial analytics contract only when its tab is opened", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  apiGetCoreAnalytics.mockResolvedValue({ data: { data: {
    bookings: { bookingValue: [{ currency: "SAR", amount: 1000 }], paidBalance: [], outstandingBalance: [], timeSeries: [] },
    debts: { totalRemainingByCurrency: [] },
    payments: { cashFlow: { totals: [] } },
  } } });
  render(<AdminReportsPage />);
  await screen.findByText("Gross captured");
  expect(apiGetCoreAnalytics).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("tab", { name: "Financial & credit" }));
  await waitFor(() => expect(apiGetCoreAnalytics).toHaveBeenCalledWith(
    expect.objectContaining({ granularity: "DAILY" }),
    expect.objectContaining({ signal: expect.anything() }),
  ));
  expect(await screen.findByTestId("financial-analytics")).not.toBeNull();
});

test("loads sales attribution lazily and keeps the selected currency in the API request", async () => {
  apiGetReportsOverview.mockResolvedValue(mockOverview());
  apiGetExtendedAnalytics.mockResolvedValue({ data: { data: {
    data: {
      bookings: { byChannel: [], byAgent: [], unattributed: [] },
      cashFlow: { byChannel: [], byAgent: [], unattributed: [] },
    },
  } } });
  render(<AdminReportsPage />);
  await screen.findByText("Gross captured");
  expect(apiGetExtendedAnalytics).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("currency"), { target: { value: "SAR" } });
  fireEvent.click(screen.getByText("apply"));
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenLastCalledWith(expect.objectContaining({ currency: "SAR" })));
  fireEvent.click(screen.getByRole("tab", { name: "Sales & agents analysis" }));
  await waitFor(() => expect(apiGetExtendedAnalytics).toHaveBeenCalledWith(
    "SALES_ATTRIBUTION",
    expect.objectContaining({ currency: "SAR", granularity: "DAILY" }),
    expect.objectContaining({ signal: expect.anything() }),
  ));
  expect(await screen.findByTestId("sales-attribution-analytics")).not.toBeNull();
});

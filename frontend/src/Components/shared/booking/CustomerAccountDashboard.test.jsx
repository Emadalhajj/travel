import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import CustomerAccountDashboard from "./CustomerAccountDashboard";
import { apiGetCustomerDashboard } from "../../../services/api/public/customerDashboard";
import { apiGetPaymentStatus } from "../../../services/api/public/paymentApi";

let mockAccountId = "test-user";

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: jest.fn() },
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

jest.mock("react-redux", () => ({
  useSelector: (selector) =>
    selector({ auth: { currentUser: { _id: mockAccountId } } }),
}));

jest.mock("../../../services/api/public/customerDashboard", () => ({
  apiGetCustomerDashboard: jest.fn(),
}));

jest.mock("../../../services/api/public/paymentApi", () => ({
  apiGetPaymentStatus: jest.fn(),
}));

const dashboardFixture = {
  filters: { fromDate: "2026-10-01", toDate: "2026-11-18" },
  bookings: {
    count: 1,
    byStatus: [{ _id: "confirmed", count: 1 }],
    byType: [{ _id: "TRIP", count: 1 }],
    amountsByCurrency: [
      { currency: "EUR", total: 80, paid: 20, remaining: 60 },
      { currency: "SAR", total: 500, paid: 150, remaining: 350 },
    ],
    recent: [
      {
        _id: "booking-1",
        bookingNumber: "BK-000008",
        bookingStatus: "confirmed",
        serviceType: "TRIP",
        program: { nameEn: "Makkah trip" },
        pricing: { total: 500, currency: "SAR" },
        createdAt: "2026-11-10T12:00:00.000Z",
      },
    ],
  },
  drafts: {
    count: 0,
    byStatus: [],
    byType: [],
    amountsByCurrency: [],
    recent: [],
  },
  finance: {
    byCurrency: [
      {
        currency: "SAR",
        payments: 150,
        collections: 30,
        refunds: 10,
        topUps: 100,
      },
    ],
    recentOperations: [
      {
        id: "transaction-1",
        transactionId: "transaction-1",
        bookingId: "booking-1",
        type: "payment",
        status: "captured",
        amount: 150,
        currency: "SAR",
        paymentMethodCode: "CARD",
        paymentReference: "PAY-001",
        createdAt: "2026-11-10T12:00:00.000Z",
        updatedAt: "2026-11-10T12:00:00.000Z",
      },
    ],
  },
  credit: { account: null, debtsByCurrency: [] },
  advanceBalances: [],
};

beforeEach(() => {
  mockAccountId = "test-user";
  jest.clearAllMocks();
  apiGetCustomerDashboard.mockResolvedValue({ data: dashboardFixture });
  apiGetPaymentStatus.mockResolvedValue({
    data: {
      transactionId: "transaction-1",
      status: "CAPTURED",
      amount: 150,
      currency: "SAR",
      paymentMethodCode: "CARD",
      paymentReference: "PAY-001",
      updatedAt: "2026-11-10T12:00:00.000Z",
      bookingId: "booking-1",
    },
  });
});

test("reuses the account-scoped dashboard response when switching booking views", async () => {
  mockAccountId = "dashboard-cache-owner";
  const firstView = render(
    <MemoryRouter>
      <CustomerAccountDashboard view="bookings" onNavigate={jest.fn()} />
    </MemoryRouter>,
  );
  await screen.findByText("BK-000008");
  firstView.unmount();

  render(
    <MemoryRouter>
      <CustomerAccountDashboard view="drafts" onNavigate={jest.fn()} />
    </MemoryRouter>,
  );
  expect(await screen.findByText("Account overview")).toBeInTheDocument();
  expect(apiGetCustomerDashboard).toHaveBeenCalledTimes(1);
});

test("shows multi-currency booking values and recent booking cards", async () => {
  render(
    <StrictMode>
      <MemoryRouter>
        <CustomerAccountDashboard onNavigate={jest.fn()} />
      </MemoryRouter>
    </StrictMode>,
  );

  expect(await screen.findByText("BK-000008")).toBeInTheDocument();
  expect(apiGetCustomerDashboard).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText("SAR").length).toBeGreaterThan(0);
  expect(screen.getAllByText("EUR").length).toBeGreaterThan(0);
  expect(
    screen.getByText("Payments, collections and refunds"),
  ).toBeInTheDocument();
});

test("loads payment details only on demand and provides a direct booking action", async () => {
  const onNavigate = jest.fn();
  render(
    <MemoryRouter>
      <CustomerAccountDashboard onNavigate={onNavigate} />
    </MemoryRouter>,
  );

  await screen.findByText("BK-000008");
  expect(apiGetPaymentStatus).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Operation details" }));
  expect(
    await screen.findByText("Financial operation details"),
  ).toBeInTheDocument();
  await waitFor(() => expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1));
  expect(apiGetPaymentStatus).toHaveBeenCalledWith("transaction-1");
  expect(screen.getByText("CARD")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Open booking" }));
  expect(onNavigate).toHaveBeenCalledWith("/booking/booking-1");

  fireEvent.click(screen.getByRole("button", { name: "Open transaction" }));
  expect(onNavigate).toHaveBeenCalledWith(
    "/booking/payment/booking-1/result?transactionId=transaction-1&existingPayment=true",
  );
});

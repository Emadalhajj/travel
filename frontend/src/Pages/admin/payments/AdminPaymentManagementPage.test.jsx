import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const mockApiGetReportsOverview = jest.fn();
const mockApiGetPaymentTransactions = jest.fn();
const mockApiGetAdminAdvanceBalanceAccounts = jest.fn();
const mockDirectoryDispatch = jest.fn();
const mockFetchUsers = jest.fn((payload) => ({ type: "users/fetch", payload }));

jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
jest.mock("react-redux", () => ({
  useDispatch: () => mockDirectoryDispatch,
  useSelector: (selector) => selector({ users: { usersList: [], total: 0, loading: {}, error: null } }),
}));
jest.mock("../../../redux/auth/usersSlice", () => ({ fetchUsers: (...args) => mockFetchUsers(...args) }));
jest.mock("../../../hooks/auth/useAuthorization", () => () => ({ isSuperAdmin: true }));
jest.mock("../../../services/api/admin/reports", () => ({ apiGetReportsOverview: (...args) => mockApiGetReportsOverview(...args) }));
jest.mock("../../../services/api/admin/paymentTransactions", () => ({ apiGetPaymentTransactions: (...args) => mockApiGetPaymentTransactions(...args) }));
jest.mock("../../../services/api/advanceBalance", () => ({ apiGetAdminAdvanceBalanceAccounts: (...args) => mockApiGetAdminAdvanceBalanceAccounts(...args) }));
jest.mock("../../../Components/layout/PageHeader", () => ({ titleEn, actions }) => <header><h1>{titleEn}</h1>{actions}</header>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/common/EntityFilter", () => () => null);
jest.mock("../../../Components/common/Pagination", () => () => null);
jest.mock("../../../Components/common/tables/UniversalTable", () => ({ columns = [] }) => <div>{columns.map((column) => <span key={column.header}>{column.header}</span>)}</div>);
jest.mock("../../../Components/admin/reports/CurrencyAmounts", () => ({ values }) => <span>{(values || []).map(({ currency, amount }) => `${amount} ${currency}`).join(" | ")}</span>);
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ label, onClick }) => <button type="button" onClick={onClick}>{label}</button>);
jest.mock("./AdminPaymentTransactionsPage", () => ({ financialScope }) => <div data-testid="transactions-content">{financialScope || "legacy"}</div>);
jest.mock("./AdminAdvanceBalancesPage", () => () => <div data-testid="advance-balances-content">Advance balances content</div>);
jest.mock("./AdminPaymentConfigurationsPage", () => () => <div data-testid="credit-policies-content">Credit policies content</div>);

import AdminPaymentManagementPage from "./AdminPaymentManagementPage";

const renderCenter = (entry = "/admin/payments") => render(
  <MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/admin/payments" element={<AdminPaymentManagementPage />} /></Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  jest.clearAllMocks();
  mockDirectoryDispatch.mockReset();
  mockApiGetReportsOverview.mockResolvedValue({
    data: { data: { reports: { payments: {
      cashFlowMetrics: { netCollected: [{ currency: "SAR", amount: 1200 }] },
      bankTransfers: { pendingVerification: 2 },
    } } } },
  });
  mockApiGetPaymentTransactions.mockResolvedValue({
    summary: {
      totalCollectedByCurrency: [{ currency: "SAR", amount: 300 }],
      totalRemainingByCurrency: [{ currency: "SAR", amount: 900 }],
      statusCounts: { OVERDUE: 1 },
    },
  });
  mockApiGetAdminAdvanceBalanceAccounts.mockResolvedValue({ pagination: { total: 4 } });
});

test("the overview loads only authoritative, currency-separated financial indicators", async () => {
  renderCenter();
  await waitFor(() => expect(mockApiGetReportsOverview).toHaveBeenCalledTimes(1));
  expect(mockApiGetPaymentTransactions).toHaveBeenCalledWith({ creditDebtReport: true, page: 1, limit: 1 });
  expect(mockApiGetAdminAdvanceBalanceAccounts).toHaveBeenCalledWith({ page: 1, limit: 1 });
  expect(await screen.findByText("Net confirmed collection")).toBeTruthy();
  expect(screen.getByText("1200 SAR")).toBeTruthy();
  expect(screen.getByText("Outstanding CREDIT debt")).toBeTruthy();
});

test("tabs use URL navigation and render only their operational content", async () => {
  renderCenter("/admin/payments?tab=collections&collectionView=general&collectionOnly=1&status=CAPTURED");
  expect(screen.getByTestId("transactions-content").textContent).toBe("collections");
  expect(screen.getByText("Collection and review workspace")).toBeTruthy();
  expect(screen.getByText("Confirmed general collection")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Advance balances" }));
  expect(screen.getByTestId("advance-balances-content")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Credit" }));
  expect(screen.getByText("CREDIT limits and grants")).toBeTruthy();
  expect(screen.queryByTestId("transactions-content")).toBeNull();
  expect(screen.getByText("Saved grants summary")).toBeTruthy();
  await waitFor(() => expect(mockFetchUsers).toHaveBeenCalledWith(expect.objectContaining({ isActive: true, limit: 20 })));
  fireEvent.click(screen.getByRole("link", { name: "Debts" }));
  expect(screen.getByTestId("transactions-content").textContent).toBe("debts");
  fireEvent.click(screen.getByRole("link", { name: "Transactions" }));
  expect(screen.getByTestId("transactions-content").textContent).toBe("transactions");
});

test("credit section policies stay inside the financial center URL", () => {
  renderCenter("/admin/payments?tab=credit&creditView=policies");
  expect(screen.getByText("Section policies")).toBeTruthy();
  expect(screen.getByTestId("credit-policies-content")).toBeTruthy();
});

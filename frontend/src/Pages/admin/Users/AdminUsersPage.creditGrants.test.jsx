import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

let mockIsSuperAdmin = true;
let mockModalProps = [];
let mockCreditUser;
let mockEligibilityResponse;
const mockDispatch = jest.fn();
const mockUpdateGrant = jest.fn((payload) => ({ kind: "updateGrant", payload }));
const mockFetchUsers = jest.fn((payload) => ({ kind: "fetchUsers", payload }));
const mockFetchUserById = jest.fn((payload) => ({ kind: "fetchUser", payload }));
const mockFetchAccount = jest.fn((payload) => ({ kind: "fetchAccount", payload }));
const mockFetchEligibility = jest.fn((payload) => ({ kind: "fetchEligibility", payload }));

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({
    users: {
      usersList: [{
        _id: "customer-1",
        username: "customer",
        firstName: "Test",
        lastName: "Customer",
        email: "customer@example.test",
        role: "user",
        isActive: true,
        commercialProfile: { accountType: "CUSTOMER" },
      }],
      total: 1,
      loading: {},
      error: null,
    },
  }),
}));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
jest.mock("react-toastify", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("../../../hooks/auth/useAuthorization", () => () => ({
  user: { _id: "super-admin" },
  isSuperAdmin: mockIsSuperAdmin,
  canManageUser: () => false,
  canDeactivateUser: () => false,
}));
jest.mock("../../../redux/auth/usersSlice", () => ({
  fetchUsers: (...args) => mockFetchUsers(...args),
  fetchUserById: (...args) => mockFetchUserById(...args),
  fetchUserCreditAccount: (...args) => mockFetchAccount(...args),
  fetchUserCreditEligibility: (...args) => mockFetchEligibility(...args),
  updateUserCreditSectionGrant: (...args) => mockUpdateGrant(...args),
  updateUserCreditAccount: jest.fn(),
  updateUserCommercialProfile: jest.fn(),
  createNewUser: jest.fn(),
  deleteUserById: jest.fn(),
  toggleStatus: jest.fn(),
  updateUser: jest.fn(),
}));
jest.mock("../../../Components/layout/PageHeader", () => () => null);
jest.mock("../../../Components/layout/AdminPageActions", () => ({ children }) => <>{children}</>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/common/cards/EntityDetailsModal", () => () => null);
jest.mock("../../../Components/common/Pagination", () => () => null);
jest.mock("../../../Components/common/users/ChangePasswordModal", () => () => null);
jest.mock("../../../Components/shared/common/StatusBadge", () => ({ value }) => <span>{value}</span>);
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ action, label, onClick }) => (
  <button type="button" onClick={onClick}>{label || action}</button>
));
jest.mock("../../../Components/common/ConfirmModal", () => ({ show, onConfirm, confirmText }) => show ? (
  <button type="button" onClick={onConfirm}>{confirmText || "Confirm"}</button>
) : null);
jest.mock("../../../Components/common/tables/UniversalTable", () => ({ columns, data }) => (
  <div>
    {(data || []).map((row, rowIndex) => (
      <div key={rowIndex}>
        {(columns || []).map((column, columnIndex) => (
          <span key={columnIndex}>{column.render ? column.render(row) : row[column.accessor]}</span>
        ))}
      </div>
    ))}
  </div>
));
jest.mock("../../../Components/forms/UniversalFormModal", () => (props) => {
  const { useEffect, useState } = require("react");
  const [values, setValues] = useState(props.initialData || {});
  useEffect(() => setValues(props.initialData || {}), [props.initialData]);
  if (!props.show) return null;
  mockModalProps.push(props);
  const isGrantModal = String(props.titleEn || "").startsWith("Credit grant:");
  if (!isGrantModal) return <div>{props.titleEn}{props.afterFormContent}</div>;
  return (
    <section aria-label="credit-grant-modal">
      <button type="button" onClick={() => setValues({ ...values, mode: "INHERIT" })}>INHERIT</button>
      <button type="button" onClick={() => setValues({ ...values, mode: "CUSTOM" })}>CUSTOM</button>
      <button type="button" onClick={() => setValues({ ...values, mode: "DENY" })}>DENY</button>
      {values.mode === "CUSTOM" && <>
        <input aria-label="Section limit" value={values.creditLimit || ""} onChange={(event) => setValues({ ...values, creditLimit: event.target.value })} />
        <input aria-label="Repayment term (days)" value={values.termsDays || ""} onChange={(event) => setValues({ ...values, termsDays: event.target.value })} />
      </>}
      <button type="button" onClick={() => props.onSave(values)}>Save grant</button>
    </section>
  );
});

import AdminUsersPage from "./AdminUsersPage";

const unwrap = (value) => ({ unwrap: async () => value });

beforeEach(() => {
  jest.clearAllMocks();
  mockModalProps = [];
  mockIsSuperAdmin = true;
  mockCreditUser = {
    _id: "customer-1",
    commercialProfile: { accountType: "CUSTOMER" },
    creditSectionGrants: [],
  };
  mockEligibilityResponse = { data: { eligible: true } };
  mockFetchUsers.mockImplementation((payload) => ({ kind: "fetchUsers", payload }));
  mockFetchUserById.mockImplementation((payload) => ({ kind: "fetchUser", payload }));
  mockFetchAccount.mockImplementation((payload) => ({ kind: "fetchAccount", payload }));
  mockFetchEligibility.mockImplementation((payload) => ({ kind: "fetchEligibility", payload }));
  mockUpdateGrant.mockImplementation((payload) => ({ kind: "updateGrant", payload }));
  mockDispatch.mockImplementation((action) => {
    if (action?.kind === "fetchUser") return unwrap(mockCreditUser);
    if (action?.kind === "fetchAccount") return unwrap({ currency: "SAR", enabled: true });
    if (action?.kind === "fetchEligibility") return unwrap(mockEligibilityResponse);
    return unwrap({});
  });
});

async function openFirstGrant() {
  fireEvent.click(screen.getByRole("button", { name: "Credit" }));
  await screen.findByText("Credit grants by section");
  fireEvent.click(screen.getAllByRole("button", { name: "edit" }).at(-1));
  await screen.findByRole("region", { name: "credit-grant-modal" });
  expect(screen.queryByText("Credit grants by section")).toBeNull();
}

test("a superAdmin can choose INHERIT, CUSTOM, or DENY; CUSTOM fields save only after confirmation", async () => {
  render(<AdminUsersPage />);
  await openFirstGrant();

  expect(screen.queryByLabelText("Section limit")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "CUSTOM" }));
  expect(screen.getByLabelText("Section limit")).toBeTruthy();
  expect(screen.getByLabelText("Repayment term (days)")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Section limit"), { target: { value: "8000" } });
  fireEvent.change(screen.getByLabelText("Repayment term (days)"), { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save grant" }));
  expect(mockUpdateGrant).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
  await waitFor(() => expect(mockUpdateGrant).toHaveBeenCalledWith(expect.objectContaining({
    id: "customer-1",
    payload: { mode: "CUSTOM", limitMode: "LIMITED", creditLimit: 8000, termsDays: 30, currency: "SAR" },
  })));

  await openFirstGrant();
  fireEvent.click(screen.getByRole("button", { name: "INHERIT" }));
  fireEvent.click(screen.getByRole("button", { name: "Save grant" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
  await waitFor(() => expect(mockUpdateGrant).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { mode: "INHERIT" } })));

  await openFirstGrant();
  fireEvent.click(screen.getByRole("button", { name: "DENY" }));
  fireEvent.click(screen.getByRole("button", { name: "Save grant" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm save" }));
  await waitFor(() => expect(mockUpdateGrant).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { mode: "DENY" } })));
});

test("does not expose commercial or grant controls to a non-superAdmin", () => {
  mockIsSuperAdmin = false;
  render(<AdminUsersPage />);
  expect(screen.queryByRole("button", { name: "Credit" })).toBeNull();
});

test("shows a saved custom grant even when the current policy makes it ineligible", async () => {
  mockCreditUser = {
    _id: "customer-1",
    commercialProfile: { accountType: "CUSTOMER" },
    creditSectionGrants: [{
      sectionCode: "VISA_BOOKING",
      mode: "CUSTOM",
      limitMode: "LIMITED",
      creditLimit: 5000,
      termsDays: 1,
      currency: "SAR",
    }],
  };
  mockEligibilityResponse = {
    data: {
      eligible: false,
      ineligibilityCode: "CREDIT_NOT_ELIGIBLE",
      ineligibilityField: "creditPolicy",
      policyContext: { individualGrantMode: "CUSTOM", classAllowed: false },
    },
  };

  render(<AdminUsersPage />);
  fireEvent.click(screen.getByRole("button", { name: "Credit" }));

  await screen.findByText("Credit grants by section");
  expect(screen.getAllByText("Custom grant").length).toBeGreaterThan(0);
  expect(screen.getAllByText(/5000 SAR/).length).toBeGreaterThan(0);
  expect(screen.getAllByText("The CREDIT policy is not enabled for this section or account type.").length).toBeGreaterThan(0);
});

test("opens the existing credit-management form from the financial-center deep link", async () => {
  window.history.pushState({}, "", "/admin/users?openUserId=customer-1&manageCredit=1");
  render(<AdminUsersPage />);

  expect(await screen.findByText("Credit grants by section")).toBeTruthy();
  expect(mockFetchUserById).toHaveBeenCalledWith("customer-1");
  expect(window.location.search).toBe("");
});

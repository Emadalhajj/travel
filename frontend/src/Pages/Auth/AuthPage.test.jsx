import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import "../../i18n";
import authReducer from "../../redux/auth/authSlice";
import AuthPage from "./AuthPage";
import { login, register } from "../../services/api";

jest.mock("../../services/api", () => ({
  login: jest.fn(),
  register: jest.fn(),
}));

jest.mock("../../services/api/admin/auth", () => ({
  changePasswordUser: jest.fn(),
  exchangeGoogleAuth: jest.fn(),
  getCurrentUser: jest.fn(),
  loginWithGoogle: jest.fn(),
  updateUserProfile: jest.fn(),
}));

jest.mock("react-toastify", () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

const authState = (overrides = {}) => ({
  currentUser: null,
  token: null,
  loading: false,
  error: null,
  TypeAction: null,
  bootstrapStatus: "resolved",
  ...overrides,
});

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
});

const renderAuthPage = (state = authState()) => {
  const store = configureStore({
    reducer: { auth: authReducer },
    preloadedState: { auth: state },
  });

  return render(
    <Provider store={store}>
      <MemoryRouter
        initialEntries={[
          { pathname: "/authpage", state: { from: "/profile" } },
        ]}
      >
        <Routes>
          <Route path="/authpage" element={<AuthPage />} />
          <Route path="/profile" element={<div>profile destination</div>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
};

test("an authenticated user cannot remain on the auth page", async () => {
  renderAuthPage(authState({ currentUser: { _id: "user-1", role: "user" } }));

  expect(await screen.findByText("profile destination")).toBeTruthy();
});

test("successful registration creates a session and leaves the auth page", async () => {
  register.mockResolvedValue({
    data: {
      user: { _id: "registered-user", role: "user" },
      token: "registered-token",
    },
  });
  renderAuthPage();

  fireEvent.change(screen.getByLabelText("Username"), {
    target: { value: "traveler" },
  });
  fireEvent.change(screen.getAllByLabelText("Email")[0], {
    target: { value: "traveler@example.com" },
  });
  fireEvent.change(screen.getAllByLabelText("Password")[0], {
    target: { value: "secret1" },
  });
  fireEvent.change(screen.getByLabelText("Confirm Password"), {
    target: { value: "secret1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Register" }));

  expect(await screen.findByText("profile destination")).toBeTruthy();
  await waitFor(() => {
    expect(localStorage.getItem("token")).toBeNull();
  });
});

test("login failure clears a previous registration error instead of showing it twice", async () => {
  register.mockRejectedValue(new Error("Registration failed"));
  login.mockRejectedValue(new Error("Login failed"));
  renderAuthPage();

  fireEvent.change(screen.getByLabelText("Username"), {
    target: { value: "traveler" },
  });
  fireEvent.change(screen.getAllByLabelText("Email")[0], {
    target: { value: "traveler@example.com" },
  });
  fireEvent.change(screen.getAllByLabelText("Password")[0], {
    target: { value: "secret1" },
  });
  fireEvent.change(screen.getByLabelText("Confirm Password"), {
    target: { value: "secret1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Register" }));
  expect(await screen.findByText("Registration failed")).toBeTruthy();

  fireEvent.change(screen.getAllByLabelText("Email")[1], {
    target: { value: "traveler@example.com" },
  });
  fireEvent.change(screen.getAllByLabelText("Password")[1], {
    target: { value: "secret1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Login" }));

  await waitFor(() => {
    expect(screen.getAllByText("Login failed")).toHaveLength(1);
  });
  expect(screen.queryByText("Registration failed")).toBeNull();
});

test("password visibility controls reveal only their own auth field", () => {
  renderAuthPage();

  const passwordFields = screen.getAllByLabelText("Password", {
    selector: "input",
  });
  const registrationPassword = passwordFields[0];
  const confirmPassword = screen.getByLabelText("Confirm Password", {
    selector: "input",
  });
  const loginPassword = passwordFields[1];
  const showButtons = screen.getAllByRole("button", { name: "Show password" });

  fireEvent.click(showButtons[0]);

  expect(registrationPassword.getAttribute("type")).toBe("text");
  expect(confirmPassword.getAttribute("type")).toBe("password");
  expect(loginPassword.getAttribute("type")).toBe("password");
  expect(screen.getByRole("button", { name: "Hide password" })).toBeTruthy();
});

import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import PasswordRecoveryPage from "./PasswordRecoveryPage";
import { requestPasswordReset, resetPassword } from "../../services/api";

const mockLanguage = { current: "en" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("../../services/api", () => ({
  requestPasswordReset: jest.fn(),
  resetPassword: jest.fn(),
}));

const renderRecoveryPage = (path = "/forgotPassword", language = "en") => {
  mockLanguage.current = language;
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/forgotPassword" element={<PasswordRecoveryPage />} />
        <Route path="/forgot-password" element={<PasswordRecoveryPage />} />
        <Route
          path="/reset-password/:token"
          element={<PasswordRecoveryPage />}
        />
        <Route path="/authpage" element={<h1>Login</h1>} />
      </Routes>
    </MemoryRouter>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLanguage.current = "en";
});

test("renders forgot-password mode with the existing email field", () => {
  renderRecoveryPage();

  expect(
    screen.getByRole("heading", { name: "Password Recovery" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toHaveAttribute("type", "email");
  expect(screen.getByLabelText("Email")).toHaveAttribute(
    "autocomplete",
    "email",
  );
  expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
});

test("renders reset-password mode and its password fields for the route token", () => {
  renderRecoveryPage("/reset-password/reset-token");

  expect(
    screen.getByRole("heading", { name: "Reset Password" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("New password")).toHaveAttribute(
    "type",
    "password",
  );
  expect(screen.getByLabelText("Confirm password")).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
});

test("renders Arabic titles and labels in both modes", () => {
  const { unmount } = renderRecoveryPage("/forgotPassword", "ar");
  expect(
    screen.getByRole("heading", { name: "استعادة كلمة المرور" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("البريد الإلكتروني")).toBeInTheDocument();
  unmount();

  renderRecoveryPage("/reset-password/token", "ar");
  expect(
    screen.getByRole("heading", { name: "إعادة تعيين كلمة المرور" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("كلمة المرور الجديدة")).toBeInTheDocument();
});

test("keeps Arabic content when the active locale has an Arabic region suffix", () => {
  renderRecoveryPage("/forgotPassword", "ar-SA");

  expect(
    screen.getByRole("heading", { name: "استعادة كلمة المرور" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("البريد الإلكتروني")).toBeInTheDocument();
});

test("renders English labels and recovery navigation", () => {
  renderRecoveryPage();

  expect(
    screen.getByRole("heading", { name: "Password Recovery" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to login" })).toHaveAttribute(
    "href",
    "/authpage",
  );
});

test("submits the same forgot-password API contract, disables while loading, and shows success", async () => {
  let resolveRequest;
  requestPasswordReset.mockReturnValue(
    new Promise((resolve) => {
      resolveRequest = resolve;
    }),
  );
  renderRecoveryPage("/forgot-password");

  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "traveler@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send recovery link" }));

  expect(requestPasswordReset).toHaveBeenCalledWith("traveler@example.com");
  expect(resetPassword).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Send recovery link" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Send recovery link" }),
  ).toHaveAttribute("aria-busy", "true");

  resolveRequest({ data: { message: "Recovery email sent" } });
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Recovery email sent",
  );
  expect(
    screen.queryByRole("button", { name: "Send recovery link" }),
  ).not.toBeInTheDocument();
});

test("submits the same reset-password API contract and shows success", async () => {
  resetPassword.mockResolvedValue({ data: { message: "Password updated" } });
  renderRecoveryPage("/reset-password/reset-token");

  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: "secret123" },
  });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: "secret123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save password" }));

  expect(resetPassword).toHaveBeenCalledWith(
    "reset-token",
    "secret123",
    "secret123",
  );
  expect(requestPasswordReset).not.toHaveBeenCalled();
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Password updated",
  );
});

test("rejects mismatched passwords without calling the reset API", () => {
  renderRecoveryPage("/reset-password/reset-token");
  fireEvent.change(screen.getByLabelText("New password"), {
    target: { value: "secret123" },
  });
  fireEvent.change(screen.getByLabelText("Confirm password"), {
    target: { value: "different123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save password" }));

  expect(screen.getByRole("alert")).toHaveTextContent("Passwords do not match");
  expect(resetPassword).not.toHaveBeenCalled();
});

test("shows API-derived errors and keeps the form available", async () => {
  requestPasswordReset.mockRejectedValue({
    response: { data: { message: "Account could not be processed" } },
  });
  renderRecoveryPage();

  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "traveler@example.com" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send recovery link" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Account could not be processed",
  );
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
});

test("preserves native required and minimum-length validation", () => {
  renderRecoveryPage("/reset-password/token");

  expect(screen.getByLabelText("New password")).toBeRequired();
  expect(screen.getByLabelText("New password")).toHaveAttribute(
    "minlength",
    "6",
  );
  expect(screen.getByLabelText("Confirm password")).toBeRequired();
});

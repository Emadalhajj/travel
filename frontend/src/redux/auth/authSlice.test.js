import authReducer, {
  changePassword,
  fetchCurrentUser,
  loginUser,
  registerUser,
} from "./authSlice";
import { setAuthMemory } from "../../services/api/authMemory";

jest.mock("../../services/api", () => ({
  login: jest.fn(),
  register: jest.fn(),
}));

jest.mock("../../services/api/api", () => ({
  logoutAuthSession: jest.fn(),
  refreshAccessToken: jest.fn(),
}));

jest.mock("../../services/api/authMemory", () => {
  let token = null;
  return {
    clearAuthMemory: jest.fn(() => { token = null; }),
    getAccessToken: jest.fn(() => token),
    setAuthMemory: jest.fn(({ token: nextToken }) => { token = nextToken; }),
  };
});

jest.mock("../../services/api/admin/auth", () => ({
  changePasswordUser: jest.fn(),
  exchangeGoogleAuth: jest.fn(),
  getCurrentUser: jest.fn(),
  updateUserProfile: jest.fn(),
}));

jest.mock("react-toastify", () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

describe("auth login state", () => {
  const existingSession = {
    currentUser: { _id: "existing-user" },
    token: "existing-token",
    loading: false,
    error: null,
    TypeAction: "login",
  };

  test("clears a stale successful action when a new login starts", () => {
    const state = authReducer(existingSession, loginUser.pending("request-id"));

    expect(state.loading).toBe(true);
    expect(state.TypeAction).toBeNull();
  });

  test("does not mark a rejected login as a successful login", () => {
    const state = authReducer(
      existingSession,
      loginUser.rejected(null, "request-id", {}, "Invalid credentials"),
    );

    expect(state.loading).toBe(false);
    expect(state.error).toBe("Invalid credentials");
    expect(state.TypeAction).toBeNull();
  });

  test("registration keeps the access token in memory only", () => {
    const payload = {
      user: { _id: "registered-user", role: "user" },
      token: "registered-token",
    };
    const state = authReducer(undefined, registerUser.fulfilled(payload));

    expect(state.currentUser).toEqual(payload.user);
    expect(state.token).toBe(payload.token);
    expect(setAuthMemory).toHaveBeenCalledWith({ token: payload.token, csrfToken: undefined });
    expect(localStorage.getItem("currentUser")).toBeNull();
    expect(localStorage.getItem("token")).toBeNull();
  });

  test("current identity refresh replaces a stale cached role", () => {
    const state = authReducer(
      { ...existingSession, currentUser: { _id: "existing-user", role: "admin" } },
      fetchCurrentUser.fulfilled({
        user: { _id: "existing-user", role: "user" },
        token: "refreshed-token",
        csrfToken: "csrf",
      }),
    );

    expect(state.currentUser.role).toBe("user");
    expect(state.bootstrapStatus).toBe("resolved");
  });

  test("failed startup identity verification clears the cached session", () => {
    localStorage.setItem("currentUser", JSON.stringify(existingSession.currentUser));
    localStorage.setItem("token", existingSession.token);
    const state = authReducer(
      { ...existingSession, bootstrapStatus: "loading" },
      fetchCurrentUser.rejected(null, "request-id", undefined, { message: "Unauthorized" }),
    );

    expect(state.currentUser).toBeNull();
    expect(state.token).toBeNull();
    expect(localStorage.getItem("currentUser")).toBeNull();
    expect(localStorage.getItem("token")).toBeNull();
  });

  test("self password change ends the local session immediately", () => {
    localStorage.setItem("currentUser", JSON.stringify(existingSession.currentUser));
    localStorage.setItem("token", existingSession.token);
    const state = authReducer(
      existingSession,
      changePassword.fulfilled({ message: "Password changed" }),
    );

    expect(state.currentUser).toBeNull();
    expect(state.token).toBeNull();
    expect(state.TypeAction).toBe("logout");
    expect(localStorage.getItem("token")).toBeNull();
  });
});

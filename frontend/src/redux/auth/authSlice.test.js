import authReducer, {
  changePassword,
  fetchCurrentUser,
  loginUser,
  logoutCurrentSession,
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
    clearAuthMemory: jest.fn(() => {
      token = null;
    }),
    getAccessToken: jest.fn(() => token),
    getAuthSessionEpoch: jest.fn(() => 0),
    getCsrfToken: jest.fn(() => null),
    setAuthMemory: jest.fn(({ token: nextToken }) => {
      token = nextToken;
    }),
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

  test("sign-in leaves legacy guest selections untouched", () => {
    const legacyCart = JSON.stringify({ items: [{ type: "VISA", productId: "visa-1" }] });
    sessionStorage.setItem("travel.guest-cart", legacyCart);
    authReducer(undefined, loginUser.fulfilled({ user: { _id: "new-user" }, token: "token" }));
    expect(sessionStorage.getItem("travel.guest-cart")).toBe(legacyCart);
    expect(sessionStorage.getItem("travel.guest-cart.new-user")).toBeNull();
    sessionStorage.removeItem("travel.guest-cart");
  });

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
    expect(setAuthMemory).toHaveBeenCalledWith({
      token: payload.token,
      csrfToken: undefined,
      newSession: true,
    });
    expect(localStorage.getItem("currentUser")).toBeNull();
    expect(localStorage.getItem("token")).toBeNull();
  });

  test("bootstrap restores a cookie session when the local CSRF hint is missing", async () => {
    const { refreshAccessToken } = require("../../services/api/api");
    const { getCurrentUser } = require("../../services/api/admin/auth");
    const user = { _id: "cookie-user", role: "user" };
    refreshAccessToken.mockResolvedValue({
      token: "restored-token",
      csrfToken: "renewed-csrf",
    });
    getCurrentUser.mockResolvedValue({ data: { data: user } });

    const action = await fetchCurrentUser()(
      jest.fn(),
      () => ({ auth: { bootstrapStatus: "idle" } }),
      undefined,
    );
    expect(action.payload).toEqual({
      user,
      token: "restored-token",
      csrfToken: "renewed-csrf",
    });
    expect(refreshAccessToken).toHaveBeenCalledWith({ forceCsrf: true });
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  test("logout synchronously clears local auth before the server request settles", async () => {
    const { logoutAuthSession } = require("../../services/api/api");
    let resolveLogout;
    logoutAuthSession.mockReturnValue(
      new Promise((resolve) => {
        resolveLogout = resolve;
      }),
    );
    const dispatch = jest.fn();
    const logoutPromise = logoutCurrentSession()(
      dispatch,
      () => ({}),
      undefined,
    );

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: "auth/logoutUser" }),
    );
    resolveLogout();
    await logoutPromise;
  });

  test("current identity refresh replaces a stale cached role", () => {
    const state = authReducer(
      {
        ...existingSession,
        currentUser: { _id: "existing-user", role: "admin" },
      },
      fetchCurrentUser.fulfilled({
        user: { _id: "existing-user", role: "user" },
        token: "refreshed-token",
        csrfToken: "csrf",
      }),
    );

    expect(state.currentUser.role).toBe("user");
    expect(state.bootstrapStatus).toBe("resolved");
    expect(setAuthMemory).toHaveBeenLastCalledWith({
      token: "refreshed-token",
      csrfToken: "csrf",
      newSession: false,
    });
  });

  test("confirmed invalid startup session clears the cached session", () => {
    sessionStorage.setItem("travel.authenticated", "1");
    localStorage.setItem(
      "currentUser",
      JSON.stringify(existingSession.currentUser),
    );
    localStorage.setItem("token", existingSession.token);
    const state = authReducer(
      { ...existingSession, bootstrapStatus: "loading" },
      fetchCurrentUser.rejected(null, "request-id", undefined, {
        message: "Unauthorized",
        status: 401,
        authInvalid: true,
      }),
    );

    expect(state.currentUser).toBeNull();
    expect(state.token).toBeNull();
    expect(state.sessionExpired).toBe(true);
    expect(sessionStorage.getItem("travel.authenticated")).toBeNull();
    expect(localStorage.getItem("currentUser")).toBeNull();
    expect(localStorage.getItem("token")).toBeNull();
  });

  test("an unauthenticated visitor is not treated as an expired session", () => {
    sessionStorage.removeItem("travel.authenticated");
    const state = authReducer(undefined, fetchCurrentUser.rejected(null, "guest", undefined, { status: 401, authInvalid: true }));
    expect(state.sessionExpired).toBe(false);
  });

  test("ignores an identity response that completed after logout", () => {
    const state = authReducer(
      { ...existingSession, bootstrapStatus: "loading" },
      fetchCurrentUser.fulfilled({ stale: true }),
    );
    expect(state.currentUser).toEqual(existingSession.currentUser);
    expect(state.token).toBe(existingSession.token);
  });

  test.each([403, 429, 500, undefined])(
    "temporary startup failure %s keeps the existing session intact",
    (status) => {
      localStorage.setItem(
        "currentUser",
        JSON.stringify(existingSession.currentUser),
      );
      localStorage.setItem("token", existingSession.token);
      const state = authReducer(
        { ...existingSession, bootstrapStatus: "loading" },
        fetchCurrentUser.rejected(null, "request-id", undefined, {
          message:
            status === undefined
              ? "Network unavailable"
              : "Session service unavailable",
          status,
          networkError: status === undefined,
        }),
      );

      expect(state.currentUser).toEqual(existingSession.currentUser);
      expect(state.token).toBe(existingSession.token);
      expect(state.bootstrapStatus).toBe("retryable");
      expect(localStorage.getItem("token")).toBe(existingSession.token);
    },
  );

  test("self password change ends the local session immediately", () => {
    localStorage.setItem(
      "currentUser",
      JSON.stringify(existingSession.currentUser),
    );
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

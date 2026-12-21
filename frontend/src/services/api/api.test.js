const mockRequestUse = jest.fn();
const mockResponseUse = jest.fn();
const mockApiRequest = jest.fn();
const mockApiGet = jest.fn();
const mockSessionGet = jest.fn();
const mockSessionPost = jest.fn();
const apiClient = {
  interceptors: {
    request: { use: mockRequestUse },
    response: { use: mockResponseUse },
  },
  request: mockApiRequest,
  get: mockApiGet,
};
const sessionClient = { get: mockSessionGet, post: mockSessionPost };
const mockCreate = jest.fn();

jest.mock("axios", () => ({ create: mockCreate }));
jest.mock("../../i18n", () => ({ language: "en" }));

describe("shared API client", () => {
  const originalApiUrl = process.env.REACT_APP_API_URL;

  beforeEach(() => {
    jest.resetModules();
    jest.resetAllMocks();
    delete navigator.locks;
    mockCreate
      .mockImplementationOnce(() => apiClient)
      .mockImplementationOnce(() => sessionClient);
    localStorage.clear();
  });

  afterAll(() => {
    process.env.REACT_APP_API_URL = originalApiUrl;
  });

  test("reads its base URL from the environment with credentials", () => {
    process.env.REACT_APP_API_URL = "https://api.example.test/v1";
    require("./api");
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "https://api.example.test/v1",
        withCredentials: true,
      }),
    );
  });

  test("403 does not attempt session refresh", async () => {
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    await expect(
      rejectResponse({
        response: { status: 403 },
        config: { url: "/admin" },
      }),
    ).rejects.toBeDefined();
    expect(mockSessionPost).not.toHaveBeenCalled();
  });

  test("guest 401 does not attempt refresh", async () => {
    const { getAuthSessionEpoch } = require("./authMemory");
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    await expect(
      rejectResponse({
        response: { status: 401 },
        config: { url: "/private", headers: {} },
      }),
    ).rejects.toBeDefined();
    expect(mockSessionPost).not.toHaveBeenCalled();
    expect(getAuthSessionEpoch()).toBe(0);
  });

  test("public GET marked skipAuth never refreshes or sends bearer credentials", async () => {
    const { setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "admin-token", newSession: true });
    require("./api");
    const applyRequest = mockRequestUse.mock.calls[0][0];
    const config = await applyRequest({
      url: "/availability/public/products",
      headers: {},
      skipAuth: true,
    });
    expect(config._skipAuth).toBe(true);
    expect(config.headers.Authorization).toBeUndefined();

    const rejectResponse = mockResponseUse.mock.calls[0][1];
    await expect(
      rejectResponse({ response: { status: 401 }, config }),
    ).rejects.toBeDefined();
    expect(mockSessionPost).not.toHaveBeenCalled();
  });

  test("public catalog API opts out of auth while admin catalog API remains authenticated", async () => {
    const {
      apiGetAvailablePackageProducts,
      apiGetPublicAvailableProducts,
    } = require("./admin/availability");
    mockApiGet.mockResolvedValue({ data: { data: {} } });
    await apiGetPublicAvailableProducts({ category: "extraServices" });
    await apiGetAvailablePackageProducts({ category: "roomTypes" });

    expect(mockApiGet).toHaveBeenNthCalledWith(
      1,
      "/availability/public/products",
      {
        params: { category: "extraServices" },
        signal: undefined,
        skipAuth: true,
      },
    );
    expect(mockApiGet).toHaveBeenNthCalledWith(2, "/availability/products", {
      params: { category: "roomTypes" },
      signal: undefined,
    });
  });

  test("authenticated requests use memory and ignore persisted JWT values", async () => {
    const { setAuthMemory } = require("./authMemory");
    require("./api");
    const applyRequest = mockRequestUse.mock.calls[0][0];
    localStorage.setItem("token", "stale-local-token");
    setAuthMemory({ token: "memory-token" });
    const config = await applyRequest({ headers: {} });
    expect(config.headers.Authorization).toBe("Bearer memory-token");
  });

  test("concurrent eligible 401 responses share one refresh and retry once", async () => {
    mockSessionGet.mockResolvedValue({ data: { csrfToken: "csrf" } });
    let resolveRefresh;
    mockSessionPost.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    mockApiRequest.mockImplementation(async (config) => config);
    require("./api");
    const { getAuthSessionEpoch, setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "admin-token", newSession: true });
    const sessionEpoch = getAuthSessionEpoch();
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    const first = rejectResponse({
      response: { status: 401 },
      config: {
        url: "/admin/a",
        headers: {},
        _authToken: "admin-token",
        _authSessionEpoch: sessionEpoch,
      },
    });
    const second = rejectResponse({
      response: { status: 401 },
      config: {
        url: "/admin/b",
        headers: {},
        _authToken: "admin-token",
        _authSessionEpoch: sessionEpoch,
      },
    });
    await Promise.resolve();
    resolveRefresh({ data: { token: "rotated-token", csrfToken: "csrf" } });
    const retried = await Promise.all([first, second]);
    expect(mockSessionPost).toHaveBeenCalledTimes(1);
    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(retried.every(({ _authRetry }) => _authRetry === true)).toBe(true);
    expect(
      retried.every(
        ({ headers }) => headers.Authorization === "Bearer rotated-token",
      ),
    ).toBe(true);
  });

  test("refresh holds the browser lock once instead of recursively deadlocking on CSRF", async () => {
    const requestLock = jest.fn((_name, callback) => callback());
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: requestLock },
    });
    mockSessionGet.mockResolvedValue({ data: { csrfToken: "csrf" } });
    mockSessionPost.mockResolvedValue({ data: { token: "rotated-token" } });
    mockApiRequest.mockImplementation(async (config) => config);
    require("./api");
    const { getAuthSessionEpoch, setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "admin-token", newSession: true });
    const rejectResponse = mockResponseUse.mock.calls[0][1];

    await rejectResponse({
      response: { status: 401 },
      config: {
        url: "/admin",
        headers: {},
        _authToken: "admin-token",
        _authSessionEpoch: getAuthSessionEpoch(),
      },
    });

    expect(requestLock).toHaveBeenCalledTimes(1);
  });

  test("storage lock does not retry a failed refresh with the same token", async () => {
    mockSessionGet.mockResolvedValue({ data: { csrfToken: "csrf" } });
    const failure = { response: { status: 401 } };
    mockSessionPost.mockRejectedValue(failure);
    const { refreshAccessToken } = require("./api");
    await expect(refreshAccessToken()).rejects.toBe(failure);
    expect(mockSessionPost).toHaveBeenCalledTimes(1);
  });

  test("a temporary refresh network failure preserves the local session", async () => {
    const { getAccessToken, setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "still-valid-locally", newSession: true });
    const { getAuthSessionEpoch } = require("./authMemory");
    mockSessionGet.mockResolvedValue({ data: { csrfToken: "csrf" } });
    mockSessionPost.mockRejectedValue(new Error("network unavailable"));
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    const originalError = {
      response: { status: 401 },
      config: {
        url: "/admin",
        headers: {},
        _authToken: "still-valid-locally",
        _authSessionEpoch: getAuthSessionEpoch(),
      },
    };

    await expect(rejectResponse(originalError)).rejects.toThrow(
      "network unavailable",
    );
    expect(getAccessToken()).toBe("still-valid-locally");
  });

  test("a CSRF rejection refreshes the CSRF token once before retrying refresh", async () => {
    mockSessionGet
      .mockResolvedValueOnce({ data: { csrfToken: "expired-csrf" } })
      .mockResolvedValueOnce({ data: { csrfToken: "renewed-csrf" } });
    mockSessionPost
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockResolvedValueOnce({ data: { token: "rotated-token" } });
    mockApiRequest.mockImplementation(async (config) => config);
    require("./api");
    const { getAuthSessionEpoch, setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "admin-token", newSession: true });
    const rejectResponse = mockResponseUse.mock.calls[0][1];

    const retried = await rejectResponse({
      response: { status: 401 },
      config: {
        url: "/admin",
        headers: {},
        _authToken: "admin-token",
        _authSessionEpoch: getAuthSessionEpoch(),
      },
    });

    expect(mockSessionGet).toHaveBeenCalledTimes(2);
    expect(mockSessionPost).toHaveBeenCalledTimes(2);
    expect(retried.headers.Authorization).toBe("Bearer rotated-token");
  });

  test("session restore retries refresh once after stale CSRF and then retries the original request", async () => {
    const {
      getAuthSessionEpoch,
      setAuthMemory,
      setCsrfToken,
    } = require("./authMemory");
    setAuthMemory({ token: "expired-access", newSession: true });
    setCsrfToken("stale-csrf");
    mockSessionGet.mockResolvedValueOnce({
      data: { csrfToken: "renewed-csrf" },
    });
    mockSessionPost
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockResolvedValueOnce({ data: { token: "renewed-access" } });
    mockApiRequest.mockResolvedValue({ data: { ok: true } });
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];

    const result = await rejectResponse({
      response: { status: 401 },
      config: {
        url: "/users/me",
        headers: {},
        _authToken: "expired-access",
        _authSessionEpoch: getAuthSessionEpoch(),
      },
    });

    expect(mockSessionPost).toHaveBeenCalledTimes(2);
    expect(mockSessionGet).toHaveBeenCalledTimes(1);
    expect(mockApiRequest).toHaveBeenCalledTimes(1);
    expect(mockApiRequest.mock.calls[0][0].headers.Authorization).toBe(
      "Bearer renewed-access",
    );
    expect(result.data.ok).toBe(true);
  });

  test("an invalid refresh token clears the local session", async () => {
    const { getAccessToken, setAuthMemory } = require("./authMemory");
    setAuthMemory({ token: "expired-token", newSession: true });
    const { getAuthSessionEpoch, clearAuthMemory } = require("./authMemory");
    mockSessionGet.mockResolvedValue({ data: { csrfToken: "csrf" } });
    mockSessionPost.mockRejectedValue({ response: { status: 401 } });
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];

    const suppressJsdomNavigation = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await expect(
      rejectResponse({
        response: { status: 401 },
        config: {
          url: "/admin",
          headers: {},
          _authToken: "expired-token",
          _authSessionEpoch: getAuthSessionEpoch(),
        },
      }),
    ).rejects.toBeDefined();
    suppressJsdomNavigation.mockRestore();
    expect(getAccessToken()).toBeNull();
  });

  test("in-flight 401 from the previous session cannot refresh after logout", async () => {
    const {
      clearAuthMemory,
      getAuthSessionEpoch,
      setAuthMemory,
    } = require("./authMemory");
    setAuthMemory({ token: "admin-token", newSession: true });
    const requestEpoch = getAuthSessionEpoch();
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    clearAuthMemory();

    await expect(
      rejectResponse({
        response: { status: 401 },
        config: {
          url: "/admin",
          headers: {},
          _authToken: "admin-token",
          _authSessionEpoch: requestEpoch,
        },
      }),
    ).rejects.toBeDefined();
    expect(mockSessionPost).not.toHaveBeenCalled();
  });

  test("CSRF acquisition is locked across tabs and shares the token", async () => {
    const requestLock = jest.fn((_name, callback) => callback());
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: requestLock },
    });
    mockSessionGet.mockResolvedValue({
      data: { csrfToken: "shared-csrf-token" },
    });
    const { ensureAuthCsrfToken } = require("./api");
    const { getCsrfToken } = require("./authMemory");

    await expect(ensureAuthCsrfToken()).resolves.toBe("shared-csrf-token");
    await expect(ensureAuthCsrfToken()).resolves.toBe("shared-csrf-token");

    expect(mockSessionGet).toHaveBeenCalledTimes(1);
    expect(requestLock).toHaveBeenCalledTimes(2);
    expect(getCsrfToken()).toBe("shared-csrf-token");
  });

  test("forced session refresh replaces a cached CSRF hint before rotation", async () => {
    const { setCsrfToken } = require("./authMemory");
    setCsrfToken("legacy-csrf-token");
    mockSessionGet.mockResolvedValue({
      data: { csrfToken: "current-csrf-token" },
    });
    mockSessionPost.mockResolvedValue({ data: { token: "rotated-token" } });

    const { refreshAccessToken } = require("./api");
    await expect(refreshAccessToken({ forceCsrf: true })).resolves.toEqual({
      token: "rotated-token",
    });

    expect(mockSessionGet).toHaveBeenCalledWith("/auth/csrf");
    expect(mockSessionPost).toHaveBeenCalledWith(
      "/auth/refresh",
      {},
      { headers: { "X-CSRF-Token": "current-csrf-token" } },
    );
  });

  test("expired shared CSRF token is discarded", () => {
    const { getCsrfToken, setCsrfToken } = require("./authMemory");
    setCsrfToken("stale-csrf-token");
    localStorage.setItem(
      "authCsrfToken",
      JSON.stringify({
        token: "expired-csrf-token",
        expiresAt: Date.now() - 1,
      }),
    );

    expect(getCsrfToken()).toBeNull();
  });

  test("CSRF session hint persists for the rolling refresh-session window", () => {
    const { setCsrfToken } = require("./authMemory");
    const before = Date.now();
    setCsrfToken("session-csrf-token");
    const stored = JSON.parse(localStorage.getItem("authCsrfToken"));

    expect(stored.expiresAt - before).toBeGreaterThanOrEqual(
      30 * 24 * 60 * 60 * 1000,
    );
    expect(stored.expiresAt - before).toBeLessThan(
      30 * 24 * 60 * 60 * 1000 + 1000,
    );
  });
});

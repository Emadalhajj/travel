const mockRequestUse = jest.fn();
const mockResponseUse = jest.fn();
const mockApiRequest = jest.fn();
const mockSessionGet = jest.fn();
const mockSessionPost = jest.fn();
const apiClient = {
  interceptors: {
    request: { use: mockRequestUse },
    response: { use: mockResponseUse },
  },
  request: mockApiRequest,
};
const sessionClient = { get: mockSessionGet, post: mockSessionPost };
const mockCreate = jest.fn();

jest.mock("axios", () => ({ create: mockCreate }));
jest.mock("../../i18n", () => ({ language: "en" }));

describe("shared API client", () => {
  const originalApiUrl = process.env.REACT_APP_API_URL;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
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
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      baseURL: "https://api.example.test/v1",
      withCredentials: true,
    }));
  });

  test("403 does not attempt session refresh", async () => {
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    await expect(rejectResponse({
      response: { status: 403 },
      config: { url: "/admin" },
    })).rejects.toBeDefined();
    expect(mockSessionPost).not.toHaveBeenCalled();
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
    mockSessionPost.mockReturnValue(new Promise((resolve) => { resolveRefresh = resolve; }));
    mockApiRequest.mockImplementation(async (config) => config);
    require("./api");
    const rejectResponse = mockResponseUse.mock.calls[0][1];
    const first = rejectResponse({ response: { status: 401 }, config: { url: "/admin/a", headers: {} } });
    const second = rejectResponse({ response: { status: 401 }, config: { url: "/admin/b", headers: {} } });
    await Promise.resolve();
    resolveRefresh({ data: { token: "rotated-token", csrfToken: "csrf" } });
    const retried = await Promise.all([first, second]);
    expect(mockSessionPost).toHaveBeenCalledTimes(1);
    expect(mockApiRequest).toHaveBeenCalledTimes(2);
    expect(retried.every(({ _authRetry }) => _authRetry === true)).toBe(true);
    expect(retried.every(({ headers }) => headers.Authorization === "Bearer rotated-token")).toBe(true);
  });
});

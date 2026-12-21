// هذا الملف مسؤول عن الاتصال العام بالسيرفر وإضافة التوكن والتعامل مع الأخطاء.
// src/api/api.js
import axios from "axios";
import i18n from "../../i18n";
import {
  clearAuthMemory,
  getAccessToken,
  getAuthSessionEpoch,
  getCsrfToken,
  setAuthMemory,
  setCsrfToken,
} from "./authMemory";

const baseURL = process.env.REACT_APP_API_URL || "/api";
const api = axios.create({
  baseURL,
  withCredentials: true,
  // headers: { "Content-Type": "multipart/form-data" },
});

const normalizeLanguageHeader = (value) => {
  const language = String(value || "").toLowerCase();

  if (language.startsWith("ar") || language.includes("arab")) return "ar";
  if (language.startsWith("en") || language.includes("engl")) return "en";

  return "en";
};

// 🧠 إضافة التوكن في كل طلب تلقائيًا
api.interceptors.request.use(
  (config) => {
    const skipAuth = config.skipAuth === true;
    if (skipAuth) {
      config._skipAuth = true;
    }
    delete config.skipAuth;

    const token = skipAuth ? null : getAccessToken();

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
      config._authToken = token;
      config._authSessionEpoch = getAuthSessionEpoch();
    }
    if (
      /\/auth\/(?:refresh|logout|google\/exchange)/.test(
        String(config.url || ""),
      ) &&
      getCsrfToken()
    ) {
      config.headers["X-CSRF-Token"] = getCsrfToken();
    }
    // ←←← اللغة (هذا هو الحل) ←←←
    const lang = normalizeLanguageHeader(
      i18n.language || localStorage.getItem("lang") || "en",
    );
    config.headers["Accept-Language"] = lang;
    return config;
  },
  (error) => Promise.reject(error),
);

const sessionClient = axios.create({ baseURL, withCredentials: true });
let refreshPromise = null;
let refreshPromiseEpoch = null;
let csrfPromise = null;
const REFRESH_LOCK_STORAGE_KEY = "travel-app-auth-refresh-lock";
const REFRESH_LOCK_TTL_MS = 30_000;
const REFRESH_LOCK_RENEWAL_MS = 10_000;

const waitForRefreshLock = (milliseconds) =>
  new Promise((resolve) => window.setTimeout(resolve, milliseconds));

const withStorageRefreshLock = async (callback) => {
  if (typeof window === "undefined") {
    return callback();
  }

  let storage;
  try {
    storage = window.localStorage;
  } catch {
    return callback();
  }
  if (!storage) return callback();

  const owner = `${Date.now()}-${Math.random()}`;
  const deadline = Date.now() + REFRESH_LOCK_TTL_MS;

  while (Date.now() < deadline) {
    let callbackStarted = false;
    try {
      const current = JSON.parse(
        storage.getItem(REFRESH_LOCK_STORAGE_KEY) || "null",
      );
      if (!current || current.expiresAt <= Date.now()) {
        storage.setItem(
          REFRESH_LOCK_STORAGE_KEY,
          JSON.stringify({ owner, expiresAt: Date.now() + REFRESH_LOCK_TTL_MS }),
        );
        const acquired = JSON.parse(
          storage.getItem(REFRESH_LOCK_STORAGE_KEY) || "null",
        );
        if (acquired?.owner === owner) {
          const renewLease = window.setInterval(() => {
            try {
              const lock = JSON.parse(
                storage.getItem(REFRESH_LOCK_STORAGE_KEY) || "null",
              );
              if (lock?.owner === owner) {
                storage.setItem(
                  REFRESH_LOCK_STORAGE_KEY,
                  JSON.stringify({
                    owner,
                    expiresAt: Date.now() + REFRESH_LOCK_TTL_MS,
                  }),
                );
              }
            } catch {
              // The current refresh can still finish without storage access.
            }
          }, REFRESH_LOCK_RENEWAL_MS);
          try {
            callbackStarted = true;
            return await callback();
          } finally {
            window.clearInterval(renewLease);
            const lock = JSON.parse(
              storage.getItem(REFRESH_LOCK_STORAGE_KEY) || "null",
            );
            if (lock?.owner === owner) {
              storage.removeItem(REFRESH_LOCK_STORAGE_KEY);
            }
          }
        }
      }
    } catch (error) {
      if (callbackStarted) throw error;
      // Restricted storage must not prevent a same-tab refresh.
      return callback();
    }
    await waitForRefreshLock(50);
  }

  const error = new Error("AUTH_REFRESH_LOCK_TIMEOUT");
  error.code = "AUTH_REFRESH_LOCK_TIMEOUT";
  throw error;
};

const withCrossTabRefreshLock = (callback) => {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request("travel-app-auth-refresh", callback);
  }
  return withStorageRefreshLock(callback);
};

const fetchAuthCsrfToken = async ({ force = false } = {}) => {
  if (!force) {
    const existingToken = getCsrfToken();
    if (existingToken) return existingToken;
  }
  const response = await sessionClient.get("/auth/csrf");
  setCsrfToken(response.data.csrfToken);
  return response.data.csrfToken;
};

export const ensureAuthCsrfToken = ({ force = false, lock = true } = {}) => {
  if (!csrfPromise) {
    const fetchToken = () => fetchAuthCsrfToken({ force });
    csrfPromise = (
      lock ? withCrossTabRefreshLock(fetchToken) : fetchToken()
    ).finally(() => {
      csrfPromise = null;
    });
  }
  return csrfPromise;
};

const requestRefresh = async ({ forceCsrf = false, expectedEpoch } = {}) => {
  // refreshAccessToken already owns the cross-tab lock. Acquiring it again
  // here would deadlock browsers that implement Web Locks.
  const csrfToken = await ensureAuthCsrfToken({
    force: forceCsrf,
    lock: false,
  });
  const response = await sessionClient.post(
    "/auth/refresh",
    {},
    {
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
  if (expectedEpoch !== getAuthSessionEpoch()) {
    throw new Error("Authentication session changed during refresh");
  }
  setAuthMemory(response.data);
  return response.data;
};

export const refreshAccessToken = ({
  expectedEpoch = getAuthSessionEpoch(),
  forceCsrf = false,
} = {}) => {
  if (!refreshPromise || refreshPromiseEpoch !== expectedEpoch) {
    let currentPromise;
    currentPromise = withCrossTabRefreshLock(async () => {
      if (expectedEpoch !== getAuthSessionEpoch()) {
        throw new Error("Authentication session changed before refresh");
      }
      try {
        return await requestRefresh({ expectedEpoch, forceCsrf });
      } catch (error) {
        if (error?.response?.status !== 403) throw error;
        return requestRefresh({ forceCsrf: true, expectedEpoch });
      }
    }).finally(() => {
      if (refreshPromise === currentPromise) {
        refreshPromise = null;
        refreshPromiseEpoch = null;
      }
    });
    refreshPromise = currentPromise;
    refreshPromiseEpoch = expectedEpoch;
  }
  return refreshPromise;
};

export const logoutAuthSession = async () => {
  const logoutRequest = withCrossTabRefreshLock(async () => {
    const csrfToken = await ensureAuthCsrfToken({ lock: false });
    return sessionClient.post(
      "/auth/logout",
      {},
      { headers: { "X-CSRF-Token": csrfToken } },
    );
  });
  clearAuthMemory();
  try {
    await logoutRequest;
  } finally {
    clearAuthMemory();
  }
};

// 🚨 التعامل مع الأخطاء العامة
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const publicAuthPaths = [
      "/login",
      "/register",
      "/forgot-password",
      "/reset-password",
      "/auth/google/exchange",
      "/auth/refresh",
      "/auth/csrf",
    ];
    const requestPath = String(error.config?.url || "");
    const isPublicAuthRequest = publicAuthPaths.some((path) =>
      requestPath.includes(path),
    );
    const currentToken = getAccessToken();
    const requestSessionIsCurrent = Boolean(
      error.config?._authToken &&
      error.config._authToken === currentToken &&
      error.config._authSessionEpoch === getAuthSessionEpoch(),
    );
    if (
      error.response?.status === 401 &&
      !error.config?._skipAuth &&
      !isPublicAuthRequest &&
      requestSessionIsCurrent &&
      !error.config?._authRetry
    ) {
      const original = {
        ...error.config,
        _authRetry: true,
        headers: { ...error.config.headers },
      };
      try {
        const session = await refreshAccessToken({
          expectedEpoch: error.config._authSessionEpoch,
        });
        original.headers.Authorization = `Bearer ${session.token}`;
        return api.request(original);
      } catch (refreshError) {
        if (refreshError?.response?.status !== 401) {
          return Promise.reject(refreshError);
        }
        clearAuthMemory();
        sessionStorage.removeItem("travel.authenticated");
        const returnTo = `${window.location.pathname}${window.location.search}`;
        window.location.href = `/authpage?expired=1&returnTo=${encodeURIComponent(returnTo)}`;
      }
    }
    return Promise.reject(error);
  },
);

export default api;

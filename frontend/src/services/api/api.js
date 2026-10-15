// هذا الملف مسؤول عن الاتصال العام بالسيرفر وإضافة التوكن والتعامل مع الأخطاء.
// src/api/api.js
import axios from "axios";
import i18n from "../../i18n";
import {
  clearAuthMemory,
  getAccessToken,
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
    const token = getAccessToken();
    
    if (token) config.headers.Authorization = `Bearer ${token}`;
    if (/\/auth\/(?:refresh|logout|google\/exchange)/.test(String(config.url || "")) && getCsrfToken()) {
      config.headers["X-CSRF-Token"] = getCsrfToken();
    }
    // ←←← اللغة (هذا هو الحل) ←←←
    const lang = normalizeLanguageHeader(
      i18n.language || localStorage.getItem("lang") || "en",
    );
    config.headers["Accept-Language"] = lang;
    return config;
  },
  (error) => Promise.reject(error)
);

const sessionClient = axios.create({ baseURL, withCredentials: true });
let refreshPromise = null;

export const ensureAuthCsrfToken = async () => {
  if (getCsrfToken()) return getCsrfToken();
  const response = await sessionClient.get("/auth/csrf");
  setCsrfToken(response.data.csrfToken);
  return response.data.csrfToken;
};

export const refreshAccessToken = () => {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const csrfToken = await ensureAuthCsrfToken();
      const response = await sessionClient.post("/auth/refresh", {}, {
        headers: { "X-CSRF-Token": csrfToken },
      });
      setAuthMemory(response.data);
      return response.data;
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
};

export const logoutAuthSession = async () => {
  try {
    const csrfToken = await ensureAuthCsrfToken();
    await sessionClient.post("/auth/logout", {}, {
      headers: { "X-CSRF-Token": csrfToken },
    });
  } finally {
    clearAuthMemory();
  }
};

// 🚨 التعامل مع الأخطاء العامة
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const publicAuthPaths = ["/login", "/register", "/forgot-password", "/reset-password", "/auth/google/exchange", "/auth/refresh", "/auth/csrf"];
    const requestPath = String(error.config?.url || "");
    const isPublicAuthRequest = publicAuthPaths.some((path) => requestPath.includes(path));
    if (error.response?.status === 401 && !isPublicAuthRequest && !error.config?._authRetry) {
      const original = { ...error.config, _authRetry: true, headers: { ...error.config.headers } };
      try {
        const session = await refreshAccessToken();
        original.headers.Authorization = `Bearer ${session.token}`;
        return api.request(original);
      } catch {
        clearAuthMemory();
        window.location.href = "/authpage";
      }
    }
    return Promise.reject(error);
  }
);

export default api;

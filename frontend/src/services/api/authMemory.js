let accessToken = null;
let csrfToken = null;
let authSessionEpoch = 0;
const CSRF_STORAGE_KEY = "authCsrfToken";
const CSRF_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export const getAccessToken = () => accessToken;
export const getAuthSessionEpoch = () => authSessionEpoch;
export const getCsrfToken = () => {
  try {
    const cached = JSON.parse(localStorage.getItem(CSRF_STORAGE_KEY) || "null");
    if (cached?.token && cached.expiresAt > Date.now()) {
      csrfToken = cached.token;
      return csrfToken;
    }
    localStorage.removeItem(CSRF_STORAGE_KEY);
    csrfToken = null;
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
  return csrfToken;
};
export const setAuthMemory = ({
  token = null,
  csrfToken: nextCsrf = null,
  newSession = false,
} = {}) => {
  if (newSession) authSessionEpoch += 1;
  accessToken = token || null;
  if (nextCsrf) setCsrfToken(nextCsrf);
};
export const setCsrfToken = (token) => {
  csrfToken = token || null;
  try {
    if (csrfToken) {
      localStorage.setItem(
        CSRF_STORAGE_KEY,
        JSON.stringify({
          token: csrfToken,
          expiresAt: Date.now() + CSRF_TOKEN_LIFETIME_MS,
        }),
      );
    } else {
      localStorage.removeItem(CSRF_STORAGE_KEY);
    }
  } catch {
    // Storage may be unavailable in restricted browser contexts.
  }
};
export const clearAuthMemory = () => {
  authSessionEpoch += 1;
  accessToken = null;
  setCsrfToken(null);
};

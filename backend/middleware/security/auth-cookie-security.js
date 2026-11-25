import crypto from "crypto";

import { getAllowedOrigins } from "../../config/environment.js";
import {
  CSRF_COOKIE_LIFETIME_MS,
  REFRESH_SESSION_LIFETIME_MS,
} from "../../constants/auth/session-lifetimes.js";

export const REFRESH_COOKIE = "refresh_token";
export const CSRF_COOKIE = "auth_csrf";
// Login is served from /api/login while rotation/logout live under /api/auth.
// A cookie path must path-match the response that sets it, so /api/auth would
// make browsers discard the refresh and CSRF cookies issued during login.
export const AUTH_COOKIE_PATH = "/api";
const LEGACY_AUTH_COOKIE_PATH = "/api/auth";

export const authCookieOptions = () => {
  const configuredSameSite = String(
    process.env.AUTH_COOKIE_SAME_SITE || "lax",
  ).toLowerCase();
  const sameSite = ["lax", "strict", "none"].includes(configuredSameSite)
    ? configuredSameSite
    : "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite,
    path: AUTH_COOKIE_PATH,
  };
};

export const setRefreshCookie = (res, token) =>
  res.cookie(REFRESH_COOKIE, token, {
    ...authCookieOptions(),
    maxAge: REFRESH_SESSION_LIFETIME_MS,
  });

export const clearRefreshCookie = (res) =>
  res.clearCookie(REFRESH_COOKIE, authCookieOptions());

const legacyAuthCookieOptions = () => ({
  ...authCookieOptions(),
  path: LEGACY_AUTH_COOKIE_PATH,
});

const cookieValues = (req, name) =>
  String(req?.headers?.cookie || "")
    .split(";")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith(`${name}=`))
    .map((entry) => entry.slice(name.length + 1));

const countCookieValues = (req, name) => cookieValues(req, name).length;

/*
Browsers order same-name cookies by the most specific path first. During the
/api/auth -> /api migration that means the obsolete cookie precedes the
current one, while cookie-parser retains the first value. Prefer the final
value from the raw header so a stale legacy cookie cannot revoke a valid
refresh-token family before the migration response removes it.
*/
export const getRefreshCookieToken = (req) => {
  const values = cookieValues(req, REFRESH_COOKIE);
  return values.at(-1) || req?.cookies?.[REFRESH_COOKIE];
};

/*
Cookies issued before AUTH_COOKIE_PATH changed can coexist with the current
cookie under the same name. Browsers send the narrower /api/auth cookie first,
which would otherwise make a valid new session look like refresh-token reuse.
The CSRF endpoint is safe to use for migration: it always replaces the legacy
CSRF cookie, and removes a legacy refresh cookie only when both paths are
present in the same request.
*/
export const migrateLegacyAuthCookies = (req, res) => {
  res.clearCookie(CSRF_COOKIE, legacyAuthCookieOptions());

  if (countCookieValues(req, REFRESH_COOKIE) > 1) {
    res.clearCookie(REFRESH_COOKIE, legacyAuthCookieOptions());
  }
};

export const clearLegacyAuthCookies = (res) => {
  res.clearCookie(REFRESH_COOKIE, legacyAuthCookieOptions());
  res.clearCookie(CSRF_COOKIE, legacyAuthCookieOptions());
};

export const issueCsrfToken = (res) => {
  const token = crypto.randomBytes(32).toString("base64url");
  res.cookie(
    CSRF_COOKIE,
    crypto.createHash("sha256").update(token).digest("hex"),
    {
      ...authCookieOptions(),
      maxAge: CSRF_COOKIE_LIFETIME_MS,
    },
  );
  return token;
};

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const requireAuthCookieSecurity = (req, res, next) => {
  const origin = String(req.get("origin") || "");
  if (!origin || !getAllowedOrigins().includes(origin)) {
    return res
      .status(403)
      .json({ success: false, message: "Origin not allowed" });
  }
  const supplied = String(req.get("x-csrf-token") || "");
  const expected = String(req.cookies?.[CSRF_COOKIE] || "");
  const actual = crypto.createHash("sha256").update(supplied).digest("hex");
  if (!supplied || !expected || !safeEqual(actual, expected)) {
    return res
      .status(403)
      .json({ success: false, message: "Invalid CSRF token" });
  }
  return next();
};

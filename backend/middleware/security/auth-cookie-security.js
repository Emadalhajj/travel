import crypto from "crypto";

import { getAllowedOrigins } from "../../config/environment.js";

export const REFRESH_COOKIE = "refresh_token";
export const CSRF_COOKIE = "auth_csrf";
export const AUTH_COOKIE_PATH = "/api/auth";

export const authCookieOptions = () => {
  const configuredSameSite = String(process.env.AUTH_COOKIE_SAME_SITE || "lax").toLowerCase();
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

export const setRefreshCookie = (res, token) => res.cookie(REFRESH_COOKIE, token, {
  ...authCookieOptions(),
  maxAge: 7 * 24 * 60 * 60 * 1000,
});

export const clearRefreshCookie = (res) => res.clearCookie(REFRESH_COOKIE, authCookieOptions());

export const issueCsrfToken = (res) => {
  const token = crypto.randomBytes(32).toString("base64url");
  res.cookie(CSRF_COOKIE, crypto.createHash("sha256").update(token).digest("hex"), {
    ...authCookieOptions(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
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
    return res.status(403).json({ success: false, message: "Origin not allowed" });
  }
  const supplied = String(req.get("x-csrf-token") || "");
  const expected = String(req.cookies?.[CSRF_COOKIE] || "");
  const actual = crypto.createHash("sha256").update(supplied).digest("hex");
  if (!supplied || !expected || !safeEqual(actual, expected)) {
    return res.status(403).json({ success: false, message: "Invalid CSRF token" });
  }
  return next();
};

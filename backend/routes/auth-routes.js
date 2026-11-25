import express from "express";
import passport from "passport";

import {
  changeMyPassword,
  exchangeGoogleAuth,
  forgotPassword,
  getCurrentUser,
  getAuthCsrfToken,
  getGoogleFailureRedirect,
  googleCallback,
  login,
  logout,
  refreshAuthSession,
  register,
  resetPassword,
  updateProfile,
} from "../controllers/auth-controller.js";
import {
  changePasswordValidation,
  forgotPasswordValidation,
  loginValidation,
  resisterValidation,
  resetPasswordValidation,
  updateProfileValidation,
} from "../services/validators/auth-validation.js";
import { validate } from "../middleware/validate.js";
import { uploadUserProfile } from "../middleware/upload/index.js";
import { protect } from "../middleware/authMiddleware.js";
import {
  authSessionRateLimiter,
  authRateLimiter,
  loginRateLimiter,
  passwordResetRateLimiter,
  uploadRateLimiter,
} from "../middleware/security/rate-limiters.js";
import { requireAuthCookieSecurity } from "../middleware/security/auth-cookie-security.js";

const authRouter = express.Router();
const uploadAndParse = [
  uploadUserProfile.fields([{ name: "profileImage", maxCount: 1 }]),
];

authRouter.post(
  "/register",
  authRateLimiter,
  validate(resisterValidation),
  register,
);
authRouter.post("/login", loginRateLimiter, validate(loginValidation), login);
authRouter.post(
  "/forgot-password",
  passwordResetRateLimiter,
  validate(forgotPasswordValidation),
  forgotPassword,
);
authRouter.post(
  "/reset-password/:token",
  passwordResetRateLimiter,
  validate(resetPasswordValidation),
  resetPassword,
);
authRouter.get(
  "/auth/google",
  passport.authenticate("google", { scope: ["profile", "email"] }),
);
authRouter.get(
  "/auth/google/callback",
  passport.authenticate("google", {
    session: false,
    failureRedirect: getGoogleFailureRedirect(),
  }),
  googleCallback,
);
authRouter.post(
  "/auth/google/exchange",
  loginRateLimiter,
  requireAuthCookieSecurity,
  exchangeGoogleAuth,
);
authRouter.get("/auth/csrf", authSessionRateLimiter, getAuthCsrfToken);
authRouter.post(
  "/auth/refresh",
  authSessionRateLimiter,
  requireAuthCookieSecurity,
  refreshAuthSession,
);
authRouter.post(
  "/auth/logout",
  authSessionRateLimiter,
  requireAuthCookieSecurity,
  logout,
);
authRouter.get("/users/me", protect, getCurrentUser);
authRouter.patch(
  "/users/me",
  protect,
  uploadRateLimiter,
  ...uploadAndParse,
  validate(updateProfileValidation),
  updateProfile,
);
authRouter.patch(
  "/users/me/change-password",
  protect,
  validate(changePasswordValidation),
  changeMyPassword,
);

export default authRouter;

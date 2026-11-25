import crypto from "crypto";

import RefreshSession from "../../models/auth/refresh-session-model.js";
import User from "../../models/user-model.js";
import AppError from "../../utils/AppError.js";
import { createAccessToken } from "./auth-token-service.js";
import { REFRESH_SESSION_LIFETIME_MS } from "../../constants/auth/session-lifetimes.js";

export const REFRESH_TOKEN_LIFETIME_MS = REFRESH_SESSION_LIFETIME_MS;

export const hashRefreshToken = (token) =>
  crypto
    .createHash("sha256")
    .update(String(token || ""))
    .digest("hex");

const newToken = () => crypto.randomBytes(48).toString("base64url");
const deviceMetadata = (req) => ({
  userAgent: String(
    req?.get?.("user-agent") || req?.headers?.["user-agent"] || "",
  ).slice(0, 200),
});

export const issueRefreshSession = async ({
  user,
  req,
  familyId = crypto.randomUUID(),
  SessionModel = RefreshSession,
}) => {
  const token = newToken();
  const now = new Date();
  await SessionModel.create({
    userId: user._id,
    tokenHash: hashRefreshToken(token),
    sessionId: crypto.randomUUID(),
    familyId,
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_LIFETIME_MS),
    device: deviceMetadata(req),
  });
  return token;
};

export const revokeRefreshFamily = ({
  familyId,
  reason,
  now = new Date(),
  SessionModel = RefreshSession,
}) =>
  SessionModel.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: now, revokeReason: String(reason).slice(0, 80) } },
  );

export const revokeAllRefreshSessions = ({
  userId,
  reason = "USER_SECURITY_CHANGE",
  now = new Date(),
  SessionModel = RefreshSession,
}) =>
  SessionModel.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: now, revokeReason: String(reason).slice(0, 80) } },
  );

export const rotateRefreshSession = async ({
  token,
  req,
  SessionModel = RefreshSession,
  UserModel = User,
}) => {
  if (!token) throw new AppError("REFRESH_TOKEN_INVALID", 401, "refreshToken");
  const tokenHash = hashRefreshToken(token);
  const now = new Date();
  const consumed = await SessionModel.findOneAndUpdate(
    { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { revokedAt: now, revokeReason: "ROTATED", lastUsedAt: now } },
    { new: false },
  )
    .select("+tokenHash userId familyId expiresAt")
    .lean();

  if (!consumed) {
    const previous = await SessionModel.findOne({ tokenHash })
      .select("+tokenHash familyId revokedAt revokeReason")
      .lean();
    if (previous?.familyId && previous.revokedAt) {
      await revokeRefreshFamily({
        familyId: previous.familyId,
        reason: "TOKEN_REUSE_DETECTED",
        now,
        SessionModel,
      });
    }
    throw new AppError("REFRESH_TOKEN_INVALID", 401, "refreshToken");
  }

  const user = await UserModel.findById(consumed.userId).select(
    "+passwordChangedAt",
  );
  if (!user || !user.isActive) {
    await revokeRefreshFamily({
      familyId: consumed.familyId,
      reason: "USER_NOT_AVAILABLE",
      now,
      SessionModel,
    });
    throw new AppError("ACCOUNT_NOT_AVAILABLE", 401, "refreshToken");
  }

  const refreshToken = await issueRefreshSession({
    user,
    req,
    familyId: consumed.familyId,
    SessionModel,
  });
  return { user, refreshToken, accessToken: createAccessToken(user) };
};

export const revokeCurrentRefreshSession = async ({
  token,
  SessionModel = RefreshSession,
}) => {
  if (!token) return false;
  const result = await SessionModel.updateOne(
    { tokenHash: hashRefreshToken(token), revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: "LOGOUT" } },
  );
  return result.modifiedCount === 1;
};

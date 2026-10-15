import User from "../../models/user-model.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import AppError from "../../utils/AppError.js";
import { hashPassword } from "../../utils/passwordUtils.js";
import { buildSearchQuery } from "../../utils/Builders/buildSearchQuery.js";
import { buildSort } from "../../utils/Builders/buildSort.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import {
  assertCanAssignRole,
  assertCanDeactivateUser,
  assertCanManageUser,
  assertCanUpdateUser,
  assertCanResetUserPassword,
} from "./user-authorization-policy.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { revokeAllRefreshSessions } from "../auth/refresh-session-service.js";

const SAFE_USER_PROJECTION = [
  "-password",
  "-resetPasswordToken",
  "-resetPasswordExpires",
  "-googleId",
  "-passwordChangedAt",
].join(" ");

const auditUserSecurityChange = ({ req, action, targetUser, before, after }) =>
  createAuditLog({
    req,
    action,
    entity: AUDIT_ENTITIES.USER,
    entityId: targetUser._id,
    before,
    after,
    metadata: { targetUserId: targetUser._id },
  });

const findTargetUser = async (targetUserId) => {
  const user = await User.findById(targetUserId);
  if (!user) throw new AppError("USER_NOT_FOUND", 404, "user");
  return user;
};

export const getUsersService = async ({ query }) => {
  const filter = {
    ...buildSearchQuery({
      search: query.search,
      searchFields: ["firstName", "lastName", "email", "username"],
    }),
  };
  if (query.isActive !== undefined) filter.isActive = query.isActive === "true";
  const sort = buildSort(query);
  const { page, skip, limit } = buildPagination(query);
  const [users, total] = await Promise.all([
    User.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate("createdBy", "nameEn username")
      .select(SAFE_USER_PROJECTION),
    User.countDocuments(filter),
  ]);
  return { users, total, page, limit };
};

export const getUserByIdService = async ({ targetUserId }) => {
  const user = await User.findById(targetUserId).select(SAFE_USER_PROJECTION);
  if (!user) throw new AppError("USER_NOT_FOUND", 404, "user");
  return user;
};

export const createUserService = async ({ data, actor, profileImage, req }) => {
  const role = data.role || USER_ROLES.USER;
  assertCanAssignRole({ actor, requestedRole: role });
  const created = await User.create({
    firstName: data.firstName,
    lastName: data.lastName,
    username: data.username,
    email: data.email,
    role,
    password: await hashPassword(data.password),
    isActive: data.isActive,
    profileImage,
    createdBy: actor._id,
  });
  await auditUserSecurityChange({
    req,
    action: AUDIT_ACTIONS.USER_CREATED_BY_ADMIN,
    targetUser: created,
    before: null,
    after: { role: created.role, isActive: created.isActive },
  });
  return User.findById(created._id).select(SAFE_USER_PROJECTION);
};

export const updateUserService = async ({
  targetUserId,
  data,
  actor,
  profileImage,
  req,
  dependencies = {},
}) => {
  const targetUser = await findTargetUser(targetUserId);
  const previousRole = targetUser.role;
  const previousIsActive = targetUser.isActive;
  assertCanUpdateUser({
    actor,
    targetUser,
    requestedRole: data.role,
    requestedIsActive: data.isActive,
  });
  const allowedFields = [
    "firstName",
    "lastName",
    "username",
    "email",
    "role",
    "isActive",
  ];
  for (const field of allowedFields) {
    if (data[field] !== undefined) targetUser[field] = data[field];
  }
  if (profileImage) targetUser.profileImage = profileImage;
  await targetUser.save();
  if (previousRole !== targetUser.role) {
    await auditUserSecurityChange({
      req,
      action: AUDIT_ACTIONS.USER_ROLE_CHANGED,
      targetUser,
      before: { role: previousRole },
      after: { role: targetUser.role },
    });
  }
  if (previousIsActive !== targetUser.isActive) {
    if (!targetUser.isActive) {
      await (dependencies.revokeRefreshSessions || revokeAllRefreshSessions)({ userId: targetUser._id, reason: "USER_DISABLED" });
    }
    await auditUserSecurityChange({
      req,
      action: AUDIT_ACTIONS.USER_STATUS_CHANGED,
      targetUser,
      before: { isActive: previousIsActive },
      after: { isActive: targetUser.isActive },
    });
  }
  return User.findById(targetUserId).select(SAFE_USER_PROJECTION);
};

export const deactivateUserService = async ({ targetUserId, actor, req, dependencies = {} }) => {
  const targetUser = await findTargetUser(targetUserId);
  assertCanDeactivateUser({ actor, targetUser });
  targetUser.isActive = false;
  await targetUser.save();
  await (dependencies.revokeRefreshSessions || revokeAllRefreshSessions)({ userId: targetUser._id, reason: "USER_DISABLED" });
  await auditUserSecurityChange({
    req,
    action: AUDIT_ACTIONS.USER_STATUS_CHANGED,
    targetUser,
    before: { isActive: true },
    after: { isActive: false },
  });
  return targetUser;
};

export const toggleUserStatusService = async ({ targetUserId, actor, req, dependencies = {} }) => {
  const targetUser = await findTargetUser(targetUserId);
  if (targetUser.isActive) assertCanDeactivateUser({ actor, targetUser });
  else assertCanManageUser({ actor, targetUser });
  const previousIsActive = targetUser.isActive;
  targetUser.isActive = !previousIsActive;
  await targetUser.save();
  if (!targetUser.isActive) {
    await (dependencies.revokeRefreshSessions || revokeAllRefreshSessions)({ userId: targetUser._id, reason: "USER_DISABLED" });
  }
  await auditUserSecurityChange({
    req,
    action: AUDIT_ACTIONS.USER_STATUS_CHANGED,
    targetUser,
    before: { isActive: previousIsActive },
    after: { isActive: targetUser.isActive },
  });
  return targetUser;
};

export const changeUserPasswordService = async ({
  targetUserId,
  password,
  actor,
  req,
  dependencies = {},
}) => {
  const targetUser = await findTargetUser(targetUserId);
  assertCanResetUserPassword({ actor, targetUser });
  targetUser.password = await hashPassword(password);
  targetUser.passwordChangedAt = new Date();
  await targetUser.save();
  await (dependencies.revokeRefreshSessions || revokeAllRefreshSessions)({ userId: targetUser._id, reason: "PASSWORD_RESET_BY_ADMIN" });
  await auditUserSecurityChange({
    req,
    action: AUDIT_ACTIONS.USER_PASSWORD_RESET_BY_ADMIN,
    targetUser,
    before: null,
    after: null,
  });
  return User.findById(targetUserId).select(SAFE_USER_PROJECTION);
};

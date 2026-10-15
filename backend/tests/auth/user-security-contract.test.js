import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mock, test } from "node:test";

import User from "../../models/user-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { isTokenIssuedBeforePasswordChange } from "../../middleware/authMiddleware.js";
import {
  createUserSchema,
  updateUserSchema,
} from "../../services/validators/userValidator.js";
import {
  changeUserPasswordService,
  updateUserService,
} from "../../services/users/user-service.js";

const sensitiveFields = [
  "password",
  "resetPasswordToken",
  "resetPasswordExpires",
  "googleId",
  "passwordChangedAt",
];

test("User schema hides security fields by default and strips them during serialization", () => {
  for (const field of sensitiveFields) {
    assert.equal(User.schema.path(field).options.select, false);
  }

  const serialized = new User({
    email: "user@example.com",
    password: "hash",
    resetPasswordToken: "reset-hash",
    resetPasswordExpires: new Date(),
    googleId: "google-id",
    passwordChangedAt: new Date(),
  }).toJSON();

  for (const field of sensitiveFields) assert.equal(serialized[field], undefined);
});

test("generic User update rejects password while create still requires it", () => {
  assert.ok(updateUserSchema.validate({ password: "new-secret" }).error);
  assert.equal(createUserSchema.validate({
    username: "created-user",
    email: "created@example.com",
    password: "secret",
    role: "user",
  }).error, undefined);
});

test("JWT revocation handles second precision without rejecting a newer token", () => {
  const passwordChangedAt = new Date("2026-09-27T12:00:00.900Z");
  assert.equal(isTokenIssuedBeforePasswordChange({
    issuedAt: 1790510400,
    passwordChangedAt,
  }), true);
  assert.equal(isTokenIssuedBeforePasswordChange({
    issuedAt: 1790510401,
    passwordChangedAt,
  }), false);
});

test("User security audit actions are registered without credential values", () => {
  assert.deepEqual(
    [
      AUDIT_ACTIONS.USER_CREATED_BY_ADMIN,
      AUDIT_ACTIONS.USER_ROLE_CHANGED,
      AUDIT_ACTIONS.USER_STATUS_CHANGED,
      AUDIT_ACTIONS.USER_PASSWORD_RESET_BY_ADMIN,
    ],
    [
      "user_created_by_admin",
      "user_role_changed",
      "user_status_changed",
      "user_password_reset_by_admin",
    ],
  );
});

test("password reset selects hidden fields explicitly and Visa Type honors role hierarchy", async () => {
  const authService = await readFile(
    new URL("../../services/auth/auth-service.js", import.meta.url),
    "utf8",
  );
  const visaTypeRoutes = await readFile(
    new URL("../../routes/visa/visaType-routes.js", import.meta.url),
    "utf8",
  );
  const userService = await readFile(
    new URL("../../services/users/user-service.js", import.meta.url),
    "utf8",
  );

  assert.match(authService, /select\("\+resetPasswordToken \+resetPasswordExpires"\)/);
  assert.match(userService, /-resetPasswordToken/);
  assert.match(userService, /-resetPasswordExpires/);
  assert.match(userService, /-googleId/);
  assert.match(userService, /-passwordChangedAt/);
  assert.ok((userService.match(/select\(SAFE_USER_PROJECTION\)/g) || []).length >= 4);
  assert.doesNotMatch(visaTypeRoutes, /authorize\("admin"\)/);
  assert.match(visaTypeRoutes, /USER_ROLES\.ADMIN, USER_ROLES\.SUPER_ADMIN/);
});

test("current-user endpoint reuses protect and returns a sanitized identity", async () => {
  const authRoutes = await readFile(
    new URL("../../routes/auth-routes.js", import.meta.url),
    "utf8",
  );
  const authController = await readFile(
    new URL("../../controllers/auth-controller.js", import.meta.url),
    "utf8",
  );

  assert.match(authRoutes, /authRouter\.get\("\/users\/me", protect, getCurrentUser\)/);
  assert.match(authController, /data: sanitizeUser\(req\.user\)/);
});

test("role changes and admin password resets create credential-free audit records", async () => {
  const actor = { _id: "507f1f77bcf86cd799439011", role: "superAdmin" };
  const target = {
    _id: "507f1f77bcf86cd799439012",
    role: "user",
    isActive: true,
    async save() { return this; },
  };
  const req = {
    user: actor,
    headers: {},
    method: "PATCH",
    originalUrl: `/api/users/${target._id}`,
  };
  const audits = [];

  mock.method(User, "findById", () => ({
    then(resolve) { return Promise.resolve(resolve(target)); },
    select: async () => target,
  }));
  mock.method(AuditLog, "create", async (data) => {
    audits.push(data);
    return data;
  });

  try {
    await updateUserService({
      targetUserId: target._id,
      data: { role: "admin" },
      actor,
      req,
    });
    await changeUserPasswordService({
      targetUserId: target._id,
      password: "new-secret",
      actor,
      req,
      dependencies: { revokeRefreshSessions: async () => {} },
    });

    assert.deepEqual(audits.map(({ action }) => action), [
      AUDIT_ACTIONS.USER_ROLE_CHANGED,
      AUDIT_ACTIONS.USER_PASSWORD_RESET_BY_ADMIN,
    ]);
    assert.equal(audits[0].before.role, "user");
    assert.equal(audits[0].after.role, "admin");
    assert.equal(audits[1].before, null);
    assert.equal(audits[1].after, null);
    assert.equal(audits.some((entry) => JSON.stringify(entry).includes("new-secret")), false);
    assert.ok(target.passwordChangedAt instanceof Date);
  } finally {
    mock.restoreAll();
  }
});

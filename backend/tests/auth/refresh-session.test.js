import assert from "node:assert/strict";
import test from "node:test";

import {
  hashRefreshToken,
  issueRefreshSession,
  revokeAllRefreshSessions,
  revokeCurrentRefreshSession,
  rotateRefreshSession,
} from "../../services/auth/refresh-session-service.js";
import {
  AUTH_COOKIE_PATH,
  authCookieOptions,
  issueCsrfToken,
  requireAuthCookieSecurity,
} from "../../middleware/security/auth-cookie-security.js";

const query = (value) => ({
  select() { return this; },
  lean: async () => value,
});

const sessionStore = () => {
  const rows = [];
  const matches = (row, filter) => Object.entries(filter).every(([key, expected]) => {
    if (expected && typeof expected === "object" && "$gt" in expected) return row[key] > expected.$gt;
    return expected === null ? row[key] == null : String(row[key]) === String(expected);
  });
  return {
    rows,
    model: {
      async create(value) { rows.push({ revokedAt: null, ...structuredClone(value) }); return rows.at(-1); },
      findOneAndUpdate(filter, update) {
        const row = rows.find((candidate) => matches(candidate, filter));
        const before = row ? structuredClone(row) : null;
        if (row) Object.assign(row, update.$set);
        return query(before);
      },
      findOne(filter) { return query(rows.find((candidate) => matches(candidate, filter)) || null); },
      async updateOne(filter, update) {
        const row = rows.find((candidate) => matches(candidate, filter));
        if (row) Object.assign(row, update.$set);
        return { modifiedCount: row ? 1 : 0 };
      },
      async updateMany(filter, update) {
        let modifiedCount = 0;
        for (const row of rows.filter((candidate) => matches(candidate, filter))) {
          Object.assign(row, update.$set); modifiedCount += 1;
        }
        return { modifiedCount };
      },
    },
  };
};

const userModel = (active = true) => ({
  findById: (id) => ({
    select: async () => ({ _id: id, email: "user@example.com", role: "user", isActive: active }),
  }),
});

test("refresh tokens are opaque, stored hashed and rotate into the same family", async () => {
  process.env.JWT_SECRET = "refresh-session-test-secret";
  const store = sessionStore();
  const user = { _id: "507f1f77bcf86cd799439011", email: "user@example.com", role: "user" };
  const first = await issueRefreshSession({ user, SessionModel: store.model });
  assert.ok(first.length >= 64);
  assert.equal(JSON.stringify(store.rows).includes(first), false);
  assert.equal(store.rows[0].tokenHash, hashRefreshToken(first));

  const rotated = await rotateRefreshSession({
    token: first,
    SessionModel: store.model,
    UserModel: userModel(true),
  });
  assert.notEqual(rotated.refreshToken, first);
  assert.equal(store.rows.length, 2);
  assert.equal(store.rows[0].revokeReason, "ROTATED");
  assert.equal(store.rows[0].familyId, store.rows[1].familyId);
  assert.ok(rotated.accessToken);
});

test("concurrent refresh consumes once and reused rotation revokes the family", async () => {
  process.env.JWT_SECRET = "refresh-session-test-secret";
  const store = sessionStore();
  const user = { _id: "507f1f77bcf86cd799439011", email: "user@example.com", role: "user" };
  const token = await issueRefreshSession({ user, SessionModel: store.model });
  const attempts = await Promise.allSettled([1, 2].map(() => rotateRefreshSession({
    token, SessionModel: store.model, UserModel: userModel(true),
  })));
  assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(attempts.filter(({ status }) => status === "rejected").length, 1);
  assert.ok(store.rows.every(({ revokedAt }) => revokedAt instanceof Date));
  assert.equal(store.rows.at(-1).revokeReason, "TOKEN_REUSE_DETECTED");
});

test("expiry, disabled users, current logout and all-session revocation are enforced", async () => {
  const store = sessionStore();
  const user = { _id: "507f1f77bcf86cd799439011", email: "user@example.com", role: "user" };
  const first = await issueRefreshSession({ user, SessionModel: store.model });
  const second = await issueRefreshSession({ user, SessionModel: store.model });
  store.rows[0].expiresAt = new Date(Date.now() - 1);
  await assert.rejects(() => rotateRefreshSession({ token: first, SessionModel: store.model, UserModel: userModel(true) }));
  assert.equal(await revokeCurrentRefreshSession({ token: second, SessionModel: store.model }), true);
  assert.equal(store.rows[1].revokeReason, "LOGOUT");

  const third = await issueRefreshSession({ user, SessionModel: store.model });
  await assert.rejects(() => rotateRefreshSession({ token: third, SessionModel: store.model, UserModel: userModel(false) }));
  await issueRefreshSession({ user, SessionModel: store.model });
  await revokeAllRefreshSessions({ userId: user._id, reason: "PASSWORD_RESET", SessionModel: store.model });
  assert.ok(store.rows.every(({ revokedAt }) => revokedAt));
});

test("auth cookies are host-only, narrow and CSRF plus Origin protected", () => {
  const previousFrontend = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "https://app.example.test";
  const options = authCookieOptions();
  assert.equal(options.httpOnly, true);
  assert.equal(options.path, AUTH_COOKIE_PATH);
  assert.equal(options.domain, undefined);

  const previousSameSite = process.env.AUTH_COOKIE_SAME_SITE;
  process.env.AUTH_COOKIE_SAME_SITE = "none";
  assert.equal(authCookieOptions().secure, true);
  if (previousSameSite === undefined) delete process.env.AUTH_COOKIE_SAME_SITE;
  else process.env.AUTH_COOKIE_SAME_SITE = previousSameSite;

  const cookies = {};
  const res = {
    cookie(name, value) { cookies[name] = value; return this; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
  };
  const csrf = issueCsrfToken(res);
  let nextCalled = false;
  requireAuthCookieSecurity({
    get: (name) => name === "origin" ? "https://app.example.test" : name === "x-csrf-token" ? csrf : "",
    cookies,
  }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);

  for (const [origin, header] of [["https://evil.test", csrf], ["https://app.example.test", "wrong"]]) {
    nextCalled = false; res.statusCode = null;
    requireAuthCookieSecurity({
      get: (name) => name === "origin" ? origin : name === "x-csrf-token" ? header : "",
      cookies,
    }, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  }
  if (previousFrontend === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = previousFrontend;
});

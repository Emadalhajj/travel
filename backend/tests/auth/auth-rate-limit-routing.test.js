import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import test from "node:test";

import authRouter from "../../routes/auth-routes.js";
import {
  authRateLimiter,
  authSessionRateLimiter,
  loginRateLimiter,
} from "../../middleware/security/rate-limiters.js";

const routeLimiter = (path) => {
  const route = authRouter.stack.find(
    (layer) => layer.route?.path === path,
  )?.route;
  assert.ok(route, `Expected auth route ${path}`);
  return route.stack[0].handle;
};

test("login, registration and routine session traffic use isolated rate-limit buckets", () => {
  assert.equal(routeLimiter("/login"), loginRateLimiter);
  assert.equal(routeLimiter("/register"), authRateLimiter);
  assert.equal(routeLimiter("/auth/google/exchange"), loginRateLimiter);
  assert.equal(routeLimiter("/auth/csrf"), authSessionRateLimiter);
  assert.equal(routeLimiter("/auth/refresh"), authSessionRateLimiter);
  assert.equal(routeLimiter("/auth/logout"), authSessionRateLimiter);
  assert.notEqual(loginRateLimiter, authSessionRateLimiter);
});

test("successful logins do not consume the failed-login attempt budget", async () => {
  const app = express();
  app.post("/login", loginRateLimiter, (req, res) => {
    res.sendStatus(req.query.invalid === "true" ? 401 : 200);
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    for (let index = 0; index < 25; index += 1) {
      const response = await fetch(`http://127.0.0.1:${port}/login`, {
        method: "POST",
      });
      assert.equal(response.status, 200);
    }
    for (let index = 0; index < 20; index += 1) {
      const response = await fetch(
        `http://127.0.0.1:${port}/login?invalid=true`,
        { method: "POST" },
      );
      assert.equal(response.status, 401);
    }
    const limited = await fetch(`http://127.0.0.1:${port}/login?invalid=true`, {
      method: "POST",
    });
    assert.equal(limited.status, 429);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

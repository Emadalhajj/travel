import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  findDangerousMongoKey,
  rejectDangerousMongoKeys,
} from "../../middleware/security/reject-dangerous-mongo-keys.js";

const invoke = (request) => {
  let nextCalled = false;
  let responseStatus = null;
  let responseBody = null;
  const response = {
    status(value) { responseStatus = value; return this; },
    json(value) { responseBody = value; return this; },
  };
  rejectDangerousMongoKeys(request, response, () => { nextCalled = true; });
  return { nextCalled, responseStatus, responseBody };
};

test("Mongo key hardening rejects operators and dotted keys at any depth", () => {
  for (const body of [
    JSON.parse('{"$where":"sleep(1)"}'),
    { filters: JSON.parse('{"price.$gt":0}') },
    { rows: [{ safe: true }, JSON.parse('{"$ne":null}')] },
  ]) {
    const result = invoke({ body, query: {}, params: {} });
    assert.equal(result.nextCalled, false);
    assert.equal(result.responseStatus, 400);
    assert.deepEqual(result.responseBody, { success: false, message: "Invalid request structure" });
  }
});

test("Mongo key hardening preserves legitimate nested payloads", () => {
  const body = {
    hotel: { rooms: [{ adults: 2, guest: { firstName: "Ali" } }] },
    pricing: { currency: "SAR", amount: 100 },
  };
  assert.equal(findDangerousMongoKey(body), null);
  assert.deepEqual(invoke({ body, query: { page: "1" }, params: { id: "abc" } }), {
    nextCalled: true,
    responseStatus: null,
    responseBody: null,
  });
});

test("server installs Mongo hardening after parsers and CSP in report-only mode", () => {
  const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
  const parser = server.indexOf('app.use(express.json({ limit: "1mb" }))');
  const hardening = server.indexOf("app.use(rejectDangerousMongoKeys)");
  const routers = server.indexOf('app.use("/api/", authRouter)');
  assert.ok(parser >= 0 && hardening > parser && routers > hardening);
  assert.match(server, /contentSecurityPolicy:\s*\{[\s\S]*reportOnly:\s*true/);
  assert.doesNotMatch(server, /contentSecurityPolicy:\s*false/);
});

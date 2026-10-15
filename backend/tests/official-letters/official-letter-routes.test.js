import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import Joi from "joi";
import { validateOfficialLetterRequest } from "../../validations/official-letters/official-letter-validation.js";

const routeSource = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    "../../routes/official-letters/official-letter-route.js",
  ),
  "utf8",
);
const controllerSource = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    "../../controllers/official-letters/official-letter-controller.js",
  ),
  "utf8",
);
const serverSource = fs.readFileSync(
  path.resolve(import.meta.dirname, "../../server.js"),
  "utf8",
);

test("all OfficialLetter routes require authentication and an admin role", () => {
  assert.match(
    routeSource,
    /"\/official-letters",\s*protect,\s*authorize\(USER_ROLES\.ADMIN, USER_ROLES\.SUPER_ADMIN\)/s,
  );
});

test("void has an additional superAdmin authorization boundary", () => {
  assert.match(
    routeSource,
    /"\/official-letters\/:id\/void",\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/s,
  );
  assert.match(
    routeSource,
    /"\/official-letters\/:id\/archive",\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/s,
  );
  assert.match(
    routeSource,
    /"\/official-letters\/:id\/unarchive",\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/s,
  );
});

test("L2B exposes draft CRUD, preview, issue, download, archive and void", () => {
  assert.match(routeSource, /route\("\/official-letters"\)/);
  assert.match(routeSource, /:id\/archive/);
  assert.match(routeSource, /:id\/unarchive/);
  assert.match(routeSource, /:id\/void/);
  assert.match(routeSource, /:id\/issue/);
  assert.match(routeSource, /:id\/preview/);
  assert.match(routeSource, /:id\/download/);
  assert.match(
    routeSource,
    /:id\/issue",\s*authorize\(USER_ROLES\.SUPER_ADMIN\)/s,
  );
});

test("request validation rejects unknown payloads before thin controllers", () => {
  assert.match(
    routeSource,
    /validateOfficialLetterRequest\(createOfficialLetterSchema\)/,
  );
  assert.match(
    routeSource,
    /validateOfficialLetterRequest\(updateOfficialLetterSchema\)/,
  );
  assert.doesNotMatch(
    controllerSource,
    /findOne|findById|Counter|createAuditLog/,
  );
});

test("OfficialLetter router is registered under the API boundary", () => {
  assert.match(serverSource, /import OfficialLetterRoute/);
  assert.match(serverSource, /app\.use\("\/api", OfficialLetterRoute\)/);
});

test("list query validation stores converted values without assigning Express 5 req.query", () => {
  const req = {};
  Object.defineProperty(req, "query", { get: () => ({ page: "2" }) });
  let nextCalled = false;
  validateOfficialLetterRequest(
    Joi.object({ page: Joi.number().integer().required() }),
    "query",
  )(
    req,
    {
      status: () => ({
        json: () => assert.fail("unexpected validation error"),
      }),
    },
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, true);
  assert.deepEqual(req.validatedQuery, { page: 2 });
});

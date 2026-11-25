import assert from "node:assert/strict";
import test from "node:test";

import parseFormData from "../../middleware/parseFormData.js";

test("multipart JSON envelope is removed after parsed fields are merged", async () => {
  const req = {
    body: {
      data: JSON.stringify({ nameEn: "Test Hotel", stars: 4 }),
      metadata: "preserved",
    },
    files: {},
  };
  let nextCalled = false;

  await parseFormData()(req, {}, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.body.nameEn, "Test Hotel");
  assert.equal(req.body.stars, 4);
  assert.equal(req.body.metadata, "preserved");
  assert.equal(Object.hasOwn(req.body, "data"), false);
});

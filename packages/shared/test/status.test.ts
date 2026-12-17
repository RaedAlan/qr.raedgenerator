import assert from "node:assert/strict";
import { test } from "node:test";
import { getServiceStatus } from "../src/index.ts";

test("readiness requires the expected API response", async () => {
  const ready = Response.json({ status: "ready" });
  assert.equal(await getServiceStatus(ready), "ready");
  const unavailable = Response.json({ status: "database-unavailable" }, { status: 503 });
  assert.equal(await getServiceStatus(unavailable), "database-unavailable");
});

test("an HTML fallback or proxy error cannot report a healthy database", async () => {
  assert.equal(await getServiceStatus(new Response("<html></html>")), "unreachable");
  const error = Response.json({ status: "ready" }, { status: 502 });
  assert.equal(await getServiceStatus(error), "unreachable");
});

import assert from "node:assert/strict";
import { once } from "node:events";
import { get } from "node:http";
import { configuration } from "../src/config.js";
import { test, type TestContext } from "node:test";
import { healthPath, readinessPath } from "@smart-qr/shared";
import { createApp } from "../src/app.js";

async function startApi(t: TestContext, checkDatabase: () => Promise<void>) {
  const server = createApp(checkDatabase).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

test("readiness succeeds when PostgreSQL responds", async (t) => {
  const url = await startApi(t, async () => {});
  const response = await fetch(url + readinessPath);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready" });
});

test("redirect probe has a fixed target, is host-specific and fails closed", async t => {
  const config = configuration({});
  let available = true;
  const url = await startApi(t, async () => { if (!available) throw Error("private"); });
  const path = "/health/redirect?next=https://other.test";
  const probe = () => new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    get(url + path, { headers: { host: new URL(config.redirectOrigin).host } }, res => {
      res.resume();
      resolve(res);
    }).on("error", reject);
  });
  assert.equal((await fetch(url + path)).status, 404);
  const result = await probe();
  assert.equal(result.statusCode, 302);
  assert.equal(result.headers.location, config.appOrigin + "/status");
  assert.equal(result.headers["cache-control"], "no-store");
  available = false;
  const outage = await probe();
  assert.equal(outage.statusCode, 503);
  assert.equal(outage.headers.location, undefined);
});

test("database errors affect readiness without leaking details or failing liveness", async (t) => {
  const url = await startApi(t, async () => {
    throw new Error("private connection details");
  });
  const response = await fetch(url + readinessPath);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "database-unavailable" });
  const health = await fetch(url + healthPath);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
});

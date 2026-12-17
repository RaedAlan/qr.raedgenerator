import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { checkDatabase, database } from "@smart-qr/database";
import { readinessPath } from "@smart-qr/shared";
import { createApp } from "../src/app.js";

test("the API connects to the migrated test database", async (t) => {
  t.after(() => database.$disconnect());
  const [row] = await database.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  assert.equal(row?.name, "smartqr_test");
  await database.qrCode.findFirst({ select: { link: { select: { owner: true } } } });

  const server = createApp(checkDatabase).listen(0, "127.0.0.1");
  t.after(() => { server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}${readinessPath}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "ready" });
});

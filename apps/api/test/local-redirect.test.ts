import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { localNetwork, localRedirectApp } from "../src/local-redirect.js";
import { configuration } from "../src/config.js";

function fixture(address = "172.20.10.9", prefix = 28) {
  return localNetwork(address, { wifi: [{
    address, cidr: address + "/" + prefix, family: "IPv4", internal: false,
    mac: "00:00:00:00:00:00", netmask: "255.255.255.240",
  }] });
}

test("manual origins require an assigned private interface and same-subnet peers", () => {
  const network = fixture();
  assert.equal(network.origin, "http://172.20.10.9:3001");
  assert.equal(network.accepts("172.20.10.2"), true);
  for (const ip of ["172.20.10.16", "192.168.0.4", "127.0.0.1", "::1", undefined]) {
    assert.equal(network.accepts(ip), false);
  }
  assert.throws(() => localNetwork("192.168.1.12", {}));
  assert.throws(() => fixture("10.0.0.1", 0));
  for (const ip of ["127.0.0.1", "0.0.0.0", "8.8.8.8", "169.254.0.1", "172.32.1.1", "::", "localhost"]) {
    assert.throws(() => fixture(ip));
  }
  for (const mode of ["development", "production"]) {
    assert.throws(() => configuration({ NODE_ENV: mode, REDIRECT_ORIGIN: network.origin }));
  }
});

test("phone listener checks the socket and Host, with no fallback to the dashboard or API", async t => {
  const network = fixture();
  const server = localRedirectApp(network).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const get = (path: string, method = "GET") => fetch(origin + path, {
    method, headers: { "x-forwarded-for": "172.20.10.2", "x-forwarded-host": network.host },
  });
  assert.equal((await get("/")).status, 403);
  // Admit the loopback test client, then exercise host filtering independently.
  network.accepts = ip => ip === "127.0.0.1";
  assert.equal((await get("/")).status, 403);
  network.host = new URL(origin).host;
  assert.equal((await get("/")).status, 200);
  assert.equal((await get("/", "POST")).status, 405);
  for (const path of ["/dashboard", "/api/v1/ready", "/api/v1/auth/session", "/api/v1/qr-codes", "/.local-test/mail/"]) {
    const response = await get(path);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
});

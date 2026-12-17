import assert from "node:assert/strict";
import { test } from "node:test";
import { linkRequests, pagination } from "@smart-qr/shared";
import { configuration } from "../src/config.js";
import { accountMessage, resend } from "../src/modules/auth/mail.js";
import { hashPassword, matches } from "../src/modules/auth/secrets.js";
import { availablePath } from "../src/modules/links/slugs.js";

test("strict HTTP(S) destinations exclude injection, credentials, and redirect-host aliases", () => {
  const { destinationUrl, update, create } = linkRequests("https://go.example.com");
  for (const value of [
    "ftp://target.test", "javascript:alert(1)", "//target.test", "http:///test", "https://",
    "https://x.test/\r\nLocation:evil", "https://x.test/%0D%0aLocation:", "https://x.test/\\a",
    "https://a:b@target.test", "http://GO.EXAMPLE.COM.:8080/x", "https://%67o.example.com/x",
    "https://go.example.com/x", "https://x.test/" + "a".repeat(2048),
  ]) assert.equal(destinationUrl.safeParse(value).success, false, value);
  assert.equal(destinationUrl.parse("http://Target.test?q=a#b"), "http://target.test/?q=a#b");
  assert.equal(create.safeParse({ name: " ", destinationUrl: "https://example.com" }).success, false);
  for (const input of [{}, { status: "ACTIVE" }, { slug: "x" }, { userId: "owner" }]) {
    assert.equal(update.safeParse(input).success, false);
  }
  assert.deepEqual(pagination.parse({}), { page: 1, limit: 20 });
  assert.equal(pagination.safeParse({ page: 0 }).success, false);
  assert.equal(pagination.safeParse({ limit: 101 }).success, false);
});

test("system and malformed paths are excluded", () => {
  for (const value of ["API", "admin", "dashboard", "status", "favicon.ico", "x/y", "a".repeat(65)]) {
    assert.equal(availablePath(value), false);
  }
  assert.ok(availablePath("Ab7-9_y"));
});

test("passwords use salted Argon2id with constant-length digests", async () => {
  const password = "unique test password";
  const first = await hashPassword(password);
  assert.match(first, /^\$argon2id\$v=19\$/);
  assert.notEqual(first, await hashPassword(password));
  assert.ok(await matches(password, first));
  assert.ok(!await matches("wrong password", first));
  assert.ok(!await matches(password, undefined));
});

test("production requires distinct HTTPS hosts and mail credentials", () => {
  const env = { NODE_ENV: "production", APP_ORIGIN: "https://app.test", REDIRECT_ORIGIN: "https://go.test" };
  assert.throws(() => configuration(env), /RESEND/);
  assert.throws(() => configuration({ NODE_ENV: "production" }), /HTTPS/);
  assert.throws(() => configuration({ ...env, REDIRECT_ORIGIN: env.APP_ORIGIN }), /separate/);
});

test("Resend sends each account message to the fixed provider and reports failures", async () => {
  for (const purpose of ["VERIFY", "RESET"] as const) {
    const message = accountMessage("user@example.test", purpose, "https://app.test", "example");
    const mail = resend("test-key", "from@example.test", async (url, options) => {
      assert.equal(url, "https://api.resend.com/emails");
      assert.equal(options?.method, "POST");
      assert.equal(new Headers(options?.headers).get("authorization"), "Bearer test-key");
      assert.deepEqual(JSON.parse(String(options?.body)), { from: "from@example.test", ...message });
      return Response.json({ id: "test" });
    });
    await mail(message);
    const reject = resend("test", "from@example.test", async () => new Response(null, { status: 429 }));
    await assert.rejects(reject(message), /rejected/);
  }
});

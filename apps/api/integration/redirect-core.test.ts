import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { checkDatabase, database } from "@smart-qr/database";
import { createApp } from "../src/app.js";
import { localMailbox } from "../src/modules/auth/mail.js";
import { digest } from "../src/modules/auth/secrets.js";
import { cleanupExpired } from "../src/modules/auth/sessions.js";
import { allocateLink } from "../src/modules/links/slugs.js";
import { VisitBuffer, dateKey, expireHistory, retainedSince, writeCounts } from "../src/modules/analytics/visits.js";

after(() => database.$disconnect());

const password = "test password long enough";
const newPassword = "replacement password";
const auth = "/api/v1/auth";
const links = "/api/v1/links";
const draft = { name: "Example", destinationUrl: "https://first.invalid/path?one=1" };
const address = () => randomUUID() + "@example.test";

function cookie(res: Response) {
  const header = res.headers.get("set-cookie");
  assert.ok(header);
  assert.match(header, /^__Host-smartqr=[\w-]{43}; Path=\/; Expires=.*; HttpOnly; Secure; SameSite=Lax/);
  return header.split(";")[0]!;
}

async function fixture(t: TestContext, visits = new VisitBuffer(), resourceLimit = 10) {
  const inbox = await mkdtemp(join(tmpdir(), "smartqr-mail-"));
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const listener = server.address();
  assert.ok(listener && typeof listener === "object");
  const appOrigin = "http://127.0.0.1:" + listener.port;
  const redirectOrigin = "http://localhost:" + listener.port;
  const mail = localMailbox(inbox);
  let offline = false;
  server.on("request", createApp(checkDatabase, {
    appOrigin, redirectOrigin, resourceLimit, mail: async message => {
      if (offline) throw new Error("sensitive provider error");
      await mail(message);
    },
  }, visits));
  const emails: string[] = [];
  t.after(async () => {
    server.close();
    await rm(inbox, { recursive: true });
    await database.auditLog.deleteMany({ where: { actor: { email: { in: emails } } } });
    await database.qrCode.deleteMany({ where: { link: { owner: { email: { in: emails } } } } });
    await database.link.deleteMany({ where: { owner: { email: { in: emails } } } });
    await database.user.deleteMany({ where: { email: { in: emails } } });
  });

  function request(method: string, path: string, body?: unknown, session = "", headers = {}) {
    return fetch(appOrigin + path, {
      method, headers: {
        origin: appOrigin, "x-smartqr": "1", "content-type": "application/json", cookie: session, ...headers,
      },
      body: JSON.stringify(body), redirect: "manual",
    });
  }

  async function delivered(email: string, path: string) {
    const messages = await readdir(inbox);
    assert.equal(messages.length, 1);
    const file = join(inbox, messages[0]!);
    const message = JSON.parse(await readFile(file, "utf8"));
    await rm(file);
    assert.equal(message.to, email);
    const url = new URL(message.text.split("\n\n")[1]);
    assert.equal(url.origin, appOrigin);
    assert.equal(url.pathname, path);
    assert.equal(url.search, "");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    assert.ok(token);
    const stored = await database.verificationToken.findUniqueOrThrow({ where: { tokenHash: digest(token) } });
    assert.equal(stored.usedAt, null);
    return token;
  }

  async function register(verified = true) {
    const email = address();
    emails.push(email);
    assert.equal((await request("POST", auth + "/register", { email, password })).status, 202);
    const token = await delivered(email, "/verify");
    if (verified) assert.equal((await request("POST", auth + "/verify", { token })).status, 204);
    const session = cookie(await request("POST", auth + "/login", { email, password }));
    const user = await database.user.findUniqueOrThrow({ where: { email } });
    assert.equal(user.role, "USER");
    return { email, token, session, id: user.id };
  }
  return { request, delivered, register, redirectOrigin, emails, setOffline(value: boolean) { offline = value; } };
}

test("a failed QR insert rolls back the backing link and its trigger reservation", async t => {
  const owner = await (await fixture(t)).register();
  const slug = randomUUID();
  // Bypass HTTP validation to force PostgreSQL to reject the JSONB child row.
  await assert.rejects(allocateLink({
    ...draft, userId: owner.id, designConfig: { foreground: "\u0000", background: "#ffffff" },
  }, () => slug), /unsupported Unicode escape|22P05|cannot be converted to text/i);
  assert.equal(await database.link.count({ where: { slug } }), 0);
  assert.equal(await database.slugReservation.count({ where: { slug } }), 0);
});

test("QR and standalone URLs have independent owner-scoped lifecycles", async t => {
  const { request, register } = await fixture(t);
  const qr = "/api/v1/qr-codes";
  const { session } = await register();
  const other = await register(false);
  assert.equal((await request("POST", qr, draft)).status, 401);
  assert.equal((await request("POST", qr, draft, other.session)).status, 403);
  assert.equal((await request("POST", qr, { ...draft, designConfig: { image: "data:" } }, session)).status, 400);
  const created = await request("POST", qr, draft, session);
  assert.equal(created.status, 201);
  const code = await created.json();
  const path = qr + "/" + code.id;
  const backing = links + "/" + code.linkId;
  const standalone = await (await request("POST", links, draft, session)).json();
  assert.notEqual(standalone.publicUrl, code.publicUrl);
  for (const method of ["GET", "PATCH", "DELETE"]) {
    const body = method === "PATCH" ? { name: "Changed" } : undefined;
    assert.equal((await request(method, path, body, other.session)).status, 404);
    assert.equal((await request(method, backing, body, session)).status, 404);
    assert.equal((await request(method, qr + "/" + standalone.id, body, session)).status, 404);
  }
  const get = async (url: string, cookie = session) => (await request("GET", url, undefined, cookie)).json();
  assert.deepEqual((await get(qr, other.session)).items, []);
  assert.deepEqual(await get("/api/v1/overview", other.session), { links: 0, qrCodes: 0, limit: 10, recent: [] });
  const overview = await get("/api/v1/overview");
  assert.equal(overview.links, 1);
  assert.equal(overview.qrCodes, 1);
  assert.equal(overview.recent.length, 2);
  assert.equal((await get(links)).items.length, 1);
  assert.equal((await get(qr + "?q=%25")).items.length, 0);
  assert.equal((await get(qr + "?q=FIRST&status=ACTIVE")).items.length, 1);
  assert.equal((await request("PATCH", path, { slug: "other" }, session)).status, 400);
  const designConfig = { foreground: "#123456", background: "#FFFFFF" };
  const destinationUrl = "https://next.invalid/";
  const update = await request("PATCH", path, { name: "New", destinationUrl, designConfig }, session);
  assert.equal(update.status, 200);
  assert.deepEqual((await get(path)).designConfig, designConfig);
  assert.equal((await get(path)).publicUrl, code.publicUrl);
  const visit = () => fetch(code.publicUrl, { redirect: "manual" });
  assert.equal((await visit()).headers.get("location"), destinationUrl);
  assert.equal((await request("PATCH", path, { status: "DISABLED" }, session)).status, 200);
  assert.equal((await visit()).status, 410);
  assert.equal((await get(qr + "?status=DISABLED")).items[0].name, "New");
  assert.equal((await request("DELETE", path, undefined, session)).status, 204);
  assert.equal((await visit()).status, 404);
  assert.equal((await request("GET", path, undefined, session)).status, 404);
  assert.equal(await database.slugReservation.count({ where: { slug: code.slug } }), 1);
  assert.equal((await fetch(standalone.publicUrl, { redirect: "manual" })).status, 302);
});

test("verification and reset delivery, expiry, resends, races, session rotation and revocation", async t => {
  const { register, delivered, request } = await fixture(t);
  const { email, token, session, id } = await register(false);
  const post = (path: string, body: unknown, sid?: string) => request("POST", auth + path, body, sid);
  const who = (sid: string) => request("GET", auth + "/session", undefined, sid);
  const expire = (value: string) => database.verificationToken.update({
    where: { tokenHash: digest(value) }, data: { expiresAt: new Date(0) },
  });
  assert.equal((await request("POST", links, draft, session)).status, 403);
  assert.equal((await post("/password-reset/confirm", { token, password })).status, 400);
  await expire(token);
  assert.equal((await post("/verify", { token })).status, 400);
  async function resend(path: string) {
    assert.equal((await post(path, { email })).status, 202);
    return delivered(email, path === "/verify/resend" ? "/verify" : path);
  }
  const stale = await resend("/verify/resend");
  const fresh = await resend("/verify/resend");
  assert.equal((await post("/verify", { token: stale })).status, 400);
  const verify = () => post("/verify", { token: fresh });
  assert.deepEqual((await Promise.all([verify(), verify()])).map(r => r.status).sort(), [204, 400]);
  assert.ok((await (await who(session)).json()).verifiedAt);

  const rotated = cookie(await post("/session/rotate", {}, session));
  assert.notEqual(session, rotated);
  assert.equal((await who(session)).status, 401);
  const replacement = cookie(await post("/login", { email, password }, rotated));
  assert.equal((await who(rotated)).status, 401);
  const second = cookie(await post("/login", { email, password }));
  assert.equal((await who(replacement)).status, 200);
  assert.equal((await who(second)).status, 200);

  const confirm = (value: string) => post("/password-reset/confirm", { token: value, password: newPassword });
  const old = await resend("/password-reset");
  await expire(old);
  assert.equal((await confirm(old)).status, 400);
  const superseded = await resend("/password-reset");
  const current = await resend("/password-reset");
  assert.equal((await confirm(superseded)).status, 400);
  assert.equal((await post("/verify", { token: current })).status, 400);
  const race = await Promise.all([confirm(current), confirm(current)]);
  assert.deepEqual(race.map(r => r.status).sort(), [204, 400]);
  assert.equal((await who(second)).status, 401);
  assert.equal((await who(replacement)).status, 401);
  assert.equal((await post("/login", { email, password })).status, 401);
  const login = () => post("/login", { email, password: newPassword });
  const active = cookie(await login());
  assert.equal((await post("/logout", {}, active)).status, 204);
  assert.equal((await who(active)).status, 401);
  const expired = cookie(await login());
  await database.session.updateMany({ where: { userId: id }, data: { expiresAt: new Date(0) } });
  assert.equal((await who(expired)).status, 401);
  assert.equal((await post("/session/rotate", {}, expired)).status, 401);
  await expire(current);
  await cleanupExpired();
  assert.equal(await database.session.count({ where: { userId: id } }), 0);
  assert.equal(await database.verificationToken.count({ where: { userId: id } }), 1);
});

test("failed mail can be retried without disclosing secrets or leaving a valid token", async t => {
  const { request, delivered, emails, setOffline } = await fixture(t);
  const email = address();
  emails.push(email);
  setOffline(true);
  const res = await request("POST", auth + "/register", { email, password });
  assert.equal(res.status, 503);
  assert.doesNotMatch(await res.text(), /sensitive/);
  assert.equal(await database.verificationToken.count({ where: { user: { email } } }), 0);
  setOffline(false);
  assert.equal((await request("POST", auth + "/verify/resend", { email })).status, 202);
  await delivered(email, "/verify");
});

test("owner CRUD, CSRF, isolation and anonymous uncached redirects across an edit", async t => {
  const { register, request, redirectOrigin } = await fixture(t);
  const owner = await register();
  const other = await register();
  const visit = (url: string) => fetch(url, { redirect: "manual" });
  assert.equal((await request("GET", links)).status, 401);
  assert.equal((await request("POST", links, draft, owner.session, { origin: "https://evil.test" })).status, 403);
  assert.equal((await request("POST", auth + "/logout", {}, owner.session, { "x-smartqr": "" })).status, 403);
  assert.equal((await visit(redirectOrigin + auth + "/session")).status, 404);
  assert.equal((await visit(redirectOrigin + "/admin")).status, 404);
  for (const destinationUrl of ["javascript:alert(1)", redirectOrigin + "/same", "https://x.test/%0a"]) {
    const res = await request("POST", links, { ...draft, destinationUrl }, owner.session);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, "INVALID_REQUEST");
  }
  const create = async () => {
    const res = await request("POST", links, draft, owner.session);
    assert.equal(res.status, 201);
    return res.json();
  };
  const first = await create();
  const path = links + "/" + first.id;
  assert.equal(first.publicUrl, redirectOrigin + "/" + first.slug);
  assert.equal((await request("GET", "/" + first.slug)).status, 404);
  assert.equal((await request("GET", path, undefined, owner.session)).status, 200);
  for (const method of ["GET", "PATCH", "DELETE"]) {
    const res = await request(method, path, method === "PATCH" ? { status: "DISABLED" } : undefined, other.session);
    assert.equal(res.status, 404);
  }
  assert.deepEqual((await (await request("GET", links, undefined, other.session)).json()).items, []);
  await create();
  const list = async (page: number) =>
    (await request("GET", links + "?limit=1&page=" + page, undefined, owner.session)).json();
  const a = await list(1);
  const b = await list(2);
  assert.equal(a.hasMore, true);
  assert.equal(b.hasMore, false);
  assert.notEqual(a.items[0].id, b.items[0].id);
  assert.equal((await request("PATCH", path, { slug: "new" }, owner.session)).status, 400);
  async function checkRedirect(destination: string) {
    const res = await visit(first.publicUrl);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), destination);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(await res.text(), "");
  }
  await checkRedirect(draft.destinationUrl);
  const edited = { name: "New name", destinationUrl: "https://second.invalid/new#part" };
  const update = await request("PATCH", path, edited, owner.session);
  assert.equal(update.status, 200);
  const updated = await update.json();
  assert.equal(updated.name, edited.name);
  assert.equal(updated.publicUrl, first.publicUrl);
  await checkRedirect(edited.destinationUrl);
  assert.equal((await request("PATCH", path, { status: "DISABLED" }, owner.session)).status, 200);
  const disabled = await visit(first.publicUrl);
  assert.equal(disabled.status, 410);
  assert.equal(disabled.headers.get("location"), null);
  assert.doesNotMatch(await disabled.text(), /second.invalid|New name/);
  const reuse = () => allocateLink({ ...draft, userId: other.id }, () => first.slug);
  assert.equal(await reuse(), null);
  assert.equal((await request("DELETE", path, undefined, owner.session)).status, 204);
  assert.equal((await visit(first.publicUrl)).status, 404);
  assert.equal((await request("GET", path, undefined, owner.session)).status, 404);
  await database.link.deleteMany({ where: { userId: owner.id } });
  await database.user.delete({ where: { id: owner.id } });
  assert.equal(await reuse(), null);
  assert.ok(await database.slugReservation.findUnique({ where: { slug: first.slug } }));
});

test("simultaneous allocations skip reserved routes and retry unique conflicts including retirement", async t => {
  const { register } = await fixture(t);
  const { id: userId } = await register();
  const common = randomUUID();
  function allocate() {
    const candidates = ["API", common, randomUUID()];
    return allocateLink({ ...draft, userId }, () => candidates.shift()!);
  }
  const [a, b] = await Promise.all([allocate(), allocate()]);
  assert.ok(a && b);
  assert.notEqual(a.slug, b.slug);
  assert.ok([a.slug, b.slug].includes(common));
  assert.ok(![a.slug, b.slug].includes("API"));
  await assert.rejects(database.link.update({ where: { id: a.id }, data: { slug: randomUUID() } }));
  await database.link.update({ where: { id: a.id }, data: { status: "RETIRED" } });
  assert.equal(await allocateLink({ ...draft, userId }, () => a.slug), null);
  await assert.rejects(database.link.update({ where: { id: a.id }, data: { status: "ACTIVE" } }));
});

const qr = "/api/v1/qr-codes";
const operator = "/api/v1/operator";
const reports = "/api/v1/abuse-reports";
const account = "/api/v1/account";
const visit = (url: string, method = "GET") => fetch(url, { method, redirect: "manual" });

test("campaign burst, atomic daily increments, owner scope and UTC retention", async t => {
  const visits = new VisitBuffer();
  const { request, register } = await fixture(t, visits);
  const owner = await register();
  const other = await register();
  const code = await (await request("POST", qr, draft, owner.session)).json();
  const path = "/api/v1/analytics/" + code.linkId;
  assert.equal((await request("GET", path)).status, 401);
  assert.equal((await request("GET", path, undefined, other.session)).status, 404);
  assert.equal((await visit(code.publicUrl, "HEAD")).status, 302);
  const responses = await Promise.all(Array.from({ length: 100 }, () => visit(code.publicUrl)));
  assert.ok(responses.every(r => r.status === 302));
  assert.equal(visits.metrics().pending, 100);
  const now = new Date();
  const first = retainedSince(now);
  const old = new Date(first.getTime() - 1);
  const midnight = new Date(Date.parse(dateKey(now)));
  visits.record(code.linkId, new Date(midnight.getTime() - 1));
  visits.record(code.linkId, midnight);
  visits.record(code.linkId, first);
  visits.record(code.linkId, old);
  await Promise.all([visits.flush(), ...Array.from({ length: 12 }, () =>
    writeCounts([{ linkId: code.linkId, date: dateKey(now), visits: 5 }]))]);
  const result = await (await request("GET", path, undefined, owner.session)).json();
  assert.deepEqual(result, {
    from: dateKey(first), to: dateKey(now), timeZone: "UTC", total: 163,
    daily: [
      { date: dateKey(now), visits: 161 },
      { date: dateKey(new Date(midnight.getTime() - 1)), visits: 1 },
      { date: dateKey(first), visits: 1 },
    ],
  });
  const where = { linkId: code.linkId };
  assert.equal(await database.dailyStat.count({ where }), 4);
  await expireHistory(now);
  assert.equal(await database.dailyStat.count({ where }), 3);
});

test("stalled and failed writes never gate redirects, losses are visible only to operators", async t => {
  const write = Promise.withResolvers<void>();
  const visits = new VisitBuffer(() => write.promise, 2);
  const { request, register } = await fixture(t, visits);
  const owner = await register();
  const op = await register();
  await database.user.update({ where: { id: op.id }, data: { role: "OPERATOR" } });
  const link = await (await request("POST", links, draft, owner.session)).json();
  const metrics = operator + "/metrics";
  assert.equal((await request("GET", metrics, undefined, owner.session)).status, 403);
  assert.equal((await visit(link.publicUrl)).status, 302);
  const saving = visits.flush();
  for (let i = 0; i < 2; i++) {
    const response = await visit(link.publicUrl);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), draft.destinationUrl);
  }
  assert.equal(visits.metrics().droppedEvents, 1);
  write.reject(new Error("storage offline"));
  await saving;
  await visits.flush();
  assert.deepEqual(await (await request("GET", metrics, undefined, op.session)).json(),
    { pending: 0, failedWrites: 2, droppedEvents: 3 });
  assert.equal((await visit(link.publicUrl)).status, 302);
});

test("concurrent QR and link creations share one quota, existing links remain editable", async t => {
  const { register, request } = await fixture(t, new VisitBuffer(), 2);
  const { session } = await register();
  const link = await (await request("POST", links, draft, session)).json();
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => request("POST", i % 2 ? qr : links, draft, session)));
  assert.equal(results.filter(r => r.status === 201).length, 1);
  assert.equal(results.filter(r => r.status === 409).length, 7);
  const summary = await (await request("GET", "/api/v1/overview", undefined, session)).json();
  assert.equal(summary.links + summary.qrCodes, 2);
  assert.equal(summary.limit, 2);
  const destinationUrl = "https://updated.example/";
  const path = links + "/" + link.id;
  assert.equal((await request("PATCH", path, { destinationUrl }, session)).status, 200);
  const response = await visit(link.publicUrl);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), destinationUrl);
  assert.equal((await request("PATCH", path, { status: "DISABLED" }, session)).status, 200);
  assert.equal((await request("POST", qr, draft, session)).status, 409);
  assert.equal((await request("DELETE", path, undefined, session)).status, 204);
  assert.equal((await request("POST", qr, draft, session)).status, 201);
});

test("rate limits are shared across concurrent requests and ignore untrusted forwarded addresses", async t => {
  const { request, register } = await fixture(t);
  const { session } = await register();
  for (const [path, count] of [
    [auth + "/register", 9], [auth + "/login", 19], [auth + "/password-reset", 10], [reports, 10], [links, 30],
  ] as const) {
    const responses = await Promise.all(Array.from({ length: count + 2 }, (_, i) =>
      request("POST", path === links && i % 2 ? qr : path, {}, session, { "x-forwarded-for": "192.0.2." + i })));
    assert.equal(responses.filter(r => r.status === 400).length, count, path);
    assert.equal(responses.filter(r => r.status === 429 && r.headers.get("retry-after")).length, 2, path);
  }
});

test("operator-only review and restoration, owner edit isolation and audit expiry", async t => {
  const { register, request } = await fixture(t);
  const owner = await register();
  const op = await register();
  const code = await (await request("POST", qr, draft, owner.session)).json();
  const path = qr + "/" + code.id;
  const report = { publicUrl: code.publicUrl, reason: "Phishing" };
  assert.equal((await request("POST", reports, { ...report, publicUrl: draft.destinationUrl })).status, 400);
  assert.equal((await request("POST", reports, report)).status, 202);
  assert.equal((await request("POST", reports, report, owner.session)).status, 202);
  const queue = operator + "/reports";
  const audit = operator + "/audit";
  for (const endpoint of [queue, audit]) {
    assert.equal((await request("GET", endpoint)).status, 401);
    assert.equal((await request("GET", endpoint, undefined, owner.session)).status, 403);
  }
  await database.user.update({ where: { id: op.id }, data: { role: "OPERATOR" } });
  const current = async () => (await (await request("GET", queue, undefined, op.session)).json()).items
    .find((item: { id: string }) => item.id === code.linkId);
  const act = async (action: string, session = op.session, item?: { updatedAt: string }) =>
    (await request("POST", operator + "/links/" + code.linkId,
      { action, updatedAt: (item ?? await current()).updatedAt }, session)).status;
  const stale = await current();
  assert.equal(stale.reports.length, 2);
  assert.equal((await request("PATCH", path, { name: "renamed" }, owner.session)).status, 200);
  assert.equal(await act("QUARANTINE", op.session, stale), 409);
  assert.equal(await act("QUARANTINE"), 204);
  assert.equal((await visit(code.publicUrl)).status, 410);
  assert.equal(await act("RESTORE", owner.session), 403);
  assert.equal((await request("PATCH", path, { destinationUrl: "https://edited.test/" }, owner.session)).status, 404);
  assert.equal((await request("PATCH", path, { moderation: "CLEAR" }, owner.session)).status, 400);
  assert.equal(await act("DISABLE"), 204);
  assert.equal((await visit(code.publicUrl)).status, 410);
  assert.equal(await act("RESTORE"), 204);
  assert.equal((await visit(code.publicUrl)).headers.get("location"), draft.destinationUrl);
  assert.equal(await current(), undefined);
  assert.equal(await database.abuseReport.count({ where: { linkId: code.linkId, resolution: "QUARANTINE" } }), 2);
  const logs = await (await request("GET", audit, undefined, op.session)).json();
  const actions: { resourceId: string; action: string }[] = logs.items;
  assert.deepEqual(actions.filter(log => log.resourceId === code.linkId).map(log => log.action),
    ["RESTORE", "DISABLE", "QUARANTINE"]);
  const where = { resourceId: code.linkId };
  await database.auditLog.updateMany({ where, data: { createdAt: new Date(0) } });
  await database.abuseReport.updateMany({ where: { linkId: code.linkId }, data: { resolvedAt: new Date(0) } });
  await expireHistory();
  assert.equal(await database.auditLog.count({ where }), 0);
  assert.equal(await database.abuseReport.count({ where: { linkId: code.linkId } }), 0);
});

test("operator restrictions cannot override an owner's disable or be cleared by an owner with a role", async t => {
  const { register, request } = await fixture(t);
  const owner = await register();
  const op = await register();
  const link = await (await request("POST", links, draft, owner.session)).json();
  const path = links + "/" + link.id;
  const act = async (action: string, session: string) => {
    const item = await (await request("GET", path, undefined, owner.session)).json();
    return (await request("POST", operator + "/links/" + link.id, { action, updatedAt: item.updatedAt }, session)).status;
  };
  const report = { publicUrl: link.publicUrl, reason: "Spam" };
  await request("POST", reports, report);
  await database.user.updateMany({ where: { id: { in: [owner.id, op.id] } }, data: { role: "OPERATOR" } });
  assert.equal(await act("DISMISS", op.session), 204);
  assert.equal((await visit(link.publicUrl)).status, 302);
  assert.equal((await request("PATCH", path, { status: "DISABLED" }, owner.session)).status, 200);
  await request("POST", reports, report);
  assert.equal(await act("QUARANTINE", op.session), 204);
  assert.equal(await act("RESTORE", owner.session), 409);
  assert.equal((await request("PATCH", path, { name: "attempt" }, owner.session)).status, 404);
  assert.equal(await act("RESTORE", op.session), 204);
  assert.equal((await visit(link.publicUrl)).status, 410);
  await database.user.update({ where: { id: op.id }, data: { role: "USER" } });
  assert.equal((await request("GET", operator + "/reports", undefined, op.session)).status, 403);
});

test("account settings, scoped export, session revocation and irreversible slug retirement", async t => {
  const { register, request } = await fixture(t);
  const { email, id, session } = await register();
  const other = await register();
  const code = await (await request("POST", qr, draft, session)).json();
  const link = await (await request("POST", links, draft, session)).json();
  const theirs = await (await request("POST", links, draft, other.session)).json();
  const download = account + "/export";
  assert.equal((await request("GET", download)).status, 401);
  const res = await request("GET", download, undefined, session);
  assert.match(res.headers.get("content-disposition")!, /attachment/);
  const exported = await res.json();
  assert.deepEqual(exported.resources, [code, link]);
  assert.equal((await request("PATCH", account, { role: "OPERATOR" }, session)).status, 400);
  assert.equal((await request("PATCH", account, { displayName: "Alice" }, session)).status, 204);
  assert.equal((await request("POST", account + "/password", { currentPassword: password, newPassword }, session)).status, 204);
  assert.equal((await request("GET", download, undefined, session)).status, 401);
  const login = async () => cookie(await request("POST", auth + "/login", { email, password: newPassword }));
  const first = await login();
  const second = await login();
  const body = { confirmation: "DELETE", currentPassword: newPassword };
  assert.equal((await request("DELETE", account, { ...body, confirmation: "" }, first)).status, 400);
  assert.equal((await request("DELETE", account, { ...body, currentPassword: password }, first)).status, 403);
  assert.equal((await request("DELETE", account, body, first)).status, 204);
  assert.equal((await request("GET", download, undefined, second)).status, 401);
  assert.equal(await database.user.findUnique({ where: { id } }), null);
  for (const item of [code, link]) {
    assert.equal((await visit(item.publicUrl)).status, 404);
    assert.equal(await allocateLink({ ...draft, userId: other.id }, () => item.slug), null);
  }
  assert.equal((await visit(theirs.publicUrl)).status, 302);
});

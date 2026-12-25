import { request } from "node:https";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const { APP_HOST: app, REDIRECT_HOST: go, HTTPS_PORT, TLS_DIR, INDEXABLE } = process.env;
const open = INDEXABLE === "true";
function get(host, path, status, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request({ hostname:"127.0.0.1", port:Number(HTTPS_PORT), path, method,
      headers:{ Host:host }, servername:host,
      ca: host === app && process.env.APP_TLS_DIR ? undefined : readFileSync(TLS_DIR + "/fullchain.pem"), timeout:5000 }, res => {
      let body = "";
      res.on("data", chunk => body += chunk).on("end", () => {
        try {
          assert.equal(res.statusCode, status, path);
          assert.ok(res.headers["strict-transport-security"]);
          assert.match(res.headers["content-security-policy"], /frame-ancestors 'none'/);
          if (host === go || !open || /^\/(api|dashboard|login|verify|password-reset|status)/.test(path))
            assert.match(res.headers["x-robots-tag"], /noindex/);
          resolve({body, headers:res.headers});
        } catch (err) { reject(err); }
      });
    });
    req.on("error", reject).on("timeout", () => req.destroy(Error("timeout"))).end();
  });
}
for (const path of ["/", "/features", "/help"]) {
  const {body, headers} = await get(app,path,200);
  assert.ok(body.includes('<link rel="canonical" href="https://' + app + path + '">'));
  assert.ok(body.includes("<h1>") && body.includes('name="description"'));
  assert.ok(body.includes('property="og:url" content="https://' + app + path + '"'));
  assert.ok(body.includes('property="og:title" content="' + body.match(/<title>(.*?)<\/title>/)[1] + '"'));
  if (open) assert.equal(headers["x-robots-tag"], undefined);
  const asset = body.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  assert.match((await get(app,asset,200)).headers["cache-control"], /immutable/);
}
for (const path of ["/login","/verify","/password-reset","/dashboard","/status","/api/v1/ready"]) await get(app,path,200);
await get(app,"/api/v1/account/export",401);
await get(app,"/api/v1/links",403,"POST");
await get(app,"/not-a-page",404);
await get(go,"/api/v1/ready",404);
await get(go,"/dashboard",404);
await get(app,"/health/redirect",404);
const probe = await get(go,"/health/redirect",302);
assert.equal(probe.headers.location, "https://" + app + "/status");
assert.equal(probe.headers["cache-control"], "no-store");
const robots = (await get(app,"/robots.txt",200)).body;
assert.equal(robots.includes("Disallow: /"), !open);
const sitemap = await get(app,"/sitemap.xml",open ? 200 : 404);
if (open) assert.equal(sitemap.body.match(/<loc>/g)?.length,3);
if (process.argv.includes("--fixtures")) {
  const res = await get(go,"/bench_1",302);
  assert.equal(res.headers.location,"https://example.test/1");
  assert.equal(res.headers["cache-control"],"no-store");
  await get(go,"/retired_sample",404);
}
console.log("HTTPS, metadata, isolation, security and routing checks passed");

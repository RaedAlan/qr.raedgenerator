import { chromium } from "playwright";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const app = "https://" + process.env.APP_HOST;
const go = "https://" + process.env.REDIRECT_HOST;
async function probe(url, status) {
  const response = await fetch(url, {redirect: "manual", signal: AbortSignal.timeout(8000)});
  assert.equal(response.status, status, new URL(url).pathname);
  return response;
}
if (process.argv.includes("--public")) {
  assert.equal(app, "https://smart-qr.raed-alnen.com");
  assert.equal(go, "https://qr.raed-alnen.com");
  const pages = ["/", "/features", "/help"];
  const robots = await (await probe(app + "/robots.txt", 200)).text();
  assert.equal(robots.trim(), "User-agent: *\nAllow: /\nSitemap: " + app + "/sitemap.xml");
  const xml = await (await probe(app + "/sitemap.xml", 200)).text();
  assert.equal(xml, '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    pages.map(path => "<url><loc>" + app + path + "</loc></url>").join("") + "</urlset>");
  for (const path of pages) {
    const res = await probe(app + path, 200);
    assert.equal(res.headers.get("x-robots-tag"), null);
    const html = await res.text();
    assert.doesNotMatch(html, /noindex/i);
    assert.ok(html.includes('<link rel="canonical" href="' + app + path + '">'));
    assert.ok(html.includes('<meta property="og:url" content="' + app + path + '">'));
    assert.match(html, /<h1>.+?<\/h1>/);
    assert.ok(html.replace(/<[^>]+>/g, "").trim().length > 150);
  }
  for (const path of ["/login","/register","/verify","/resend","/password-reset","/dashboard","/api/v1/ready","/help?q=test","/admin"]) {
    const res = await probe(app + path, path === "/admin" ? 404 : 200);
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
  }
} else {
  await probe(app + "/", 200);
}
assert.equal((await (await probe(app + "/api/v1/ready", 200)).json()).status, "ready");
const redirect = await probe(go + "/health/redirect", 302);
assert.match(redirect.headers.get("x-robots-tag"), /noindex/);
assert.equal(redirect.headers.get("location"), app + "/status");
assert.equal(redirect.headers.get("cache-control"), "no-store");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(app, {waitUntil:"domcontentloaded"});
  const url = "https://example.test/health";
  await page.getByLabel("Destination URL", {exact:true}).fill(url);
  const download = page.waitForEvent("download");
  await page.getByRole("button", {name:"Download PNG", exact:true}).click();
  const bytes = await readFile(await (await download).path());
  const decoder = await browser.newPage();
  await decoder.addScriptTag({path:createRequire(import.meta.url).resolve("jsqr")});
  const decoded = await decoder.evaluate(async data => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return window.jsQR(ctx.getImageData(0,0,img.width,img.height).data,img.width,img.height)?.data;
  }, bytes.toString("base64"));
  assert.equal(decoded, url);
  await page.goto(app + "/status", {waitUntil:"domcontentloaded"});
  await page.locator('[role="status"][data-service-status="ready"]').waitFor();
  console.log("Public TLS, readiness, redirect and static QR decode passed");
} finally {
  await browser.close();
}

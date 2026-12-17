import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";

const host = process.env.APP_HOST || "staging-qr.example.invalid";
assert.match(host,/^[a-z0-9.-]+$/);
const tunnel = spawn("ssh", ["-N", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
  "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=8", "-L", "127.0.0.1:19445:127.0.0.1:18443", "server"],
  {stdio:"inherit",windowsHide:true});
let browser;
try {
  browser = await chromium.launch({args:["--no-proxy-server","--host-resolver-rules=MAP " + host + ":443 127.0.0.1:19445"]});
  const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true});
  await page.route("**/*", route => new URL(route.request().url()).hostname === host ? route.continue() : route.abort());
  const base = "https://" + host;
  for (let i=0; i<10; i++) {
    await sleep(1000);
    assert.equal(tunnel.exitCode, null);
    try {
      const res = await page.goto(base + "/status",{timeout:8000});
      assert.equal(res.status(),200);
      assert.match(res.headers()["x-robots-tag"],/noindex/);
      break;
    } catch(e) { if (i === 9) throw e; }
  }
  await page.getByText("API and database connected").waitFor({timeout:10000});
  await page.goto(base,{waitUntil:"networkidle"});
  const requests = [];
  page.on("request",r => { if (/^https?:/.test(r.url())) requests.push(r.method()); });
  const target = "https://example.test/" + randomUUID();
  await page.locator('input[type="url"]').fill(target,{timeout:5000});
  for (const format of ["PNG","SVG"]) {
    await page.getByRole("radio",{name:new RegExp(format)}).check({timeout:5000});
    const downloading = page.waitForEvent("download",{timeout:8000});
    await page.getByRole("button",{name:"Download "+format}).click({timeout:5000});
    const download = await downloading;
    assert.equal(await download.failure(),null);
    assert.equal(download.suggestedFilename(),"smart-qr." + format.toLowerCase());
  }
  await sleep(300);
  assert.deepEqual(requests,[]);
  console.log("Trusted staging HTTPS, readiness, noindex and both private static downloads passed");
} finally {
  await browser?.close();
  tunnel.kill();
}

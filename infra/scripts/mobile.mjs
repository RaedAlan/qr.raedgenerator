// Local synthetic lab check only, on a loopback-only test certificate.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const port = Number(process.argv[2] || 19443);
assert.ok([19443,19444].includes(port));
const browser = await chromium.launch({ args:["--no-proxy-server","--host-resolver-rules=MAP app.test:443 127.0.0.1:" + port] });
try {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,ignoreHTTPSErrors:true});
  await page.route("**/*", r => new URL(r.request().url()).hostname === "app.test" ? r.continue() : r.abort());
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (/violates.*security policy/i.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(() => {
    window.lab = {lcp:0,cls:0};
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) window.lab.lcp = e.startTime;
    }).observe({type:"largest-contentful-paint", buffered:true});
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.lab.cls += e.value;
    }).observe({type:"layout-shift", buffered:true});
  });
  for (const path of ["/","/features","/help"]) {
    await page.goto("https://app.test" + path, {waitUntil:"networkidle"});
    await page.waitForFunction(() => window.lab.lcp > 0, undefined, {timeout:5000}).catch(() => {});
    assert.equal(await page.locator("h1").count(),1);
    const stats = await page.evaluate(() => ({...window.lab, overflow:document.body.scrollWidth > innerWidth,
      titles:document.querySelectorAll("title:not(svg title)").length}));
    console.log(path, stats.lcp ? stats : {...stats,lcp:"not observed"});
    assert.equal(stats.overflow,false);
    assert.equal(stats.titles,1);
    if (path === "/") {
      const download = page.waitForEvent("download");
      await page.getByRole("button",{name:"Download PNG"}).click();
      assert.equal(await (await download).failure(),null);
    }
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }

// Run on the loopback candidate only. Seed synthetic rows separately.
import { request, Agent } from "node:https";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { cpus, totalmem } from "node:os";
import assert from "node:assert/strict";

const { REDIRECT_HOST, APP_HOST, HTTPS_PORT, TLS_DIR } = process.env;
const ca = readFileSync(TLS_DIR + "/fullchain.pem");
const agent = new Agent({ keepAlive: true, maxSockets: 32 });
function get(host, path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: Number(HTTPS_PORT), servername: host, ca,
      path, headers: { Host: host }, agent, timeout: 5000 }, res => {
      res.resume();
      res.on("end", () => resolve(res));
    });
    req.on("error", reject).on("timeout", () => req.destroy(new Error("timeout"))).end();
  });
}

async function phase(rate, seconds) {
  let errors = 0;
  const times = [], pending = [];
  const start = performance.now();
  for (let i = 0; i < rate * seconds; i++) {
    const wait = start + i * 1000 / rate - performance.now();
    if (wait > 0) await delay(wait);
    const id = 1 + (i * 7919 % 10000);
    const begin = performance.now();
    pending.push(get(REDIRECT_HOST, "/bench_" + id).then(res => {
      if (res.statusCode !== 302 || res.headers.location !== "https://example.test/" + id ||
          res.headers["cache-control"] !== "no-store") throw Error("incorrect response");
      times.push(performance.now() - begin);
    }).catch(() => errors++));
  }
  await Promise.all(pending);
  times.sort((a,b) => a-b);
  const p95 = times[Math.ceil(times.length * .95) - 1];
  const elapsed = (performance.now() - start) / 1000;
  console.log({ rate, seconds, elapsed, successes: times.length, errors, p95, boundary: "client HTTPS through response end" });
  if (!(p95 < 100 && errors / pending.length < .001 && elapsed < seconds * 1.05)) process.exitCode = 1;
}
assert.equal((await get(APP_HOST, "/api/v1/ready")).statusCode, 200);
console.log(new Date().toISOString(), cpus()[0].model, cpus().length, totalmem(), "no dashboard traffic");
await phase(20, process.argv.includes("--quick") ? 5 : 600);
await phase(100, 5);
agent.destroy();

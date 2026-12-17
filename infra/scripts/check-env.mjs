import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { isIPv4 } from "node:net";
import { spawnSync } from "node:child_process";
import { checkInputs, checkPorts } from "./release-ports.mjs";
import assert from "node:assert/strict";
const env = parseEnv(readFileSync(process.argv[2], "utf8"));
const mode = process.argv[3];
assert.ok(["local","stage","prod"].includes(mode));
if (mode === "prod") checkInputs(env, process.env, process.argv[2]);
for (const name of ["APP_HOST","REDIRECT_HOST"]) {
  assert.ok(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(env[name]), name);
}
assert.ok(env.APP_HOST !== env.REDIRECT_HOST);
for (const name of ["DB_PASSWORD","API_PASSWORD"]) assert.ok(/^[\da-f]{64}$/.test(env[name]), name);
assert.ok(env.DB_PASSWORD !== env.API_PASSWORD);
assert.ok(/^re_[\w-]{16,}$/.test(env.RESEND_API_KEY));
assert.ok(/^[\w.+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(env.MAIL_FROM));
assert.ok(/^[\w.-]+$/.test(env.RELEASE));
assert.ok(Number.isSafeInteger(+env.HTTPS_PORT) && +env.HTTPS_PORT > 1024 && +env.HTTPS_PORT < 65536);
assert.ok(env.INDEXABLE === "false" || (mode === "prod" && env.INDEXABLE === "true" && process.env.LAUNCH_APPROVED === "yes"));
if (env.PUBLIC_IPV4 || env.PUBLIC_HTTPS_PORT) {
  assert.equal(mode, "prod");
  assert.equal(env.INDEXABLE, "true");
  assert.equal(env.PUBLIC_HTTPS_PORT ?? "443", "443");
  assert.ok(isIPv4(env.PUBLIC_IPV4) && !/^(0|127)\./.test(env.PUBLIC_IPV4)
    && Number(env.PUBLIC_IPV4.split(".")[0]) < 224);
  assert.equal(env.PUBLIC_IPV4, process.env.APPROVED_IPV4);
  const policy = readFileSync(new URL("../../apps/web/src/Information.tsx", import.meta.url), "utf8");
  assert.ok(!policy.includes("Draft for review before launch"), "Public policy is still a draft");
  assert.ok(policy.includes("mailto:"), "A monitored support contact is required");
}
for (const [host, dir] of [[env.APP_HOST, env.APP_TLS_DIR || env.TLS_DIR],[env.REDIRECT_HOST, env.TLS_DIR]]) {
  const cert = new X509Certificate(readFileSync(dir + "/fullchain.pem"));
  assert.ok(cert.checkHost(host));
  assert.ok(Date.parse(cert.validFrom) <= Date.now() && Date.parse(cert.validTo) > Date.now() + 86400000);
  assert.ok(cert.checkPrivateKey(createPrivateKey(readFileSync(dir + "/privkey.pem"))));
}
if (mode === "prod") {
  const result = process.argv[4] === "--private-compose-stdin"
    ? { status: env.INDEXABLE === "false" ? 0 : 1, stdout: readFileSync(0, "utf8") }
    : spawnSync("docker", ["compose", "config", "--format", "json"], { encoding: "utf8" });
  assert.ok(result.status === 0, "Compose validation failed");
  let model;
  try { model = JSON.parse(result.stdout); }
  catch { throw new Error("Invalid Compose output"); }
  checkPorts(env, model);
}
console.log("Configuration, hostname and certificate checks passed");

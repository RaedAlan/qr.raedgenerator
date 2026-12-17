// Private test only. The operator supplies the approved plus-address and the two
// one-use email links on stdin. Never use the account for real data or print runs.
import {execFileSync, spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {request} from "node:https";
import {createInterface} from "node:readline";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";

const app = process.env.APP_HOST || "staging-qr.example.invalid";
const go = process.env.REDIRECT_HOST || "go." + app;
const resetOnly = process.argv[2] === "--reset-only";
const live = process.argv.length === 3 && (process.argv[2] === "--live" || resetOnly);
assert.ok(live || process.argv.length === 2, "Expected no arguments, --live or --reset-only");
assert.ok(app.startsWith("staging-") && go === "go." + app);
const options = ["-o","StrictHostKeyChecking=yes","-o","BatchMode=yes","-o","ConnectTimeout=10"];
const ca = execFileSync("ssh", [...options, "server", "cat ~/smartqr-stage/private/tls/fullchain.pem"]);
const tunnel = spawn("ssh", [...options, "-o","ExitOnForwardFailure=yes","-N","-T",
  "-L","127.0.0.1:19446:127.0.0.1:18443","server"], {windowsHide:true,stdio:"ignore"});
let session;
function call(path, status, body, method = body ? "POST" : "GET", redirect = false) {
  const host = redirect ? go : app;
  return new Promise((resolve,reject) => {
    const req = request({hostname:"127.0.0.1",port:19446,servername:host,ca:redirect ? ca : undefined,
      path:redirect ? path : "/api/v1/" + path,method,timeout:15000,agent:false,
      headers:redirect ? {Host:go} : {Host:app, Origin:"https://" + app, "X-SmartQR":"1",
        "Content-Type":"application/json", ...(session ? {Cookie:session} : {})}},
    res => {
      let data = "";
      res.on("data", b => data += b).on("end", () => {
        try {
          const route = path.startsWith("auth/") ? path : path.split("/")[0];
          assert.equal(res.statusCode,status,method + " " + route + " expected " + status + " received " + res.statusCode);
          if (redirect) {
            assert.equal(res.headers["cache-control"],"no-store");
            return resolve(res.headers.location);
          }
          if (path === "auth/login" && status === 204) {
            const cookie = res.headers["set-cookie"][0];
            assert.ok(cookie.includes("Secure") && cookie.includes("HttpOnly"));
            session = cookie.split(";")[0];
          }
          resolve(res.headers["content-type"]?.includes("application/json") ? JSON.parse(data) : null);
        } catch (e) { reject(e); }
      });
    });
    req.on("error",reject).on("timeout",()=>req.destroy(Error("timeout")));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

// Do not echo one-use credentials in an interactive terminal.
if (live && process.stdin.isTTY) process.stdin.setRawMode(true);
const input = createInterface({input:process.stdin,terminal:false});
const lines = input[Symbol.asyncIterator]();
async function read(label, pattern) {
  console.log(label);
  const next = await lines.next();
  if (next.done || !pattern.test(next.value)) throw Error("Bad test input");
  return next.value;
}
async function readToken(label, path) {
  const link = await read(label, /^https:\/\//);
  const prefix = "https://" + app + path + "#token=";
  if (!link.startsWith(prefix) || !/^[\w-]{43}$/.test(link.slice(prefix.length))) {
    throw Error("Unexpected staging mail host, path or token format");
  }
  return link.slice(prefix.length);
}
const password = () => randomBytes(32).toString("base64url");
const timer = setTimeout(() => { input.close(); tunnel.kill(); process.exit(2); }, 300000);
async function check() {
  for (let i=0;i<10;i++) {
    await delay(1000);
    assert.equal(tunnel.exitCode,null);
    try { await call("ready",200); break; } catch(e) { if (i===9) throw e; }
  }
  await call("/api/v1/ready",404,null,"GET",true);
  await call("account/export",401);
  console.log("Staging readiness, certificate checks, redirect isolation and anonymous export denial passed");
  if (!live) return;
  const email = await read("TEST_ADDRESS",/^[^@\s]+\+qrstage[0-9a-f]+@gmail\.com$/);
  if (!resetOnly) await exerciseAccount(email);
  await resetAndLogout(email);
}

async function exerciseAccount(email) {
  const account = {email,password:password()};
  await call("auth/register",202,account);
  const token = await readToken("VERIFICATION_SENT","/verify");
  await call("auth/verify",204,{token});
  await call("auth/verify",400,{token});
  await call("auth/login",204,account);
  console.log("Verification, replay protection and login passed");
  for (const kind of ["qr-codes","links"]) {
    const item = await call(kind,201,{name:"Private staging check",destinationUrl:"https://example.test/initial"});
    assert.equal(item.publicUrl,"https://" + go + "/" + item.slug);
    const visit = () => call("/" + item.slug,302,null,"GET",true);
    assert.equal(await visit(),"https://example.test/initial");
    const edited = await call(kind + "/" + item.id,200,{destinationUrl:"https://example.test/edited"},"PATCH");
    assert.equal(edited.publicUrl,item.publicUrl);
    assert.equal(await visit(),"https://example.test/edited");
    await delay(1800);
    const analytics = await call("analytics/" + (item.linkId || item.id),200);
    assert.equal(analytics.total,2);
    await call(kind + "/" + item.id,200,{status:"DISABLED"},"PATCH");
    await call("/" + item.slug,410,null,"GET",true);
    console.log(kind + " edit, independent 302, analytics and disable passed");
  }
  assert.equal((await call("account/export",200)).resources.length,2);
  await call("operator/reports",403);
  console.log("Account export and operator denial passed");
}

async function resetAndLogout(email) {
  await call("auth/password-reset",202,{email});
  const reset = {token:await readToken("RESET_SENT","/password-reset"),password:password()};
  await call("auth/password-reset/confirm",204,reset);
  await call("auth/password-reset/confirm",400,reset);
  if (!resetOnly) {
    await call("auth/session",401);
    console.log("Previous session revoked");
  }
  await call("auth/login",204,{email,password:reset.password});
  await call("auth/session",200);
  await call("auth/logout",204,undefined,"POST");
  await call("auth/session",401);
  console.log("Reset, replay rejection, re-login and authenticated POST logout passed");
}
try {
  await check();
} finally {
  clearTimeout(timer);
  if (live && process.stdin.isTTY) process.stdin.setRawMode(false);
  input.close();
  tunnel.kill();
}

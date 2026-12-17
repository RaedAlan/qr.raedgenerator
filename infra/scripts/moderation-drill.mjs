// Pipe into the isolated local or staging API container from its /app working directory.
import {database as db} from "@smart-qr/database";
import {digest, hashPassword, secret} from "./apps/api/dist/modules/auth/secrets.js";
import {randomUUID} from "node:crypto";
import {request} from "node:http";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";

const app = new URL(process.env.APP_ORIGIN);
const go = new URL(process.env.REDIRECT_ORIGIN);
assert.ok(app.hostname === "app.test" && go.hostname === "go.test" ||
  app.hostname.startsWith("staging-") && go.hostname === "go." + app.hostname);
assert.equal(process.env.SMARTQR_DRILL, "isolated");
const created = [];
let testedSlug;
function http(path, expected, cookie, payload, method = payload ? "POST" : "GET") {
  const redirect = path.startsWith("/");
  const body = payload ? JSON.stringify(payload) : undefined;
  return new Promise((resolve, reject) => {
    const req = request({host:"127.0.0.1",port:3000,timeout:10000,method,
      path:redirect ? path : "/api/v1/" + path,
      headers:{Host:redirect ? go.host : app.host, Origin:app.origin, "X-SmartQR":"1",
        "Content-Type":"application/json", ...(body ? {"Content-Length":Buffer.byteLength(body)} : {}),
        ...(cookie ? {Cookie:cookie} : {})}}, res => {
      let data = "";
      res.on("data",chunk => data += chunk).on("end",() => {
        try {
          assert.equal(res.statusCode,expected);
          if (redirect) {
            assert.equal(res.headers["cache-control"], "no-store");
            if (expected === 302) assert.equal(res.headers.location,"https://example.test/moderation");
          }
          if (path === "auth/login") return resolve(res.headers["set-cookie"][0].split(";")[0]);
          resolve(res.headers["content-type"]?.includes("application/json") ? JSON.parse(data) : null);
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject).on("timeout",() => req.destroy(Error("timeout")));
    req.end(body);
  });
}
async function fixture(role) {
  const email = randomUUID() + "@example.invalid";
  const password = secret();
  const {id} = await db.user.create({data:{email,role,passwordHash:await hashPassword(password),verifiedAt:new Date()}});
  const user = {id,email,password};
  created.push(user);
  user.cookie = await http("auth/login",204,null,{email,password});
  return user;
}
try {
  const owner = await fixture("USER");
  const op = await fixture("OPERATOR");
  const token = secret();
  const expiresAt = new Date(Date.now()+1500);
  await db.verificationToken.create({data:{userId:owner.id,purpose:"RESET",tokenHash:digest(token),expiresAt}});
  await wait(1800);
  await http("auth/password-reset/confirm",400,null,{token,password:secret()});
  await http("auth/session",200,owner.cookie);
  const qr = await http("qr-codes",201,owner.cookie,{name:"Test",destinationUrl:"https://example.test/moderation"});
  testedSlug = qr.slug;
  const path = "/" + qr.slug;
  await http(path,302);
  await http("abuse-reports",202,null,{publicUrl:qr.publicUrl,reason:"Spam"});
  await http("operator/reports",403,owner.cookie);
  const actionPath = "operator/links/" + qr.linkId;
  for (const action of ["QUARANTINE","DISABLE","RESTORE"]) {
    const queue = await http("operator/reports?limit=100",200,op.cookie);
    const found = queue.items.find(item => item.id === qr.linkId);
    assert.ok(found);
    const operation = {action,updatedAt:found.updatedAt};
    await http(actionPath,403,owner.cookie,operation);
    await http(actionPath,204,op.cookie,operation);
    await http(path,action === "RESTORE" ? 302 : 410);
    if (action === "QUARANTINE") {
      await http("qr-codes/" + qr.id,404,owner.cookie,{name:"forbidden edit"},"PATCH");
    }
  }
  const audit = await http("operator/audit?limit=100",200,op.cookie);
  assert.equal(audit.items.filter(item=>item.resourceId===qr.linkId).length,3);
  console.log("Short expiry, reports, operator isolation, quarantine, disable, restore and audit passed");
} finally {
  try {
    // Remove privileges first even when the assertions fail. Only touch this run's random identities.
    for (const {id,email} of created)
      await db.user.updateMany({where:{id,email,role:"OPERATOR"},data:{role:"USER"}});
    for (const {cookie,password} of created) {
      if (!cookie) continue;
      await http("account",204,cookie,{currentPassword:password,confirmation:"DELETE"},"DELETE");
    }
    assert.equal(await db.user.count({where:{id:{in:created.map(u=>u.id)}}}),0);
    if (testedSlug) {
      assert.ok(await db.slugReservation.findUnique({where:{slug:testedSlug}}));
      await http("/" + testedSlug,404);
    }
    console.log("Temporary identities removed. Permanent slug reservation preserved by database trigger.");
  } finally { await db.$disconnect(); }
}

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { lan: { type: "string" }, stop: { type: "boolean" } } });
const root = resolve(".local-test");
const data = resolve(root, "postgres");
const key = resolve(root, "password");
const state = resolve(root, "preview-state");
const serverPort = 5434;
const run = (command, args) => execFileSync(command, args, { stdio: "inherit", windowsHide: true });
const npm = script => run(process.execPath, [process.env.npm_execpath, "run", script]);

// A local stop signal lets another terminal shut down the preview without killing unrelated processes.
if (values.stop) {
  if (existsSync(state)) writeFileSync(state, "stop");
  process.exit(0);
}
if (process.env.NODE_ENV === "production") throw new Error("Manual testing is development-only.");
if (process.versions.node.split(".")[0] !== "24") throw new Error("Select Node 24 before starting the preview.");
if (spawnSync("pg_ctl", ["--version"], { windowsHide: true }).stdout?.toString().includes(" 17.") !== true) {
  throw new Error("Add PostgreSQL 17's bin directory to PATH.");
}

mkdirSync(root, { recursive: true, mode: 0o700 });
if (!existsSync(data)) {
  if (!existsSync(key)) writeFileSync(key, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  run("initdb", ["-D", data, "-U", "smartqr_manual", "-A", "scram-sha-256", "--pwfile=" + key, "-E", "UTF8", "--locale=C"]);
}
const secret = readFileSync(key, "utf8").trim();
if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error("Invalid local database credentials.");
process.env.DATABASE_URL = "postgresql://smartqr_manual:" + secret + "@127.0.0.1:" + serverPort + "/smartqr_manual?schema=public";
delete process.env.RESEND_API_KEY;
delete process.env.MAIL_FROM;
npm("build");

const { checkDatabase, database } = await import("@smart-qr/database");
const { createApp } = await import("../apps/api/dist/app.js");
const { VisitBuffer, expireHistory } = await import("../apps/api/dist/modules/analytics/visits.js");
const visits = new VisitBuffer();
const drain = visits.start();
let cleanup;
const { localMailbox } = await import("../apps/api/dist/modules/auth/mail.js");
const { localNetwork, localRedirectApp } = await import("../apps/api/dist/local-redirect.js");
const { preview } = await import("vite");
const network = values.lan === undefined ? undefined : localNetwork(values.lan);
const config = {
  appOrigin: "http://127.0.0.1:5173",
  redirectOrigin: network?.origin ?? "http://localhost:3000",
  mail: localMailbox(resolve(root, "mail")),
};
const servers = [];
async function listen(app, port, address) {
  const server = app.listen(port, address);
  servers.push(server);
  await once(server, "listening");
}

let started = false;
try {
  const status = spawnSync("pg_ctl", ["-D", data, "status"], { windowsHide: true });
  if (status.status === 0) throw new Error("Manual database already running. Stop the other preview first.");
  run("pg_ctl", ["-D", data, "-l", resolve(root, "postgres.log"), "-o", "-h 127.0.0.1 -p " + serverPort, "-w", "start"]);
  started = true;
  npm("db:migrate");
  await checkDatabase();
  await expireHistory();
  cleanup = setInterval(() => expireHistory().catch(() => console.error("History cleanup failed")), 3600000);
  await listen(createApp(checkDatabase, config, visits), 3000, "127.0.0.1");
  if (network) await listen(localRedirectApp(network, visits), network.port, network.address);
  const web = await preview({
    root: "apps/web",
    preview: { host: "127.0.0.1", port: 5173, strictPort: true },
  });
  servers.push(web.httpServer);
  writeFileSync(state, "running");
  console.log("Dashboard", config.appOrigin + "/dashboard");
  console.log("Redirect origin", config.redirectOrigin);
  console.log("Test emails only in .local-test/mail. Press Ctrl+C to stop.");
  await new Promise(done => {
    function shutdown() {
      clearInterval(timer);
      done();
    }
    const timer = setInterval(() => {
      if (!existsSync(state) || readFileSync(state, "utf8") === "stop") shutdown();
    }, 500);
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
} finally {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  clearInterval(cleanup);
  await drain();
  await database.$disconnect();
  if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
}

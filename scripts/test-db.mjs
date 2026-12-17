import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Match the disposable db-test service even when the shell exports a development URL.
const testServer = process.env.GITLAB_CI === "true" ? "dbtest:5432" : "127.0.0.1:5433";
process.env.DATABASE_URL = `postgresql://smartqr_test:smartqr_test_local@${testServer}/smartqr_test?schema=public`;

function run(...args) {
  execFileSync(process.execPath, args, { stdio: "inherit" });
}

run(process.env.npm_execpath, "run", "db:migrate");
if (process.argv[2] === "integration") {
  run("--import", "tsx", "--test", "apps/*/integration/**/*.test.ts");
} else {
  const inbox = mkdtempSync(join(tmpdir(), "smartqr-e2e-"));
  Object.assign(process.env, {
    NODE_ENV: "test", RESEND_API_KEY: "", MAIL_FROM: "", TEST_INBOX: inbox,
    RESOURCE_LIMIT: "10", TRUST_LOOPBACK_PROXY: "false",
    SMARTQR_E2E: "1", APP_ORIGIN: "http://127.0.0.1:5174", REDIRECT_ORIGIN: "http://localhost:3100",
  });
  try {
    run(process.env.npm_execpath, "exec", "--offline", "--", "playwright", "test", ...process.argv.slice(3));
  } finally {
    rmSync(inbox, { recursive: true, force: true });
  }
}

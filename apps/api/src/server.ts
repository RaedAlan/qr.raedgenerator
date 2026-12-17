import { checkDatabase, database } from "@smart-qr/database";
import { createApp } from "./app.js";
import { configuration } from "./config.js";
import { cleanupExpired } from "./modules/auth/sessions.js";
import { VisitBuffer, expireHistory } from "./modules/analytics/visits.js";

const visits = new VisitBuffer();
const app = createApp(checkDatabase, configuration(process.env), visits);
const drain = visits.start();
function clean() {
  expireHistory().catch(() => console.error("History cleanup failed"));
  cleanupExpired().catch(() => console.error("Expired credential cleanup failed"));
}
clean();
const timer = setInterval(clean, 60 * 60 * 1000).unref();
const port = process.env.NODE_ENV === "test" && process.env.SMARTQR_E2E === "1" ? 3100 : 3000;
const container = process.env.NODE_ENV === "production" && process.env.CONTAINER_PROXY === "true";
const server = app.listen(port, container ? "0.0.0.0" : "127.0.0.1", () => {
  console.log("Smart QR API listening on port", port);
});

const report = container && setInterval(() => {
  console.log(JSON.stringify({ event: "analytics", ...visits.metrics() }));
}, 60000).unref();

function shutdown() {
  if (report) clearInterval(report);
  clearInterval(timer);
  server.close(async () => {
    await drain();
    await database.$disconnect();
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

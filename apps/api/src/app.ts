import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { healthPath, readinessPath } from "@smart-qr/shared";
import { configuration, type Config } from "./config.js";
import { fail, invalid } from "./http.js";
import { authRoutes } from "./modules/auth/routes.js";
import { managementRoutes } from "./modules/links/routes.js";
import { redirectRoutes } from "./modules/links/redirect.js";
import { analyticsRoutes } from "./modules/analytics/routes.js";
import { VisitBuffer } from "./modules/analytics/visits.js";
import { accountRoutes } from "./modules/accounts/routes.js";
import { abuseRoutes } from "./modules/abuse/routes.js";

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  next();
};

export function createApp(checkDatabase: () => Promise<void>, config: Config = configuration({}), visits = new VisitBuffer()) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  const redirectHost = new URL(config.redirectOrigin).host;
  const redirects = redirectRoutes(config.redirectOrigin, visits, { appOrigin: config.appOrigin, checkDatabase });
  if (config.trustProxy) app.set("trust proxy", "loopback");
  if (config.containerProxy) app.set("trust proxy", 1);

  app.use(securityHeaders);
  app.use((req, res, next) => {
    if (req.get("host")?.toLowerCase() === redirectHost) return redirects(req, res, next);
    if (config.containerProxy && req.get("host")?.toLowerCase() !== new URL(config.appOrigin).host &&
        req.path !== healthPath && req.path !== readinessPath) return res.sendStatus(421);
    next();
  });

  app.get(healthPath, (_request, response) => {
    response.json({ status: "ok" });
  });

  app.get(readinessPath, async (_request, response) => {
    try {
      await checkDatabase();
      response.json({ status: "ready" });
    } catch {
      response.status(503).json({ status: "database-unavailable" });
    }
  });

  app.use("/api/v1", (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        (req.get("origin") !== config.appOrigin || req.get("x-smartqr") !== "1")) {
      return fail(res, 403, "CSRF", "Use the application origin and request header.");
    }
    next();
  }, express.json({ limit: "16kb" }));
  app.use("/api/v1/auth", authRoutes(config));
  app.use("/api/v1/analytics", analyticsRoutes());
  app.use("/api/v1/account", accountRoutes(config.redirectOrigin));
  app.use("/api/v1", abuseRoutes(config.redirectOrigin, visits));
  app.use("/api/v1", managementRoutes(config.redirectOrigin, config.resourceLimit));
  app.use((_req, res) => fail(res, 404, "NOT_FOUND", "Route not found."));
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error.status === 413) return fail(res, 413, "TOO_LARGE", "Request too large.");
    if (error.status >= 400 && error.status < 500) return invalid(res);
    fail(res, 500, "INTERNAL_ERROR", "Request failed.");
  };
  app.use(handleError);
  return app;
}

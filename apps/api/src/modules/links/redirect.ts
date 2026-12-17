import { Router, type Response } from "express";
import { database } from "@smart-qr/database";
import { linkRequests } from "@smart-qr/shared";
import { availablePath } from "./slugs.js";
import type { VisitBuffer } from "../analytics/visits.js";
import { redirectLimit } from "../../rate-limit.js";

function unavailable(res: Response, status: number) {
  const message = status === 404 ? "Link not found" : "Link unavailable";
  res.status(status).type("html").send(
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>' + message +
    '</title><main><h1>' + message + '</h1></main></html>',
  );
}

export function redirectRoutes(origin: string, visits: VisitBuffer,
  probe?: { appOrigin: string; checkDatabase: () => Promise<void> }) {
  const router = Router({ strict: true });
  const { destinationUrl } = linkRequests(origin);

  router.use(redirectLimit());
  // Two segments cannot collide with a saved slug. No customer data or visit event.
  if (probe) router.get("/health/redirect", async (_req, res) => {
    try {
      await probe.checkDatabase();
      res.status(302).set("Location", probe.appOrigin + "/status").end();
    } catch {
      unavailable(res, 503);
    }
  });
  router.get("/:slug", async (req, res) => {
    const { slug } = req.params;
    if (!availablePath(slug)) return unavailable(res, 404);
    try {
      const link = await database.link.findUnique({
        where: { slug }, select: { id: true, destinationUrl: true, status: true, moderation: true },
      });
      if (!link) return unavailable(res, 404);
      const target = destinationUrl.safeParse(link.destinationUrl);
      if (link.status !== "ACTIVE" || link.moderation !== "CLEAR" || !target.success) return unavailable(res, 410);
      if (req.method === "GET") res.once("finish", () => visits.record(link.id));
      res.status(302).set("Location", target.data).end();
    } catch {
      unavailable(res, 503);
    }
  });
  router.use((_req, res) => unavailable(res, 404));
  return router;
}

import { Router } from "express";
import { database } from "@smart-qr/database";
import { resourceId } from "@smart-qr/shared";
import { fail, invalid } from "../../http.js";
import { currentUser, unauthenticated } from "../auth/sessions.js";
import { dateKey, retainedSince } from "./visits.js";

export function analyticsRoutes() {
  const router = Router();
  router.get("/:linkId", async (req, res) => {
    const user = await currentUser(req);
    if (!user) return unauthenticated(res);
    const id = resourceId.safeParse(req.params.linkId);
    if (!id.success) return invalid(res);
    const now = new Date();
    const start = retainedSince(now);
    const link = await database.link.findFirst({
      where: { id: id.data, userId: user.id, status: { not: "RETIRED" } },
      select: { dailyStats: {
        where: { dateUtc: { gte: start, lte: now } },
        orderBy: { dateUtc: "desc" }, select: { dateUtc: true, visitCount: true },
      } },
    });
    if (!link) return fail(res, 404, "LINK_NOT_FOUND", "Link not found.");
    const daily = link.dailyStats.map(row => ({ date: dateKey(row.dateUtc), visits: row.visitCount }));
    res.json({ from: dateKey(start), to: dateKey(now), timeZone: "UTC",
      total: daily.reduce((sum, row) => sum + row.visits, 0), daily });
  });
  return router;
}

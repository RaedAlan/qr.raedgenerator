import { Router } from "express";
import { database } from "@smart-qr/database";
import { abuseReport, pagination, resourceId, review } from "@smart-qr/shared";
import { fail, invalid } from "../../http.js";
import { rateLimit } from "../../rate-limit.js";
import { currentUser, unauthenticated } from "../auth/sessions.js";
import { availablePath } from "../links/slugs.js";
import type { VisitBuffer } from "../analytics/visits.js";

function reportedSlug(value: string, origin: string) {
  try {
    const url = new URL(value);
    const slug = url.pathname.slice(1);
    if (url.origin === origin && !url.username && !url.password && availablePath(slug)) return slug;
  } catch { /* Invalid public address. */ }
}

export function abuseRoutes(origin: string, visits: VisitBuffer) {
  const router = Router();
  router.post("/abuse-reports", rateLimit(10), async (req, res) => {
    const input = abuseReport.safeParse(req.body);
    if (!input.success) return invalid(res);
    const slug = reportedSlug(input.data.publicUrl, origin);
    if (!slug) return fail(res, 400, "INVALID_URL", "Enter a public short URL starting with " + origin + "/");
    const result = await database.$executeRaw`
      INSERT INTO abuse_reports (id, link_id, reason)
      SELECT gen_random_uuid(), id, ${input.data.reason} FROM links
      WHERE slug = ${slug} AND status <> 'RETIRED'`;
    if (!result) return fail(res, 404, "NOT_FOUND", "This short URL does not exist.");
    res.sendStatus(202);
  });

  router.use("/operator", async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) return unauthenticated(res);
    if (user.role !== "OPERATOR" || !user.verifiedAt) return fail(res, 403, "FORBIDDEN", "Operator access required.");
    res.locals.user = user;
    next();
  });

  router.get("/operator/metrics", (_req, res) => res.json(visits.metrics()));
  router.get("/operator/audit", async (req, res) => {
    const input = pagination.safeParse(req.query);
    if (!input.success) return invalid(res);
    const { page, limit } = input.data;
    const items = await database.auditLog.findMany({
      where: { createdAt: { gte: new Date(Date.now() - 14 * 86400000) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit,
    });
    res.json({ items });
  });

  router.get("/operator/reports", async (req, res) => {
    const input = pagination.safeParse(req.query);
    if (!input.success) return invalid(res);
    const { page, limit } = input.data;
    const rows = await database.link.findMany({
      where: { status: { not: "RETIRED" }, userId: { not: res.locals.user.id },
        OR: [{ reports: { some: { resolvedAt: null } } }, { moderation: { not: "CLEAR" } }] },
      select: {
        id: true, slug: true, destinationUrl: true, updatedAt: true, moderation: true, status: true,
        reports: { where: { resolvedAt: null }, select: { reason: true, createdAt: true },
          orderBy: { createdAt: "desc" }, take: 20 },
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit + 1,
    });
    res.json({ items: rows.slice(0, limit), hasMore: rows.length > limit });
  });

  router.post("/operator/links/:id", async (req, res) => {
    const id = resourceId.safeParse(req.params.id);
    const input = review.safeParse(req.body);
    if (!id.success || !input.success) return invalid(res);
    const { action, updatedAt } = input.data;
    const actorId: string = res.locals.user.id;
    const resourceIdValue = id.data;
    const saved = await database.$transaction(async tx => {
      const [link] = await tx.$queryRaw<{ moderation: string }[]>`
        SELECT moderation FROM links WHERE id = ${resourceIdValue}::uuid AND user_id <> ${actorId}::uuid
        AND status <> 'RETIRED' AND updated_at = ${new Date(updatedAt)} FOR UPDATE`;
      if (!link) return false;
      const moderation = action === "QUARANTINE" ? "QUARANTINED" : action === "DISABLE" ? "BLOCKED" : "CLEAR";
      if (action !== "DISMISS" && (link.moderation === moderation ||
          (link.moderation === "BLOCKED" && action === "QUARANTINE"))) return false;
      const reports = await tx.abuseReport.updateMany({
        where: { linkId: resourceIdValue, resolvedAt: null }, data: { resolution: action, resolvedAt: new Date() },
      });
      if (!reports.count && (action === "DISMISS" || link.moderation === "CLEAR")) return false;
      if (action !== "DISMISS") {
        await tx.link.update({ where: { id: resourceIdValue }, data: { moderation } });
      }
      await tx.auditLog.create({ data: { actorId, resourceId: resourceIdValue, action } });
      return true;
    });
    if (!saved) return fail(res, 409, "REVIEW_CONFLICT", "Review unavailable or changed. Refresh the queue.");
    res.sendStatus(204);
  });
  return router;
}

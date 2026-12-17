import { Router, type Request, type Response, type NextFunction } from "express";
import { database, Prisma } from "@smart-qr/database";
import { linkRequests, listQuery, resourceId, type Design } from "@smart-qr/shared";
import { fail, invalid } from "../../http.js";
import { currentUser, unauthenticated } from "../auth/sessions.js";
import { allocateLink, QuotaExceeded } from "./slugs.js";
import { rateLimit } from "../../rate-limit.js";
import { defaultLimit } from "../../config.js";

type Resource = Prisma.LinkGetPayload<{ include: { qrCode: true } }>;

function owned(userId: string) {
  return { userId, status: { not: "RETIRED" as const } };
}

export function present(origin: string, link: Resource) {
  const { id, slug, name, destinationUrl, createdAt, updatedAt, qrCode } = link;
  const status = link.moderation === "CLEAR" ? link.status : link.moderation;
  return {
    id: qrCode?.id ?? id, slug, name, destinationUrl, status, createdAt, updatedAt,
    publicUrl: origin + "/" + slug,
    ...(qrCode && { linkId: id, designConfig: qrCode.designConfig }),
  };
}

const orderBy = [{ updatedAt: "desc" }, { id: "desc" }] satisfies Prisma.LinkOrderByWithRelationInput[];

export function managementRoutes(origin: string, limit = defaultLimit) {
  const router = Router();
  router.use(["/links", "/qr-codes", "/overview"], async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) return unauthenticated(res);
    res.locals.user = user;
    next();
  });

  router.post(["/links", "/qr-codes"], rateLimit(30, 60, true));
  router.get("/overview", async (_req, res) => {
    const where = owned(res.locals.user.id);
    const [links, qrCodes, recent] = await Promise.all([
      database.link.count({ where: { ...where, qrCode: null } }),
      database.link.count({ where: { ...where, qrCode: { isNot: null } } }),
      database.link.findMany({ where, orderBy, take: 5, include: { qrCode: true } }),
    ]);
    res.json({ links, qrCodes, limit, recent: recent.map(item => present(origin, item)) });
  });
  router.use("/links", resources(origin, false, limit));
  router.use("/qr-codes", resources(origin, true, limit));
  return router;
}

function resources(origin: string, qr: boolean, quota: number) {
  const schema = linkRequests(origin);
  const router = Router();
  const missing = (res: Response) => qr
    ? fail(res, 404, "QR_NOT_FOUND", "QR code not found.")
    : fail(res, 404, "LINK_NOT_FOUND", "Link not found.");

  router.post("/", async (req, res) => {
    const user = res.locals.user;
    if (!user.verifiedAt) return fail(res, 403, "UNVERIFIED", "Verify your email before creating a public URL.");
    const input = (qr ? schema.createQr : schema.create).safeParse(req.body);
    if (!input.success) return invalid(res);
    const link = await allocateLink({ ...input.data, userId: user.id }, undefined, quota);
    if (!link) return fail(res, 503, "SLUG_UNAVAILABLE", "Could not allocate a link. Try again.");
    res.status(201).json(present(origin, link));
  });

  router.get("/", async (req, res) => {
    const input = listQuery.safeParse(req.query);
    if (!input.success) return invalid(res);
    const { page, limit, q, status } = input.data;
    const match = { contains: q?.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
    const links = await database.link.findMany({
      where: {
        ...owned(res.locals.user.id), qrCode: qr ? { isNot: null } : null,
        ...(status === "QUARANTINED" || status === "BLOCKED" ? { moderation: status } :
          status && { status, moderation: "CLEAR" }),
        ...(q && { OR: [{ name: match }, { destinationUrl: match }, { slug: match }] }),
      },
      include: { qrCode: true }, orderBy, skip: (page - 1) * limit, take: limit + 1,
    });
    const items = links.slice(0, limit).map(link => present(origin, link));
    res.json({ items, page, limit, hasMore: links.length > limit });
  });

  router.param("id", (_req, res, next, id) => {
    if (!resourceId.safeParse(id).success) return invalid(res);
    next();
  });

  router.get("/:id", async (req, res) => {
    const id = req.params.id;
    const link = await database.link.findFirst({
      where: { ...owned(res.locals.user.id), ...(qr ? { qrCode: { id } } : { id, qrCode: null }) },
      include: { qrCode: true },
    });
    if (!link) return missing(res);
    res.json(present(origin, link));
  });

  router.patch("/:id", async (req, res) => {
    const input = qr ? schema.updateQr.safeParse(req.body) : schema.update.safeParse(req.body);
    if (!input.success) return invalid(res);
    const { name, destinationUrl, status } = input.data;
    const data = { name, destinationUrl, status, updatedAt: new Date() };
    const id = req.params.id;
    const where = { ...owned(res.locals.user.id), moderation: "CLEAR" as const };
    if (qr) {
      const changes: { name?: string; designConfig?: Design } = input.data;
      const updated = await database.qrCode.update({
        where: { id, link: where },
        data: {
          name, designConfig: changes.designConfig,
          link: { update: { where, data } },
        },
        include: { link: true },
      });
      res.json(present(origin, { ...updated.link, qrCode: updated }));
    } else {
      const updated = await database.link.update({ where: { ...where, id, qrCode: null }, data });
      res.json(present(origin, { ...updated, qrCode: null }));
    }
  });

  router.delete("/:id", async (req, res) => {
    const where = owned(res.locals.user.id);
    const id = req.params.id;
    if (qr) {
      await database.$transaction(async tx => {
        const code = await tx.qrCode.delete({ where: { id, link: where } });
        await tx.link.delete({ where: { ...where, id: code.linkId } });
      });
    } else {
      await database.link.delete({ where: { ...where, id, qrCode: null } });
    }
    res.sendStatus(204);
  });
  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof QuotaExceeded) {
      return fail(res, 409, "QUOTA_EXCEEDED", "Creation limit reached. Delete an unused URL to free a slot. Existing links still work.");
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return missing(res);
    next(error);
  });
  return router;
}

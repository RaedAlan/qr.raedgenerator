import { Router, type Request, type Response } from "express";
import { database } from "@smart-qr/database";
import { changePassword, deleteAccount, profile } from "@smart-qr/shared";
import { fail, invalid } from "../../http.js";
import { rateLimit } from "../../rate-limit.js";
import { currentUser, logout, unauthenticated } from "../auth/sessions.js";
import { hashPassword, matches } from "../auth/secrets.js";
import { present } from "../links/routes.js";

export function accountRoutes(origin: string) {
  const router = Router();
  router.use(async (req, res, next) => {
    const user = await currentUser(req);
    if (!user) return unauthenticated(res);
    res.locals.user = user;
    next();
  });

  router.get("/export", async (_req, res) => {
    const items = await database.link.findMany({
      where: { userId: res.locals.user.id, status: { not: "RETIRED" } },
      include: { qrCode: true }, orderBy: { createdAt: "asc" },
    });
    res.attachment("smart-qr.json").json({
      version: 1, exportedAt: new Date(), resources: items.map(item => present(origin, item)),
    });
  });

  router.patch("/", async (req, res) => {
    const input = profile.safeParse(req.body);
    if (!input.success) return invalid(res);
    await database.user.update({ where: { id: res.locals.user.id }, data: input.data });
    res.sendStatus(204);
  });

  const attempts = rateLimit(10, 60, true);
  router.post("/password", attempts, updateCredentials);
  router.delete("/", attempts, updateCredentials);
  return router;
}

async function updateCredentials(req: Request, res: Response) {
  const input = (req.method === "DELETE" ? deleteAccount : changePassword).safeParse(req.body);
  if (!input.success) return invalid(res);
  const id: string = res.locals.user.id;
  const user = await database.user.findUnique({ where: { id } });
  if (!user || !await matches(input.data.currentPassword, user.passwordHash)) {
    return fail(res, 403, "PASSWORD_REQUIRED", "Check your current password.");
  }
  const passwordHash = "newPassword" in input.data ? await hashPassword(input.data.newPassword) : null;
  const changed = await database.$transaction(async tx => {
    const [locked] = await tx.$queryRaw<{ password_hash: string }[]>
      `SELECT password_hash FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    if (locked?.password_hash !== user.passwordHash) return false;
    if (passwordHash) {
      await tx.user.update({ where: { id }, data: { passwordHash } });
      await tx.verificationToken.deleteMany({ where: { userId: id, purpose: "RESET" } });
      await tx.session.deleteMany({ where: { userId: id } });
    } else {
      // The permanent slug registry is independent of the link and its owner.
      await tx.qrCode.deleteMany({ where: { link: { userId: id } } });
      await tx.link.deleteMany({ where: { userId: id } });
      await tx.user.delete({ where: { id } });
    }
    return true;
  });
  if (!changed) return unauthenticated(res);
  await logout(req, res);
}

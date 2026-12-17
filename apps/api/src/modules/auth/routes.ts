import { Router, type Response } from "express";
import { database, type TokenPurpose } from "@smart-qr/database";
import { credentials, emailRequest, resetConfirmation, verification } from "@smart-qr/shared";
import type { Config } from "../../config.js";
import { fail, invalid } from "../../http.js";
import { accountMessage } from "./mail.js";
import { digest, hashPassword, matches, secret } from "./secrets.js";
import { currentUser, login, logout, rotate, unauthenticated } from "./sessions.js";
import { rateLimit } from "../../rate-limit.js";

async function deliver(config: Config, res: Response, user: { id: string; email: string }, purpose: TokenPurpose) {
  const token = secret();
  const userId = user.id;
  const expiresAt = new Date(Date.now() + (purpose === "VERIFY" ? 1440 : 30) * 60000);
  const data = { tokenHash: digest(token), expiresAt, usedAt: null };
  await database.verificationToken.upsert({
    where: { userId_purpose: { userId, purpose } },
    create: { userId, purpose, ...data }, update: data,
  });
  try {
    await config.mail(accountMessage(user.email, purpose, config.appOrigin, token));
    res.sendStatus(202);
  } catch {
    await database.verificationToken.deleteMany({ where: { tokenHash: data.tokenHash } });
    fail(res, 503, "MAIL_UNAVAILABLE", "Delivery failed. Request another email.");
  }
}

type Action = { purpose: "VERIFY" } | { purpose: "RESET"; passwordHash: string };

async function consume(res: Response, token: string, action: Action) {
  const consumed = await database.$transaction(async tx => {
    const now = new Date();
    const [claim] = await tx.verificationToken.updateManyAndReturn({
      where: { tokenHash: digest(token), purpose: action.purpose, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now }, select: { userId: true },
    });
    if (!claim) return false;
    const { userId } = claim;
    if (action.purpose === "RESET") {
      await tx.user.update({ where: { id: userId }, data: { passwordHash: action.passwordHash } });
      await tx.session.deleteMany({ where: { userId } });
    } else {
      await tx.user.update({ where: { id: userId }, data: { verifiedAt: now } });
    }
    return true;
  });
  if (!consumed) return fail(res, 400, "INVALID_TOKEN", "Link expired or invalid. Request another email.");
  res.sendStatus(204);
}

export function authRoutes(config: Config) {
  const router = Router();
  router.post("/register", rateLimit(10));
  router.post("/login", rateLimit(20));
  router.post(["/password-reset", "/password-reset/confirm", "/verify/resend"], rateLimit(10));
  router.post("/register", async (req, res) => {
    const input = credentials.safeParse(req.body);
    if (!input.success) return invalid(res);
    const { email, password } = input.data;
    const passwordHash = await hashPassword(password);
    const [user] = await database.user.createManyAndReturn({
      data: [{ email, passwordHash }], skipDuplicates: true, select: { id: true, email: true },
    });
    if (!user) return res.sendStatus(202);
    await deliver(config, res, user, "VERIFY");
  });

  for (const [path, purpose] of [["/verify/resend", "VERIFY"], ["/password-reset", "RESET"]] as const) {
    router.post(path, async (req, res) => {
      const input = emailRequest.safeParse(req.body);
      if (!input.success) return invalid(res);
      const user = await database.user.findUnique({ where: input.data });
      if (!user || (purpose === "VERIFY" && user.verifiedAt)) return res.sendStatus(202);
      await deliver(config, res, user, purpose);
    });
  }

  router.post("/verify", async (req, res) => {
    const input = verification.safeParse(req.body);
    if (!input.success) return invalid(res);
    await consume(res, input.data.token, { purpose: "VERIFY" });
  });

  router.post("/password-reset/confirm", async (req, res) => {
    const input = resetConfirmation.safeParse(req.body);
    if (!input.success) return invalid(res);
    await consume(res, input.data.token, { purpose: "RESET", passwordHash: await hashPassword(input.data.password) });
  });

  router.post("/login", async (req, res) => {
    const input = credentials.safeParse(req.body);
    if (!input.success) return invalid(res);
    const { email, password } = input.data;
    const user = await database.user.findUnique({ where: { email } });
    if (!await matches(password, user?.passwordHash) || !user) {
      return fail(res, 401, "INVALID_CREDENTIALS", "Invalid email or password.");
    }
    await login(req, res, user);
  });
  router.get("/session", async (req, res) => {
    const user = await currentUser(req);
    if (!user) return unauthenticated(res);
    res.json(user);
  });
  router.post("/session/rotate", rotate);
  router.post("/logout", logout);
  return router;
}

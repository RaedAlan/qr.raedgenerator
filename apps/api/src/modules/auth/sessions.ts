import type { Request, Response } from "express";
import { database } from "@smart-qr/database";
import { fail } from "../../http.js";
import { digest, secret } from "./secrets.js";

const cookie = "__Host-smartqr";
const options = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

function sessionHash(req: Request) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)__Host-smartqr=([\w-]{43})(?:;|$)/)?.[1];
  return token ? digest(token) : null;
}

export function unauthenticated(res: Response) {
  fail(res, 401, "UNAUTHENTICATED", "Sign in to continue.");
}

export async function currentUser(req: Request) {
  const tokenHash = sessionHash(req);
  if (!tokenHash) return null;
  const session = await database.session.findUnique({
    where: { tokenHash, expiresAt: { gt: new Date() } },
    select: { user: { select: { id: true, email: true, verifiedAt: true, role: true, displayName: true } } },
  });
  return session?.user ?? null;
}

export async function login(req: Request, res: Response, user: { id: string; passwordHash: string }) {
  const token = secret();
  const expiresAt = new Date(Date.now() + 7 * 86400000);
  const previous = sessionHash(req);
  const created = await database.$transaction(async tx => {
    // A concurrent reset must either revoke this session or invalidate these credentials.
    const [account] = await tx.$queryRaw<{ password_hash: string }[]>
      `SELECT password_hash FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
    if (account?.password_hash !== user.passwordHash) return false;
    if (previous) await tx.session.deleteMany({ where: { tokenHash: previous } });
    await tx.session.create({ data: { tokenHash: digest(token), userId: user.id, expiresAt } });
    return true;
  });
  if (!created) return unauthenticated(res);
  res.cookie(cookie, token, { ...options, expires: expiresAt }).sendStatus(204);
}

export async function rotate(req: Request, res: Response) {
  const tokenHash = sessionHash(req);
  if (!tokenHash) return unauthenticated(res);
  const token = secret();
  const [session] = await database.session.updateManyAndReturn({
    where: { tokenHash, expiresAt: { gt: new Date() } },
    data: { tokenHash: digest(token) },
    select: { expiresAt: true },
  });
  if (!session) return unauthenticated(res);
  res.cookie(cookie, token, { ...options, expires: session.expiresAt }).sendStatus(204);
}

export async function logout(req: Request, res: Response) {
  const tokenHash = sessionHash(req);
  if (tokenHash) await database.session.deleteMany({ where: { tokenHash } });
  res.clearCookie(cookie, options).sendStatus(204);
}

export async function cleanupExpired(now = new Date()) {
  const where = { expiresAt: { lte: now } };
  await database.$transaction([
    database.session.deleteMany({ where }),
    database.verificationToken.deleteMany({ where }),
  ]);
}

import { randomBytes } from "node:crypto";
import { database, Prisma } from "@smart-qr/database";
import type { Design } from "@smart-qr/shared";
import { defaultLimit } from "../../config.js";

export class QuotaExceeded extends Error {}

const reserved = new Set([
  "api", "admin", "auth", "account", "dashboard", "health", "ready", "status", "help",
  "login", "logout", "register", "verify", "password-reset", "links", "qr-codes", "assets",
  "privacy", "terms", "abuse", "features", "www", "static", "robots.txt", "favicon.ico",
]);

export function availablePath(slug: string) {
  return /^[A-Za-z0-9_-]{1,64}$/.test(slug) && !reserved.has(slug.toLowerCase());
}

export async function allocateLink(
  { designConfig, ...data }: { userId: string; name: string; destinationUrl: string; designConfig?: Design },
  generate = () => randomBytes(9).toString("base64url"),
  limit = defaultLimit,
) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const slug = generate();
    if (!availablePath(slug)) continue;
    try {
      // Each retry starts a fresh nested write, including the trigger reservation.
      return await database.$transaction(async tx => {
        // Both kinds share the same owner lock. Count after acquiring it.
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${data.userId}::uuid FOR UPDATE`;
        const used = await tx.link.count({ where: { userId: data.userId, status: { not: "RETIRED" } } });
        if (used >= limit) throw new QuotaExceeded();
        return tx.link.create({
          data: {
            ...data, slug,
            qrCode: designConfig && { create: { name: data.name, designConfig } },
          },
          include: { qrCode: true },
        });
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" &&
          Array.isArray(error.meta?.target) && error.meta.target.includes("slug"))) throw error;
    }
  }
  return null;
}

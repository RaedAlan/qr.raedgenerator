import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { database } from "@smart-qr/database";
import { hashPassword } from "../apps/api/src/modules/auth/secrets.js";

test("Chromium keeps the server session private through the Vite proxy and clears it on logout", async ({ page }) => {
  const [db] = await database.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  expect(db?.name).toBe("smartqr_test");
  const email = randomUUID() + "@example.test";
  const password = randomUUID();
  const user = await database.user.create({ data: { email, passwordHash: await hashPassword(password) } });
  try {
    await page.goto("/", { waitUntil: "networkidle" });
    const post = (path: string, body: object) => page.evaluate(async ({ path, body }) => {
      const response = await fetch("/api/v1/auth/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-SmartQR": "1" },
        body: JSON.stringify(body),
      });
      return response.status;
    }, { path, body });
    const session = () => page.evaluate(async () => (await fetch("/api/v1/auth/session")).status);
    expect(await post("login", { email, password })).toBe(204);
    expect(await session()).toBe(200);
    expect(await page.evaluate(() => document.cookie)).not.toContain("__Host-smartqr");
    const cookies = await page.context().cookies();
    expect(cookies.find(item => item.name === "__Host-smartqr")).toMatchObject({
      httpOnly: true, secure: true, sameSite: "Lax", path: "/",
    });
    expect(await post("logout", {})).toBe(204);
    expect(await session()).toBe(401);
    expect((await page.context().cookies()).some(item => item.name === "__Host-smartqr")).toBe(false);
  } finally {
    await database.user.delete({ where: { id: user.id } });
    await database.$disconnect();
  }
});

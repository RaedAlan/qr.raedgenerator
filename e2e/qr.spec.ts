import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { database } from "@smart-qr/database";
import { hashPassword } from "../apps/api/src/modules/auth/secrets.js";

const decoder = createRequire(import.meta.url).resolve("jsqr");
const password = "Browser test password";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });

test.beforeAll(async () => {
  expect(process.env.TEST_INBOX, "Run via npm run test:e2e with an isolated mailbox").toBeTruthy();
  const [db] = await database.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  expect(db?.name).toBe("smartqr_test");
});

test.afterAll(() => database.$disconnect());

async function accessible(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
}

async function sample(page: Page, format: "PNG" | "SVG") {
  await page.getByRole("radio", { name: new RegExp(format) }).check();
  const file = page.waitForEvent("download");
  await button(page, "Download " + format).click();
  const download = await file;
  expect(download.suggestedFilename()).toBe("qr-paper." + format.toLowerCase());
  const bytes = await readFile(await download.path());
  const mime = format === "PNG" ? "image/png" : "image/svg+xml";
  return "data:" + mime + ";base64," + bytes.toString("base64");
}

async function decode(page: Page, source: string) {
  await page.addScriptTag({ path: decoder });
  const result = await page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    const size = canvas.width = canvas.height = image.width;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, size, size).data;
    const scan = (window as any).jsQR(pixels, size, size);
    if (!scan) throw new Error("Unable to decode downloaded QR");
    const margin = Math.floor(4 * size / (17 + 4 * scan.version + 8));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (Math.min(x,y,size-x-1,size-y-1) >= margin) continue;
        const offset = 4 * (y * size + x);
        if ([0,1,2,3].some(i => pixels[offset + i] !== pixels[i])) throw new Error("Quiet zone lost");
      }
    }
    return { data: scan.data, size };
  }, source);
  expect(result.size).toBeGreaterThanOrEqual(1024);
  return result.data;
}

test("visits, reporting, operator review, export and account deletion", async ({ page, request }, testInfo) => {
  test.setTimeout(60000);
  const email = randomUUID() + "@example.test";
  const opEmail = randomUUID() + "@example.test";
  const owner = await verifiedUser(email);
  const op = await verifiedUser(opEmail);
  try {
    await database.user.update({ where: { id: op.id }, data: { role: "OPERATOR" } });
    const item = await database.link.create({ data: {
      userId: owner.id, name: "Cafe menu", slug: randomUUID(), destinationUrl: "https://example.test/menu",
    } });
    const url = "http://localhost:3100/" + item.slug;
    const visit = async () => (await request.get(url, { maxRedirects: 0 })).status();
    expect(await visit()).toBe(302);
    await page.goto("/");
    await link(page, "Report a suspicious link").click();
    await field(page, "Public short URL").fill(url);
    await page.getByRole("combobox", { name: "Reason" }).selectOption("Phishing");
    await accessible(page);
    await button(page, "Send report").click();
    await expect(page.getByRole("status")).toContainText("Report received");
    await login(page, opEmail);
    await link(page, "Review reports").click();
    await expect(page.getByText(/Phishing/)).toBeVisible();
    await accessible(page);
    for (const action of ["Quarantine", "Restore"]) {
      page.once("dialog", dialog => dialog.accept());
      await button(page, action).click();
      await expect(button(page, action)).toHaveCount(0);
      await expect.poll(visit).toBe(action === "Restore" ? 302 : 410);
    }
    await button(page, "Sign out").click();
    await expect(page).toHaveURL("/");
    await login(page, email);
    await expect(page.getByText("1 of 10 public URLs used")).toBeVisible();
    await expect(link(page, "Review reports")).toHaveCount(0);
    await page.getByText("Cafe menu").click();
    await expect(page.getByText(/last 90 UTC days/)).toBeVisible();
    await expect.poll(async () => {
      await button(page, "Refresh visits").click();
      return Number(await page.locator(".total").innerText());
    }).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("list", { name: "Visits by day" })).toBeVisible();
    await accessible(page);
    await page.screenshot({ path: testInfo.outputPath("visits.png"), fullPage: true });
    await link(page, "Settings").click();
    await field(page, "Display name").fill("Cafe owner");
    await button(page, "Save name").click();
    await expect(page.getByRole("status")).toHaveText("Name saved.");
    await page.setViewportSize({ width: 360, height: 780 });
    await accessible(page);
    await page.screenshot({ path: testInfo.outputPath("settings.png"), fullPage: true });
    const download = page.waitForEvent("download");
    await link(page, "Download export").click();
    const file = await download;
    expect(JSON.parse(await readFile(await file.path(), "utf8")).resources[0].publicUrl).toBe(url);
    await page.getByText("Confirm account deletion").click();
    const deletion = page.locator("details");
    await deletion.getByLabel("Current password").fill(password);
    await deletion.getByLabel("Type DELETE to confirm").fill("DELETE");
    await button(page, "Permanently delete account").click();
    await expect(page).toHaveURL("/");
    expect(await visit()).toBe(404);
  } finally {
    await database.auditLog.deleteMany({ where: { actorId: op.id } });
    await cleanup(email);
    await cleanup(opEmail);
  }
});

test("static generation is private and both downloads encode the exact URL", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await accessible(page);
  await page.keyboard.press("Tab");
  await expect(link(page, "Skip to content")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(button(page, "Static QR")).toBeFocused();
  expect(await button(page, "Static QR").evaluate(el => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(field(page, "Destination URL")).toBeFocused();
  const requests: string[] = [];
  page.on("request", request => {
    if (/^https?:/.test(request.url())) requests.push(request.url() + (request.postData() ?? ""));
  });
  const url = "https://example.test/private/" + randomUUID() + "?query=case%20test#fragment";
  await field(page, "Destination URL").fill("javascript:bad");
  await expect(button(page, "Download PNG")).toBeDisabled();
  await field(page, "Destination URL").fill(url);
  await field(page, "Foreground").fill("#EEEEEE");
  await expect(page.getByRole("alert")).toContainText("Low contrast");
  await field(page, "Foreground").fill("#163B67");
  await field(page, "Background").fill("#FFFEEE");
  await expect(page.getByRole("alert")).toHaveCount(0);
  for (const format of ["PNG", "SVG"] as const) {
    expect(await decode(page, await sample(page, format))).toBe(url);
  }
  expect(requests).toEqual([]);
  await page.setViewportSize({ width: 320, height: 720 });
  await accessible(page);
  await button(page, "Dynamic QR").click();
  await expect(page.getByText("Change the destination after printing")).toBeVisible();
  await accessible(page);
  await button(page, "Menu").click();
  await link(page, "Help").click();
  await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
  await page.goto("/features");
  await expect(page.getByRole("heading", { name: "Dynamic QR codes" })).toBeVisible();
});

async function login(page: Page, email: string, secret = password) {
  await page.goto("/login");
  await field(page, "Email address").fill(email);
  await field(page, "Password").fill(secret);
  await button(page, "Sign in").click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
}

async function mailbox(email: string, subject: string) {
  const inbox = process.env.TEST_INBOX!;
  for (const file of await readdir(inbox)) {
    const mail = JSON.parse(await readFile(join(inbox, file), "utf8"));
    if (mail.to === email && mail.subject === subject) return mail.text.split("\n\n")[1] as string;
  }
  throw new Error("Expected local test email");
}

async function cleanup(email: string) {
  const where = { owner: { email } };
  await database.qrCode.deleteMany({ where: { link: where } });
  await database.link.deleteMany({ where });
  await database.user.deleteMany({ where: { email } });
}

async function verifiedUser(email: string) {
  return database.user.create({ data: { email, verifiedAt: new Date(), passwordHash: await hashPassword(password) } });
}

test("original PNG and SVG still reach an edited dynamic destination", async ({ page, request, context, baseURL }) => {
  test.setTimeout(60000);
  const email = randomUUID() + "@example.test";
  const original = "https://example.test/menu";
  const updated = new URL("/features", baseURL).href;
  await verifiedUser(email);
  try {
    await login(page, email);
    await expect(page.getByText(/Your saved QR codes/)).toBeVisible();
    await accessible(page);
    await link(page, "Create QR code").click();
    await field(page, "Name").fill("Menu");
    await field(page, "Destination URL").fill(original);
    await field(page, "Foreground").fill("#163B67");
    await button(page, "Create QR code").click();
    const url = await page.getByTestId("public-url").innerText();
    await expect(page.getByText(/Local test only/)).toBeVisible();
    await accessible(page);
    const samples = [await sample(page, "PNG"), await sample(page, "SVG")];
    const visit = (address: string) => request.get(address, { maxRedirects: 0 });
    for (const image of samples) {
      const decoded = await decode(page, image);
      expect(decoded).toBe(url);
      expect((await visit(decoded)).headers().location).toBe(original);
    }
    await page.reload();
    await expect(field(page, "Foreground")).toHaveValue("#163B67");
    await field(page, "Name").fill("Winter menu");
    await field(page, "Destination URL").fill(updated);
    await field(page, "Foreground").fill("#112244");
    await button(page, "Save changes").click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await expect(link(page, "Test destination")).toHaveAttribute("href", url);
    const popup = context.waitForEvent("page", { timeout: 8000 });
    await link(page, "Test destination").click();
    const tab = await popup;
    await expect(tab).toHaveURL(updated);
    await expect(tab.getByRole("heading", { name: "Features", exact: true })).toBeVisible();
    await tab.close();
    for (const image of [...samples, await sample(page, "PNG")]) {
      const decoded = await decode(page, image);
      expect(decoded).toBe(url);
      const response = await visit(decoded);
      expect(response.status()).toBe(302);
      expect(response.headers()).toMatchObject({ location: updated, "cache-control": "no-store" });
    }
    await page.setViewportSize({ width: 375, height: 750 });
    await accessible(page);
    await link(page, "QR codes").click();
    await page.getByRole("link", { name: /Winter menu/ }).click();
    await expect(field(page, "Foreground")).toHaveValue("#112244");
    page.once("dialog", dialog => dialog.dismiss());
    await button(page, "Disable").click();
    expect((await visit(url)).status()).toBe(302);
    page.once("dialog", dialog => dialog.accept());
    await button(page, "Disable").click();
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    expect((await visit(url)).status()).toBe(410);
    page.once("dialog", dialog => dialog.accept());
    await button(page, "Delete").click();
    await expect(page.getByText(/Nothing saved/)).toBeVisible();
    expect((await visit(url)).status()).toBe(404);
  } finally {
    await cleanup(email);
  }
});

test("mobile link management, search, pagination and outage recovery", async ({ page, context }) => {
  const email = randomUUID() + "@example.test";
  const user = await verifiedUser(email);
  try {
    await page.setViewportSize({ width: 360, height: 760 });
    await login(page, email);
    await link(page, "Create short link").click();
    await field(page, "Name").fill("First link");
    await field(page, "Destination URL").fill("https://example.test/");
    await button(page, "Create short link").click();
    const url = await page.getByTestId("public-url").innerText();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await button(page, "Copy URL").click();
    await expect(page.getByText("URL copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
    const stored = 'Replacement <img src=x onerror="document.title=123">';
    await field(page, "Name").fill(stored);
    await field(page, "Destination URL").fill("https://example.test/update");
    await button(page, "Save changes").click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await expect(page.getByTestId("public-url")).toHaveText(url);
    page.once("dialog", dialog => dialog.accept());
    await button(page, "Disable").click();
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    await database.link.createMany({ data: Array.from({length: 10}, (_, i) => ({
      name: "Other " + i, userId: user.id, destinationUrl: "https://example.test/", slug: randomUUID(),
    })) });
    await page.route("**/api/v1/links?*", route => route.fulfill({ status: 503, json: {} }), { times: 1 });
    await link(page, "Short links").click();
    await button(page, "Try again").click();
    await expect(page.getByRole("listitem")).toHaveCount(10);
    await accessible(page);
    await button(page, "Next").click();
    await expect(page.getByText("Page 2")).toBeVisible();
    await field(page, "Search").fill("repl");
    await button(page, "Search").click();
    await expect(page.getByRole("listitem")).toHaveCount(1);
    await field(page, "Status").selectOption("ACTIVE");
    await expect(page.getByText(/No matches/)).toBeVisible();
    await field(page, "Status").selectOption("DISABLED");
    const saved = page.getByRole("link", { name: /Replacement/ });
    await expect(saved).toContainText(stored);
    await expect(saved.locator("img")).toHaveCount(0);
    await saved.click();
    page.once("dialog", dialog => dialog.accept());
    await button(page, "Delete").click();
    await expect(page.getByRole("listitem")).toHaveCount(10);
  } finally {
    await cleanup(email);
  }
});

test("email verification and password recovery handle unverified users and spent tokens", async ({ page }) => {
  const email = randomUUID() + "@example.test";
  try {
    await page.goto("/register");
    await expect(button(page, "Create account")).toBeVisible();
    await accessible(page);
    await field(page, "Email address").fill(email);
    await page.getByLabel("Password").fill(password);
    await button(page, "Create account").click();
    await expect(page.getByRole("status")).toContainText("Check your email");
    const verification = await mailbox(email, "Verify your email");
    await login(page, email);
    await expect(link(page, "Resend verification email")).toBeVisible();
    await link(page, "Create QR code").click();
    await expect(page.getByText("Verify your email before creating", { exact: false })).toBeVisible();
    await page.goto(verification);
    await expect(button(page, "Verify email")).toBeVisible();
    await accessible(page);
    await button(page, "Verify email").click();
    await expect(page.getByRole("status")).toContainText("Email verified");
    expect(page.url()).not.toContain("#");
    await page.goto("/login");
    await page.goto(verification);
    await button(page, "Verify email").click();
    await expect(page.getByRole("alert")).toContainText("expired or invalid");
    await expect(link(page, "Resend verification email")).toBeVisible();
    await page.goto("/password-reset");
    await field(page, "Email address").fill(email);
    await button(page, "Send reset link").click();
    await expect(page.getByRole("status")).toContainText("check your inbox");
    const reset = await mailbox(email, "Reset your password");
    await page.goto(reset);
    await page.getByLabel("New password").fill(password + "2");
    await accessible(page);
    await button(page, "Update password").click();
    await expect(page.getByRole("status")).toContainText("Password updated");
    await page.goto("/login");
    await page.goto(reset);
    await page.getByLabel("New password").fill(password);
    await button(page, "Update password").click();
    await expect(page.getByRole("alert")).toContainText("expired or invalid");
    await expect(link(page, "Request a new reset link")).toBeVisible();
    await login(page, email, password + "2");
    await button(page, "Sign out").click();
    await expect(page).toHaveURL("/");
  } finally {
    await cleanup(email);
  }
});

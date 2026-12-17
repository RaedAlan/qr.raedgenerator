import { expect, test } from "@playwright/test";
import { readinessPath } from "@smart-qr/shared";

test("the status page retries through the live API after an outage", async ({ page }) => {
  await page.route(readinessPath, (route) => route.fulfill({
    status: 503,
    json: { status: "database-unavailable" },
  }), { times: 1 });
  await page.goto("/status");
  const status = page.getByRole("status");
  await expect(status).toContainText("Database unavailable");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(status).toHaveText("API and database connected");
});

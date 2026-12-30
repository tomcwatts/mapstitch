import { expect, test } from "@playwright/test";

test("page recovers when its code is briefly missing after a deploy", async ({ page }) => {
  let misses = 0;
  await page.route(/\/assets\/.*\.js$/, async (route) => {
    if (misses >= 2) return route.continue();
    misses += 1;
    return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Add stop" })).toBeVisible({ timeout: 20_000 });
  expect(misses).toBe(2);
});

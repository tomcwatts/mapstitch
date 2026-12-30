import { expect, test } from "@playwright/test";

const blankPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQImWNgYGAAAAAEAAHiIbwzAAAAAElFTkSuQmCC",
  "base64",
);

async function stubTiles(page: import("@playwright/test").Page) {
  await page.route(/tiles\.openfreemap\.org\/styles\//, async (route) => {
    await route.fulfill({
      status: 200,
      json: { version: 8, sources: {}, layers: [{ id: "background", type: "background" }] },
    });
  });
  await page.route(/tile\.openstreetmap\.org/, async (route) => {
    await route.fulfill({
      status: 200,
      body: blankPng,
      headers: { "Content-Type": "image/png" },
    });
  });
}

test("picking a search result adds it as a stop", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");

  const searchInput = page.getByLabel("Search for a place");
  await searchInput.fill("Golden Gate Bridge, SF");

  await expect(page.getByRole("listbox")).toBeVisible();
  const firstResult = page.getByRole("button").filter({ hasText: "Golden Gate Bridge" }).first();
  await expect(firstResult).toBeVisible();

  let searches = 0;
  page.on("request", (request) => {
    if (request.url().includes("/v1/geocode")) searches += 1;
  });
  await firstResult.click();

  await expect(searchInput).toHaveValue("");
  await expect(page.locator(".builder-stop-row")).toHaveText(/Golden Gate Bridge/);
  await expect(page.locator(".stop-marker")).toHaveCount(1);
  await expect(page.getByText("Added Golden Gate Bridge.")).toBeVisible();
  // Picking a place must not search again, which would reopen the list over the map.
  await page.waitForTimeout(1000);
  await expect(page.getByRole("listbox")).toBeHidden();
  expect(searches).toBe(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".builder-stop-row")).toHaveCount(0);
});

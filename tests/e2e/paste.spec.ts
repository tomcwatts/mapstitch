import { expect, test, type Page } from "@playwright/test";

async function openPaste(page: Page, stops: unknown[], reader = "ai") {
  await page.route(/tiles\.openfreemap\.org/, (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route("**/v1/plan-text", (route) =>
    route.fulfill({ json: { title: "London Day", area: "London, England, United Kingdom", stops, reader } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Paste your plan" }).click();
  await page.getByLabel("Your plan", { exact: true }).fill("Tate, then the cafe, then the market");
  await page.getByRole("button", { name: "Make my map" }).click();
}

const tate = { name: "Tate Modern", note: "9am", lat: 51.5076, lng: -0.0994 };
const market = { name: "Borough Market", lat: 51.5055, lng: -0.0905 };

test("a pasted plan becomes a map, and a missing place goes back in its spot", async ({ page }) => {
  await openPaste(page, [tate, { name: "Nowhere-ish Cafe", note: "cake" }, market]);

  const rows = page.locator("[data-stop-id]");
  await expect(rows).toHaveCount(2);
  await expect(page.getByLabel("Map name")).toHaveValue("London Day");
  await expect(rows.first()).toContainText("9am");

  await page.route("**/v1/geocode?**", (route) =>
    route.fulfill({
      json: [{ place_id: 1, display_name: "The Cafe, London", lat: "51.5065", lon: "-0.095" }],
    }),
  );
  await page.reload();
  await page.getByRole("button", { name: /Nowhere-ish Cafe Not found/ }).click();
  await page.getByRole("button", { name: /The Cafe/ }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("Nowhere-ish Cafe");
  await expect(rows.nth(1)).toContainText("cake");
  await expect(page.getByRole("region", { name: "Places to check" })).toHaveCount(0);
});

test("undo removes a pasted plan and its places to check", async ({ page }) => {
  await openPaste(page, [tate, { ...market, approximate: true }]);
  await expect(page.getByText("Only the street was found")).toBeVisible();
  await expect(page.getByText("Added 2 stops around London.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("[data-stop-id]")).toHaveCount(0);
  await expect(page.getByText("Only the street was found")).toHaveCount(0);
  // The text comes back, so they can add a city and try again.
  await page.getByRole("button", { name: "Paste your plan" }).click();
  await expect(page.getByLabel("Your plan", { exact: true })).toHaveValue(/then the cafe/);
});

test("the pasted text is kept when no places are found", async ({ page }) => {
  await openPaste(page, []);
  await expect(page.getByRole("alert")).toContainText("couldn't see any places");
  await expect(page.getByLabel("Your plan", { exact: true })).toHaveValue(/then the cafe/);
});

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

test("builder page renders core UI", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");

  await expect(page.getByRole("button", { name: "Add stop" })).toBeVisible();
  await expect(page.getByLabel("Search for a place")).toBeVisible();
  await expect(page.locator(".builder-map")).toBeVisible();
});

test("the page finishes loading when outside services never answer", async ({ page }) => {
  await page.route(
    (url) => /^https?:$/.test(url.protocol) && url.hostname !== "localhost",
    () => {},
  );

  await page.goto("/", { waitUntil: "load", timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Try an example route" })).toBeVisible();
});

test("plan created via API can be opened and viewed", async ({ page, request }) => {
  await stubTiles(page);

  const response = await request.post("/v1/plans", {
    data: {
      title: "Test Route",
      stops: [
        { name: "Stop A", lat: 37.7749, lng: -122.4194 },
        { name: "Stop B", lat: 37.7849, lng: -122.4094 },
        { name: "Stop C", lat: 37.7949, lng: -122.3994 },
      ],
      routing: "none",
    },
  });
  expect(response.ok()).toBeTruthy();
  const plan = await response.json();
  expect(plan.slug).toBeTruthy();

  await page.goto(`/p/${plan.slug}`);
  await expect(page.getByText("3 stops")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Test Route" }).first()).toBeVisible();

  const navigation = page.getByRole("group", { name: "Stop navigation" });
  await navigation.getByRole("button", { name: "Next stop" }).click();
  await expect(page.getByRole("heading", { name: "Stop 2 of 3" })).toBeVisible();
  const lastPin = page.locator(".maplibregl-marker").last();
  await navigation.getByRole("button", { name: "All stops" }).click();
  await expect(lastPin).toBeInViewport();
});

test.describe("with location allowed", () => {
  test.use({ geolocation: { latitude: 46.82, longitude: 8.4 }, permissions: ["geolocation"] });

  test("the editor shows where you are", async ({ page }) => {
    await stubTiles(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Center on me" }).click();
    await expect(page.locator(".maplibregl-user-location-dot")).toBeInViewport();
  });
});

test("the editor explains when location is blocked", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Center on me" }).click();
  await expect(page.getByRole("alert")).toContainText("Location access is off");
});

test("builder publishes and manages a map through the private edit link", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Try an example route" }).click();
  await page.getByLabel("Map name").fill("Editable Route");
  await expect(page.getByText("10 stops").first()).toBeVisible();

  await page.getByRole("button", { name: "Create share link" }).click();
  await expect(page.getByText("Your map is ready")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy private edit link" })).toBeVisible();

  const initialEntry = await page.evaluate(() => {
    const entries = JSON.parse(
      window.localStorage.getItem("mapstitch.recentManagedPlans") || "[]",
    );
    return entries[0] as { url: string; manageUrl: string };
  });
  expect(initialEntry.url).toContain("/p/");
  expect(initialEntry.manageUrl).toContain("/m/");

  await page.reload();
  await page.getByRole("button", { name: "Menu" }).click();
  const recentItem = page.getByRole("button").filter({ hasText: "Editable Route" }).first();
  await expect(recentItem).toBeVisible();
  await recentItem.click();

  await expect(page).toHaveURL(/\/m\/.+#/);
  await expect(page.getByLabel("Map name")).toHaveValue("Editable Route");
  await page.getByLabel("Map name").fill("Edited Route");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved")).toBeVisible();

  const updatedEntry = await page.evaluate(() => {
    const entries = JSON.parse(
      window.localStorage.getItem("mapstitch.recentManagedPlans") || "[]",
    );
    return entries[0] as { url: string; manageUrl: string };
  });

  await page.getByRole("button", { name: "Open map" }).first().click();
  await expect(page.getByRole("heading", { name: "Edited Route" }).first()).toBeVisible();

  await page.goto(updatedEntry.manageUrl);
  page.once("dialog", async (dialog) => {
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Delete map" }).click();
  await expect(page).toHaveURL("/");

  await page.goto(updatedEntry.url);
  await expect(page.getByText("This map has expired or been deleted.")).toBeVisible();
});

test("tapping the map adds one stop per tap until done", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Add stop" }).click();
  const map = page.locator(".builder-map");
  await map.click({ position: { x: 300, y: 300 } });
  await map.click({ position: { x: 380, y: 340 } });
  await page.getByRole("button", { name: "Done" }).click();
  await map.click({ position: { x: 460, y: 380 } });

  await expect(page.locator(".builder-stop-row")).toHaveCount(2);
  await expect(page.locator(".stop-marker")).toHaveCount(2);
});

test("a stop can be dragged to the end of the list", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();

  const rows = page.locator(".builder-stop-row");
  await expect(rows).toHaveCount(10);
  const names = page.locator(".builder-stop-label");
  const first = await names.first().innerText();

  const handle = (await page.getByLabel(/^Reorder stop 1\./).boundingBox())!;
  const list = (await page.locator(".builder-stops").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await rows.last().scrollIntoViewIfNeeded();
  await page.mouse.move(handle.x + handle.width / 2, list.y + list.height + 40, { steps: 8 });
  await page.mouse.up();

  await expect(names.last()).toHaveText(first);
});

test("editing a map just created updates it instead of making another", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();
  await page.getByRole("button", { name: "Create share link" }).click();
  await expect(page.getByText("Your map is ready")).toBeVisible();

  await page.getByLabel("Map name").fill("Second thoughts");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("button", { name: "Open map" })).toBeVisible();

  const saved = await page.evaluate(() =>
    JSON.parse(window.localStorage.getItem("mapstitch.recentManagedPlans") || "[]"),
  );
  expect(saved).toHaveLength(1);
  await page.getByRole("button", { name: "Open map" }).click();
  await expect(page.getByRole("heading", { name: "Second thoughts" })).toBeVisible();
});

test("a refresh or the back button keeps the map being made", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();
  await expect(page.locator(".builder-stop-row")).toHaveCount(10);

  await page.reload();
  await expect(page.locator(".builder-stop-row")).toHaveCount(10);

  await page.getByRole("button", { name: "Create share link" }).click();
  await expect(page.getByText(/^Online until/)).toBeVisible();
  await page.getByRole("button", { name: "Open map" }).click();
  await expect(page).toHaveTitle("Engelberg Mountain Day · Mapstitch");

  await page.goBack();
  await expect(page.locator(".builder-stop-row")).toHaveCount(10);
  await expect(page.getByText("Your map is ready")).toBeVisible();

  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "New map" }).click();
  await expect(page.getByRole("button", { name: "Try an example route" })).toBeVisible();
});

test("tapping a pin brings its stop into view in the list", async ({ page }) => {
  await stubTiles(page);
  await page.setViewportSize({ width: 402, height: 714 });
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();
  await page.getByRole("button", { name: "Create share link" }).click();
  await page.getByRole("button", { name: "Open map" }).click();

  await page.getByRole("button", { name: "All stops" }).waitFor();
  await page.locator(".maplibregl-marker", { hasText: /^10$/ }).click();
  await expect(page.getByRole("heading", { name: "Stop 10 of 10" })).toBeVisible();
  await expect(page.locator('[data-stop-index="9"] .map-stop-main')).toBeInViewport({ ratio: 1 });
});

test("unknown addresses offer a way back", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await page.getByRole("link", { name: "Make a map" }).click();
  await expect(page.getByRole("button", { name: "Try an example route" })).toBeVisible();
});

test("stops at the same place share a pin that steps through them", async ({ page }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();
  await expect(page.locator(".stop-marker")).toHaveCount(8);
  await page.getByRole("button", { name: "Create share link" }).click();
  await page.getByRole("button", { name: "Open map" }).click();

  const pin = page.locator(".stop-marker.is-group");
  await expect(pin.locator(".stop-marker-number")).toHaveText(["1", "5", "8"]);
  for (const stop of [1, 5, 8, 1]) {
    await pin.click();
    await expect(page.getByRole("heading", { name: `Stop ${stop} of 10` })).toBeVisible();
    await expect(pin.locator(".is-current")).toHaveText(String(stop));
  }
});

test("only the browser that made a map offers to edit it", async ({ page, browser }) => {
  await stubTiles(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try an example route" }).click();
  await page.getByRole("button", { name: "Create share link" }).click();
  await page.getByRole("button", { name: "Open map" }).click();
  await page.getByRole("link", { name: "Edit map" }).waitFor();

  const visitor = await (await browser.newContext()).newPage();
  await stubTiles(visitor);
  await visitor.goto(page.url());
  await expect(visitor.getByRole("button", { name: "All stops" })).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Edit map" })).toHaveCount(0);
  await visitor.context().close();

  // On a slow connection, typing has to wait for the map instead of being overwritten by it.
  await page.route("**/manage", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.getByRole("link", { name: "Edit map" }).click();
  await expect(page.getByLabel("Map name")).toBeDisabled();
  await page.getByLabel("Map name").fill("Renamed day");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Open map" }).click();
  await expect(page.getByRole("heading", { name: "Renamed day" })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 402, height: 714 }, isMobile: true, hasTouch: true });

  test("swiping the panel sideways changes stops", async ({ page }) => {
    await stubTiles(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Try an example route" }).click();
    await page.getByRole("button", { name: "Create share link" }).click();
    await page.getByRole("button", { name: "Open map" }).click();
    const sheet = page.locator(".map-sheet");
    const heading = sheet.getByRole("heading");
    await expect(heading).toHaveText("Stop 1 of 10");
    await page.waitForTimeout(500);

    const touch = await page.context().newCDPSession(page);
    const swipe = async (from: [number, number], to: [number, number]) => {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: from[0], y: from[1] }],
      });
      for (let step = 1; step <= 8; step += 1) {
        const x = from[0] + ((to[0] - from[0]) * step) / 8;
        const y = from[1] + ((to[1] - from[1]) * step) / 8;
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
        await page.waitForTimeout(16);
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const top = (await sheet.boundingBox())!.y;

    // Across the list, then across the handle.
    await swipe([300, top + 110], [120, top + 118]);
    await expect(heading).toHaveText("Stop 2 of 10");
    await swipe([300, top + 12], [120, top + 20]);
    await expect(heading).toHaveText("Stop 3 of 10");
    await swipe([120, top + 110], [300, top + 104]);
    await expect(heading).toHaveText("Stop 2 of 10");
    expect((await sheet.boundingBox())!.y).toBeCloseTo(top, 0);

    // Scrolling and resizing leave the stop alone.
    await swipe([200, top + 200], [215, top + 90]);
    await swipe([200, top + 12], [215, top - 200]);
    await expect.poll(async () => (await sheet.boundingBox())!.y).toBeLessThan(top - 100);
    await expect(heading).toHaveText("Stop 2 of 10");
  });
});

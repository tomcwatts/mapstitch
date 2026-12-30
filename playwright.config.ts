import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  // Without a graphics card, closing a page that has drawn a map can take 5 seconds.
  expect: { timeout: 15_000 },
  retries: 1,
  use: {
    baseURL: process.env.TEST_BASE_URL || "http://localhost:3100",
    headless: true,
    trace: "retain-on-failure",
    // Draw the map in software, so tests can tap it without a graphics card.
    launchOptions: {
      args: ["--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
    },
  },
});

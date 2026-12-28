import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3210";

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL,
    browserName: "chromium",
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: {
    command: "bun run dev --hostname 127.0.0.1 --port 3210",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { ECHOWEAVE_MOCK: "true", NEXT_TELEMETRY_DISABLED: "1" },
  },
});

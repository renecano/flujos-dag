import { defineConfig, devices } from "@playwright/test";

const port = 3107;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure", launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "movil", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `npm run build && npm start -- -p ${port}`,
    port,
    timeout: 180_000,
    env: { ANTHROPIC_API_KEY: "", APP_ACCESS_CODE: "" },
  },
});

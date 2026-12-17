import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:5174";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL },
  webServer: [
    {
      command: "node --import tsx apps/api/src/server.ts",
      url: "http://127.0.0.1:3100/api/v1/ready",
    },
    { command: "npm run dev -w @smart-qr/web", url: baseURL },
  ],
});

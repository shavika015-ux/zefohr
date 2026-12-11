// import { defineConfig, devices } from "@playwright/test";
// import { existsSync } from "node:fs";

// export default defineConfig({
//   testDir: "./tests",
//   testMatch: "**/*.spec.ts",
//   outputDir: "../../generated-artifacts/platform-web-tests",
//   use: {
//     baseURL: process.env.PLATFORM_TEST_URL ?? "http://127.0.0.1:5173",
//     trace: "retain-on-failure",
//     // 's browser wrapper supplies its Nix runtime libraries.
//     launchOptions: existsSync("/repl/tools/bin/chromium")
//       ? { executablePath: "/repl/tools/bin/chromium" }
//       : {},
//   },
//   projects: [
//     { name: "desktop", use: { ...devices["Desktop Chrome"] } },
//     { name: "mobile", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } },
//   ],
//   reporter: "list",
// });
export {};

/** The Playwright configuration behind `foundryvtt-e2e test`. */
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

import { loadConfig } from "./config.ts";
import { readPackage } from "./server/index.ts";
import { licensePath, listBuilds, openStore, resolveBuild } from "./store/index.ts";
import type { FoundryTarget } from "./test.ts";

const file = process.env["FOUNDRYVTT_E2E_CONFIG"];
if (file === undefined) throw new Error("Run Playwright through: foundryvtt-e2e test");

const config = await loadConfig(file);
const docker = process.env["FOUNDRYVTT_E2E_DOCKER"] === "1";
const versions = process.env["FOUNDRYVTT_E2E_VERSIONS"]?.split(",") ?? config.foundry;
const store = openStore();
const builds = listBuilds(store);
const packages = config.packages.map(readPackage);

export default defineConfig<object, { foundryTarget: FoundryTarget | undefined }>({
  testDir: config.testDir,
  testMatch: "**/*.test.ts",
  outputDir: join(config.testDir, "test-results"),
  reporter: "list",
  // Starting a server and logging in several users has to fit in one test.
  timeout: 60_000,
  // Each worker runs a Foundry server and several browsers.
  workers: 2,
  use: {
    channel: "chrome",
    screenshot: "only-on-failure",
    viewport: { width: 1400, height: 900 },
  },
  projects: versions.map((wanted) => {
    const build = resolveBuild(builds, wanted);
    return {
      name: `foundry-${build.version}`,
      use: {
        foundryTarget: {
          build,
          license: licensePath(store, docker ? "docker" : "direct"),
          docker,
          packages,
          // Shorter than the time limit of a test, so that the reason is reported.
          timeoutMs: 45_000,
          shareWorld: config.shareWorld,
          language: config.language,
        },
      },
    };
  }),
});

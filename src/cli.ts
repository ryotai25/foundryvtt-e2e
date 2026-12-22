#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { loadConfig } from "./config.ts";
import {
  importLicense,
  inNodeRange,
  installZip,
  isSupported,
  licensePath,
  listBuilds,
  openStore,
  resolveBuild,
} from "./store/index.ts";

const USAGE = `Usage:
  foundry-live-test install <zip>     Extract a Foundry zip and register it
  foundry-live-test license <file>    Import a license.json signed on this machine
  foundry-live-test test [--config <file>] [-- <playwright options>]
                                      Run the tests (default: foundry.config.ts)
`;

const store = openStore();

function install(zip: string): void {
  const { build, added } = installZip(store, zip);
  console.log(
    added
      ? `Installed Foundry ${build.version} in ${build.path}`
      : `Foundry ${build.version} is already installed; nothing changed`,
  );
  if (!isSupported(build)) {
    console.warn(`Warning: Foundry ${build.version} (${build.channel}) is not a supported build`);
  }
}

async function test(configFile: string, playwrightArgs: readonly string[]): Promise<number> {
  const file = resolve(configFile);
  if (!existsSync(file)) throw new Error(`No configuration file at ${file}`);
  // Report configuration problems here, where they are not buried in Playwright's output.
  const config = await loadConfig(file);
  const builds = listBuilds(store);
  for (const version of config.foundry) {
    const build = resolveBuild(builds, version);
    if (build.nodeRange !== undefined && !inNodeRange(build.nodeRange, process.version)) {
      console.warn(
        `Warning: Foundry ${build.version} asks for Node ${build.nodeRange}, ` +
          `but this is ${process.version}`,
      );
    }
  }
  if (!existsSync(licensePath(store))) {
    throw new Error("No license signature. Run: foundry-live-test license <file>");
  }

  const cli = join(
    dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")),
    "cli.js",
  );
  const playwrightConfig = fileURLToPath(
    new URL(`./playwright.config${extname(import.meta.url)}`, import.meta.url),
  );
  const { status } = spawnSync(
    process.execPath,
    [cli, "test", `--config=${playwrightConfig}`, ...playwrightArgs],
    { stdio: "inherit", env: { ...process.env, FOUNDRY_LIVE_TEST_CONFIG: file } },
  );
  return status ?? 1;
}

async function main(args: readonly string[]): Promise<number> {
  const separator = args.indexOf("--");
  const own = separator === -1 ? args : args.slice(0, separator);
  const passed = separator === -1 ? [] : args.slice(separator + 1);
  const { values, positionals } = parseArgs({
    args: [...own],
    allowPositionals: true,
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  const [command, operand, ...rest] = positionals;
  if (values.help === true) {
    console.log(USAGE);
    return 0;
  }
  if (rest.length === 0) {
    if (command === "install" && operand !== undefined) {
      install(operand);
      return 0;
    }
    if (command === "license" && operand !== undefined) {
      importLicense(store, operand);
      console.log(`Imported the signature to ${licensePath(store)}`);
      return 0;
    }
    if (command === "test" && operand === undefined) {
      return test(values.config ?? "foundry.config.ts", passed);
    }
  }
  console.error(USAGE);
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

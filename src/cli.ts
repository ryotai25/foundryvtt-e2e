#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { assertModulePackage, loadConfig } from "./config.ts";
import { readJsonObject, requireString } from "./json.ts";
import {
  ensureImage,
  missingPacks,
  type PackageSource,
  readPackage,
  signLicense,
} from "./server/index.ts";
import {
  copySources,
  type FoundryBuild,
  importLicense,
  inNodeRange,
  installZip,
  isSupported,
  keptDataPath,
  licensePath,
  listBuilds,
  openStore,
  resolveBuild,
  saveLicense,
  SOURCE_FOLDERS,
} from "./store/index.ts";
import { splitTestArgs } from "./test-args.ts";
import { up } from "./up.ts";

const USAGE = `Usage: foundryvtt-e2e <command> [options]

  install <zip>       Extract a Foundry zip and register it
  license [<file>]    Import a signed license.json, or sign one in the browser
  test [<args>]       Run the tests, passing any other option to Playwright
  up                  Start the environment of the tests, to use by hand
  source [<folder>]   Copy Foundry's client and common sources (default: foundry)
  init                Create a configuration and a first test

Options:
  --config <file>     Configuration file (default: foundry.config.ts)
  --foundry <version> Foundry version, such as 14 or 14.371 (default: from the configuration).
                      "test" takes several, separated by commas
  --docker            Run Foundry in Docker (test, up, license)
  --keep              Keep the world for the next time (up)
  --port <number>     Port to listen on (up)
`;

interface Options {
  readonly config: string;
  readonly foundry: string | undefined;
  readonly docker: boolean;
  readonly keep: boolean;
  readonly port: number | undefined;
}

const store = openStore();

function warnAboutNode(build: FoundryBuild): void {
  if (build.nodeRange === undefined) return;
  let suitable = false;
  try {
    suitable = inNodeRange(build.nodeRange, process.version);
  } catch {
    // A range this tool cannot read. Say what it is and let the user judge.
  }
  if (suitable) return;
  console.warn(
    `Warning: Foundry ${build.version} asks for Node ${build.nodeRange}, ` +
      `and this is ${process.version}`,
  );
}

/** Read the packages, and point out what was probably forgotten. */
function readPackages(paths: readonly string[]): PackageSource[] {
  return paths.map((path) => {
    const found = readPackage(path);
    for (const pack of missingPacks(found)) {
      console.warn(`Warning: ${found.id} has no ${pack} yet, so that compendium will be empty`);
    }
    return found;
  });
}

/** Get everything ready that would take too long, or be hard to read, once Foundry starts. */
function prepareLaunch(build: FoundryBuild, docker: boolean): void {
  if (docker) ensureImage(build);
  else warnAboutNode(build);
}

/** The version named on the command line, else the first one in the configuration, else v14. */
async function chooseBuild({ foundry, config }: Options): Promise<FoundryBuild> {
  const wanted =
    foundry ?? (existsSync(config) ? (await loadConfig(config)).foundry[0] : undefined) ?? "14";
  return resolveBuild(listBuilds(store), wanted);
}

function requireLicense(docker: boolean): string {
  const file = licensePath(store, docker ? "docker" : "direct");
  if (existsSync(file)) return file;
  const flag = docker ? " --docker" : "";
  throw new Error(`No license signature. Run: foundryvtt-e2e license${flag}`);
}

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

async function license(file: string | undefined, options: Options): Promise<void> {
  if (file !== undefined) {
    const use = importLicense(store, file);
    console.log(`Imported the signature for ${use === "direct" ? "direct launch" : "Docker"}`);
    return;
  }
  const build = await chooseBuild(options);
  prepareLaunch(build, options.docker);
  const interrupted = new AbortController();
  process.once("SIGINT", () => {
    interrupted.abort();
  });
  const text = await signLicense(
    build,
    options.docker,
    (url) => {
      console.log(`Open ${url} in a browser, enter your license key and accept the agreement.`);
      console.log("Waiting. Press Ctrl+C to give up.");
    },
    interrupted.signal,
  );
  saveLicense(store, options.docker ? "docker" : "direct", text);
  console.log("Saved the signature");
}

async function test(options: Options, playwrightArgs: readonly string[]): Promise<number> {
  const { config: file, docker, foundry } = options;
  // Report configuration problems here, where they are not buried in Playwright's output.
  const { foundry: configured, packages, testDir } = await loadConfig(file);
  const versions = foundry?.split(",") ?? configured;
  assertModulePackage(dirname(file));
  assertModulePackage(testDir);
  readPackages(packages);
  requireLicense(docker);
  const builds = listBuilds(store);
  for (const version of versions) {
    const build = resolveBuild(builds, version);
    prepareLaunch(build, docker);
  }

  const playwright = createRequire(import.meta.url).resolve("@playwright/test/package.json");
  const config = new URL(`./playwright.config${extname(import.meta.url)}`, import.meta.url);
  const playwrightRun = spawn(
    process.execPath,
    [
      join(dirname(playwright), "cli.js"),
      "test",
      `--config=${fileURLToPath(config)}`,
      ...playwrightArgs,
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        FOUNDRYVTT_E2E_CONFIG: file,
        FOUNDRYVTT_E2E_DOCKER: docker ? "1" : "0",
        FOUNDRYVTT_E2E_VERSIONS: versions.join(","),
      },
    },
  );
  // Ctrl+C reaches Playwright too. Wait for it to stop the servers.
  process.on("SIGINT", () => undefined);
  await once(playwrightRun, "exit");
  return playwrightRun.exitCode ?? 1;
}

async function startUp(options: Options): Promise<void> {
  const { docker, keep, port, config } = options;
  const build = await chooseBuild(options);
  const packages = readPackages((await loadConfig(config)).packages);
  const [first] = packages;
  if (keep && docker) throw new Error("--keep works with direct launch only, not with --docker");
  if (keep && first === undefined) throw new Error("--keep needs at least one package");
  const signature = requireLicense(docker);
  prepareLaunch(build, docker);
  await up({
    build,
    license: signature,
    packages,
    docker,
    hotReload: true,
    ...(port === undefined ? {} : { port }),
    ...(keep && first !== undefined
      ? { dataPath: keptDataPath(store, first.id, build.generation) }
      : {}),
  });
}

async function source(folder: string, options: Options): Promise<void> {
  const target = resolve(folder);
  // Foundry may not be redistributed, so its sources must never end up in a commit.
  for (const name of SOURCE_FOLDERS) {
    const { status } = spawnSync("git", ["check-ignore", "--quiet", join(target, name)], {
      cwd: existsSync(target) ? target : process.cwd(),
    });
    if (status !== 0) {
      throw new Error(`${join(target, name)} is not ignored by git. Add it to .gitignore first.`);
    }
  }
  const build = await chooseBuild(options);
  copySources(build, target);
  console.log(`Copied the client and common sources of Foundry ${build.version} to ${target}`);
}

function init(options: Options): void {
  const manifest = fileURLToPath(new URL("../package.json", import.meta.url));
  const packageName = requireString(readJsonObject(manifest), "name", manifest);
  const files = {
    [options.config]: `import { defineConfig } from "${packageName}";

export default defineConfig({
  foundry: ["14"],
  packages: [{ path: "." }],
});
`,
    [join(dirname(options.config), "tests", "e2e", "join.test.ts")]:
      `import { expect, test } from "${packageName}";

test("a player can join", async ({ foundry }) => {
  const player = await foundry.join({ name: "Player", role: "PLAYER" });
  await expect(player.locator("#sidebar")).toBeVisible();
});
`,
  };
  const existing = Object.keys(files).find((file) => existsSync(file));
  if (existing !== undefined) throw new Error(`${existing} already exists; nothing was written`);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(`Created ${relative(process.cwd(), file)}`);
  }
}

async function main(args: readonly string[]): Promise<number> {
  const { own, passed } = args[0] === "test" ? splitTestArgs(args) : { own: args, passed: [] };
  const { values, positionals } = parseArgs({
    args: [...own],
    allowPositionals: true,
    options: {
      config: { type: "string", default: "foundry.config.ts" },
      foundry: { type: "string" },
      docker: { type: "boolean", default: false },
      keep: { type: "boolean", default: false },
      port: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const port = values.port === undefined ? undefined : Number(values.port);
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65_536)) {
    throw new Error(`"${values.port ?? ""}" is not a port number`);
  }
  const options: Options = {
    config: resolve(values.config),
    foundry: values.foundry,
    docker: values.docker,
    keep: values.keep,
    port,
  };
  const [command, operand, ...rest] = positionals;
  if (rest.length === 0) {
    if (command === "license") {
      await license(operand, options);
      return 0;
    }
    if (command === "source") {
      await source(operand ?? "foundry", options);
      return 0;
    }
    if (command === "install" && operand !== undefined) {
      install(operand);
      return 0;
    }
    if (operand === undefined) {
      if (command === "test") return test(options, passed);
      if (command === "up") {
        await startUp(options);
        return 0;
      }
      if (command === "init") {
        init(options);
        return 0;
      }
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

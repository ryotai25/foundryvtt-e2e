import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { isObject, readJsonObject } from "./json.ts";

export interface FoundryConfig {
  /** Versions to test on: "14" for the newest installed v14 build, "14.366" for that build. */
  readonly foundry: readonly string[];
  /** Folders of the packages under test, relative to the configuration file. */
  readonly packages: readonly { readonly path: string }[];
  /** A real system to use in place of the empty one. */
  readonly system?: { readonly path: string };
  /** Where the tests are, relative to the configuration file. Defaults to "tests/live". */
  readonly testDir?: string;
  /** Interface language, such as "ja". Its translation module has to be among the packages. */
  readonly language?: string;
  /** Keep one world for all test files of a worker instead of one per file. */
  readonly shareWorld?: boolean;
}

export function defineConfig(config: FoundryConfig): FoundryConfig {
  return config;
}

export interface ResolvedConfig {
  readonly foundry: readonly string[];
  readonly packages: readonly string[];
  readonly testDir: string;
  readonly shareWorld: boolean;
  readonly language: string | undefined;
}

const KEYS = new Set(["foundry", "packages", "system", "testDir", "shareWorld", "language"]);

/** Check a configuration and make its paths absolute. */
export function resolveConfig(value: unknown, file: string): ResolvedConfig {
  const fail = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  if (!isObject(value)) return fail("the default export must be a configuration object");
  const extra = Object.keys(value).find((key) => !KEYS.has(key));
  if (extra !== undefined) return fail(`unknown option "${extra}"`);

  const base = dirname(file);
  const packagePath = (entry: unknown): string =>
    isObject(entry) && typeof entry["path"] === "string"
      ? resolve(base, entry["path"])
      : fail("every package needs a path");
  const { foundry, packages, system, testDir = "tests/live", shareWorld = false, language } = value;
  if (
    !Array.isArray(foundry) ||
    foundry.length === 0 ||
    !foundry.every((version): version is string => typeof version === "string")
  ) {
    return fail('"foundry" must list at least one version, such as ["14"]');
  }
  if (!Array.isArray(packages)) return fail('"packages" must be an array');
  const listed: readonly unknown[] = packages;
  if (typeof testDir !== "string") return fail('"testDir" must be a string');
  if (typeof shareWorld !== "boolean") return fail('"shareWorld" must be true or false');
  if (language !== undefined && typeof language !== "string") {
    return fail('"language" must be a string');
  }
  return {
    foundry,
    packages: [...listed, ...(system === undefined ? [] : [system])].map(packagePath),
    testDir: resolve(base, testDir),
    shareWorld,
    language,
  };
}

/** Playwright reads .ts files as CommonJS unless the nearest package.json says otherwise. */
export function assertModulePackage(directory: string): void {
  let current = directory;
  while (!existsSync(join(current, "package.json"))) {
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`${directory} needs a package.json with "type": "module"`);
    }
    current = parent;
  }
  const file = join(current, "package.json");
  if (readJsonObject(file)["type"] !== "module") {
    throw new Error(`${file} needs "type": "module" for the tests in ${directory}`);
  }
}

export async function loadConfig(path: string): Promise<ResolvedConfig> {
  const file = resolve(path);
  if (!existsSync(file)) {
    throw new Error(`No configuration at ${file}. Create one with: foundry-live-test init`);
  }
  const module: unknown = await import(pathToFileURL(file).href);
  return resolveConfig(isObject(module) ? module["default"] : undefined, file);
}

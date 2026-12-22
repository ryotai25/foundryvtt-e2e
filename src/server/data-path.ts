import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

import type { FoundryBuild } from "../store/index.ts";
import type { PackageSource } from "./package-source.ts";

export const WORLD_ID = "live-test";
const STUB_SYSTEM_ID = "live-test-stub";

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** What has to happen to each part of a package, as paths relative to it. */
export interface PackageLayout {
  readonly directories: readonly string[];
  readonly links: readonly string[];
  readonly copies: readonly string[];
}

/**
 * Lay a package out as links, except for its compendium packs, which are copied. Foundry writes to
 * a pack merely by opening it, and a second server would "repair" one that the first is using.
 */
export function layOutPackage({ path, packs }: PackageSource): PackageLayout {
  const directories: string[] = [];
  const links: string[] = [];
  const copies: string[] = [];
  const visit = (directory: string): void => {
    directories.push(directory);
    for (const name of readdirSync(join(path, directory))) {
      const entry = join(directory, name);
      if (packs.includes(entry)) copies.push(entry);
      else if (packs.some((pack) => pack.startsWith(entry + sep))) visit(entry);
      else links.push(entry);
    }
  };
  visit("");
  return { directories, links, copies };
}

/** Where a package goes, relative to the data path. */
export function packageTarget({ kind, id }: PackageSource): string {
  return join("Data", `${kind}s`, id);
}

export function placePackage(source: PackageSource, target: string, withLinks: boolean): void {
  const { directories, links, copies } = layOutPackage(source);
  for (const entry of directories) mkdirSync(join(target, entry), { recursive: true });
  for (const entry of copies) {
    cpSync(join(source.path, entry), join(target, entry), { recursive: true });
  }
  if (!withLinks) return;
  for (const entry of links) {
    const from = join(source.path, entry);
    symlinkSync(from, join(target, entry), statSync(from).isDirectory() ? "junction" : "file");
  }
}

export interface DataPathOptions {
  readonly build: FoundryBuild;
  /** Left out when Foundry is started to be licensed. */
  readonly license: string | undefined;
  readonly packages: readonly PackageSource[];
  /** False if the packages are made available in another way than by links. */
  readonly withLinks: boolean;
  readonly hotReload: boolean;
}

/** Fill a data path with one empty world. A world that is already there is left alone. */
export function fillDataPath(root: string, options: DataPathOptions): void {
  const { build, license, packages, withLinks, hotReload } = options;
  const systems = packages.filter(({ kind }) => kind === "system");
  if (systems.length > 1) {
    throw new Error(`A world has one system, but got ${systems.map(({ id }) => id).join(", ")}`);
  }
  const generation = String(build.generation);
  const compatibility = { minimum: generation, verified: generation };
  for (const name of ["Config", "Logs", "Data"]) mkdirSync(join(root, name), { recursive: true });
  if (license !== undefined) copyFileSync(license, join(root, "Config", "license.json"));
  writeJson(join(root, "Config", "options.json"), { upnp: false, telemetry: false, hotReload });

  for (const kind of ["modules", "systems"]) {
    rmSync(join(root, "Data", kind), { recursive: true, force: true });
  }
  for (const source of packages) placePackage(source, join(root, packageTarget(source)), withLinks);
  if (systems.length === 0) {
    writeJson(join(root, "Data", "systems", STUB_SYSTEM_ID, "system.json"), {
      id: STUB_SYSTEM_ID,
      title: "Live Test Stub",
      description: "An empty system.",
      version: "1.0.0",
      compatibility,
    });
  }
  const world = join(root, "Data", "worlds", WORLD_ID, "world.json");
  if (existsSync(world)) return;
  writeJson(world, {
    id: WORLD_ID,
    title: "Live Test",
    description: "",
    system: systems[0]?.id ?? STUB_SYSTEM_ID,
    coreVersion: build.version,
    // Naming the build here would stop the world from opening by itself on the next build.
    compatibility,
  });
}

/** Create an empty folder for a disposable data path. The caller removes it. */
export function makeTemporaryFolder(): string {
  return mkdtempSync(join(realpathSync(tmpdir()), "foundry-live-test-"));
}

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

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

/** Tells whether two paths are the same folder, whatever their case and through links. */
function identity(path: string): string | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat === undefined ? undefined : `${stat.dev}:${stat.ino}`;
}

/**
 * Lay a package out as links, except for what Foundry writes to: its compendium packs and its
 * storage folder. These are copied. Foundry changes a pack merely by opening it, and a second
 * server would "repair" one that the first is using.
 */
export function layOutPackage({ path, packs }: PackageSource): PackageLayout {
  const copied = new Set<string>();
  const parents = new Set<string>();
  for (const pack of [...packs, "storage"]) {
    const id = identity(join(path, pack));
    if (id !== undefined) copied.add(id);
    // Foundry creates a pack that is missing, so its folder must not be a link either.
    for (let parent = dirname(pack); parent !== "."; parent = dirname(parent)) {
      const parentId = identity(join(path, parent));
      if (parentId !== undefined) parents.add(parentId);
    }
  }
  const directories: string[] = [];
  const links: string[] = [];
  const copies: string[] = [];
  const visit = (directory: string): void => {
    directories.push(directory);
    for (const name of readdirSync(join(path, directory))) {
      const entry = join(directory, name);
      const id = identity(join(path, entry));
      // A dangling link has no identity, and is of no use to Foundry either.
      if (id === undefined) continue;
      if (copied.has(id)) copies.push(entry);
      else if (parents.has(id)) visit(entry);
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

/**
 * Put a package into a data path. In a data path that was kept, links are renewed, while copies are
 * left alone because they may hold what the user added.
 */
export function placePackage(source: PackageSource, target: string, withLinks: boolean): void {
  const { directories, links, copies } = layOutPackage(source);
  for (const directory of directories) {
    const folder = join(target, directory);
    mkdirSync(folder, { recursive: true });
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) unlinkSync(join(folder, entry.name));
    }
  }
  for (const entry of copies) {
    const to = join(target, entry);
    if (!existsSync(to)) {
      cpSync(join(source.path, entry), to, { recursive: true, dereference: true });
    }
  }
  if (!withLinks) return;
  for (const entry of links) {
    const from = join(source.path, entry);
    const to = join(target, entry);
    if (existsSync(to)) {
      throw new Error(
        `${to} holds data that was kept, but now belongs to the package. ` +
          `Move what you need out of ${target}, then delete it.`,
      );
    }
    symlinkSync(from, to, statSync(from).isDirectory() ? "junction" : "file");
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

/**
 * Claim a data path that is kept between runs, before touching anything in it. Returns a function
 * that gives it up.
 */
export function claimDataPath(root: string): () => void {
  mkdirSync(root, { recursive: true });
  const file = join(root, "foundry-live-test.lock");
  if (existsSync(file)) {
    const owner = Number(readFileSync(file, "utf8"));
    if (isRunning(owner))
      throw new Error(`${root} is in use by process ${owner}, according to ${file}`);
    rmSync(file);
  }
  // Fails if another process claimed it in the meantime.
  writeFileSync(file, String(process.pid), { flag: "wx" });
  return () => {
    rmSync(file, { force: true });
  };
}

function isRunning(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Without permission to signal it, the process still exists.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** Create an empty folder for a disposable data path. The caller removes it. */
export function makeTemporaryFolder(): string {
  return mkdtempSync(join(realpathSync(tmpdir()), "foundry-live-test-"));
}

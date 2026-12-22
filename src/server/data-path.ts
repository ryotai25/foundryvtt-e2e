import {
  copyFileSync,
  cpSync,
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

/**
 * Recreate a package folder out of links, copying only its compendium packs. Foundry writes to a
 * pack merely by opening it, and a second server would "repair" one that the first is using.
 */
export function linkPackage(source: PackageSource, target: string): void {
  const visit = (relative: string): void => {
    mkdirSync(join(target, relative), { recursive: true });
    for (const name of readdirSync(join(source.path, relative))) {
      const entry = join(relative, name);
      const from = join(source.path, entry);
      const to = join(target, entry);
      if (source.packs.includes(entry)) cpSync(from, to, { recursive: true });
      else if (source.packs.some((pack) => pack.startsWith(entry + sep))) visit(entry);
      else symlinkSync(from, to, statSync(from).isDirectory() ? "junction" : "file");
    }
  };
  visit("");
}

export interface DataPathOptions {
  readonly build: FoundryBuild;
  readonly license: string;
  readonly packages: readonly PackageSource[];
}

/** Create a new data path holding one empty world. The caller removes it. */
export function createDataPath({ build, license, packages }: DataPathOptions): string {
  const systems = packages.filter(({ kind }) => kind === "system");
  if (systems.length > 1) {
    throw new Error(`A world has one system, but got ${systems.map(({ id }) => id).join(", ")}`);
  }
  const root = mkdtempSync(join(realpathSync(tmpdir()), "foundry-live-test-"));
  try {
    const generation = String(build.generation);
    const compatibility = { minimum: generation, verified: generation };
    mkdirSync(join(root, "Config"));
    mkdirSync(join(root, "Logs"));
    copyFileSync(license, join(root, "Config", "license.json"));
    writeJson(join(root, "Config", "options.json"), { upnp: false, telemetry: false });

    for (const source of packages)
      linkPackage(source, join(root, "Data", `${source.kind}s`, source.id));
    if (systems.length === 0) {
      writeJson(join(root, "Data", "systems", STUB_SYSTEM_ID, "system.json"), {
        id: STUB_SYSTEM_ID,
        title: "Live Test Stub",
        description: "An empty system.",
        version: "1.0.0",
        compatibility,
      });
    }
    writeJson(join(root, "Data", "worlds", WORLD_ID, "world.json"), {
      id: WORLD_ID,
      title: "Live Test",
      description: "",
      system: systems[0]?.id ?? STUB_SYSTEM_ID,
      coreVersion: build.version,
      // Naming the build here would stop the world from opening by itself on the next build.
      compatibility,
    });
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

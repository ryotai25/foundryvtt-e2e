import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";

import { readJsonObject, requireString } from "../json.ts";
import { type FoundryBuild, readBuild } from "./build.ts";

/** Where extracted apps and license signatures live. */
export interface Store {
  readonly root: string;
}

export function openStore(root?: string): Store {
  const { FOUNDRY_LIVE_TEST_HOME: override, XDG_DATA_HOME: data } = process.env;
  return {
    root: root ?? override ?? join(data ?? join(homedir(), ".local", "share"), "foundry-live-test"),
  };
}

const appRoot = (store: Store): string => join(store.root, "app");

/** The folder with main.mjs: the root of the Node package, or resources/app in the Linux one. */
function findApp(directory: string): string | undefined {
  return [directory, join(directory, "resources", "app")].find((candidate) =>
    existsSync(join(candidate, "main.mjs")),
  );
}

export function listBuilds(store: Store): FoundryBuild[] {
  if (!existsSync(appRoot(store))) return [];
  return readdirSync(appRoot(store))
    .filter((name) => /^\d+\.\d+$/.test(name))
    .flatMap((name) => {
      const app = findApp(join(appRoot(store), name));
      return app === undefined ? [] : [readBuild(app)];
    });
}

export interface Installed {
  readonly build: FoundryBuild;
  /** False if this build was there already, in which case nothing changed. */
  readonly added: boolean;
}

/** Extract a Foundry zip into the store, next to any other builds. */
export function installZip(store: Store, zip: string): Installed {
  if (!existsSync(zip)) throw new Error(`No such file: ${zip}`);
  mkdirSync(appRoot(store), { recursive: true });
  const staging = mkdtempSync(join(appRoot(store), ".extracting-"));
  try {
    if (process.platform === "win32") execFileSync("tar", ["-xf", zip, "-C", staging]);
    else execFileSync("unzip", ["-q", zip, "-d", staging]);
    const app = findApp(staging);
    if (app === undefined) {
      throw new Error(`${zip} has no main.mjs. Download the "Node.js" package of Foundry.`);
    }
    // A browser marks its downloads, extraction copies the mark, and macOS then refuses to load
    // the native LevelDB module.
    if (process.platform === "darwin") {
      execFileSync("xattr", ["-dr", "com.apple.quarantine", staging]);
    }
    const { version } = readBuild(app);
    const target = join(appRoot(store), version);
    const added = !existsSync(target);
    if (added) renameSync(staging, target);
    const installed = findApp(target);
    if (installed === undefined) throw new Error(`${target} is incomplete; delete it and retry`);
    return { build: readBuild(installed), added };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export type LicenseUse = "direct" | "docker";

export function licensePath(store: Store, use: LicenseUse): string {
  return join(store.root, "license", use, "license.json");
}

/** The host name a signature belongs to, if the file records it. */
export function readLicenseHost(file: string): string | undefined {
  const { host } = readJsonObject(file);
  return typeof host === "string" && host !== "" ? host : undefined;
}

/**
 * Copy a signed license.json into the store. One signed on this machine is for direct launch; any
 * other can be used in Docker, where the container takes on the host name it was signed for.
 */
export function importLicense(store: Store, source: string): LicenseUse {
  const license = readJsonObject(source);
  requireString(license, "license", source);
  requireString(license, "signature", source);
  const use = readLicenseHost(source) === hostname() ? "direct" : "docker";
  saveLicense(store, use, readFileSync(source, "utf8"));
  return use;
}

export function saveLicense(store: Store, use: LicenseUse, text: string): void {
  const target = licensePath(store, use);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, { mode: 0o600 });
  chmodSync(target, 0o600);
}

/** Where `up --keep` keeps its data. Kept per generation, since worlds cannot go back to an older one. */
export function keptDataPath(store: Store, packageId: string, generation: number): string {
  return join(store.root, "worlds", packageId, String(generation));
}

/** Copy the client and common sources of a build, for type reference. */
export function copySources(build: FoundryBuild, target: string): void {
  for (const name of ["client", "common"]) {
    const to = join(target, name);
    rmSync(to, { recursive: true, force: true });
    cpSync(join(build.path, name), to, { recursive: true });
  }
}

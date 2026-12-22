import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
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

export function licensePath(store: Store): string {
  return join(store.root, "license", "direct", "license.json");
}

/** Copy a signed license.json into the store. */
export function importLicense(store: Store, source: string): void {
  const license = readJsonObject(source);
  requireString(license, "license", source);
  requireString(license, "signature", source);
  const target = licensePath(store);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  chmodSync(target, 0o600);
}

import { existsSync } from "node:fs";
import { cp, lstat, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { type Child, startChild } from "./child.ts";
import { foundryArguments, type Launcher, type LaunchPlan } from "./launcher.ts";
import { PRELOAD_FILE } from "./preload-file.ts";

const FORCE = { recursive: true, force: true } as const;

/** The absolute form of a path in the data path, refusing one that leads into a linked package. */
async function writable(dataPath: string, path: string): Promise<string> {
  const target = join(dataPath, path);
  const folder = await realpath(dirname(target));
  const inside = relative(await realpath(dataPath), folder);
  const linked = (await lstat(target).catch(() => undefined))?.isSymbolicLink() ?? false;
  if (linked || isAbsolute(inside) || inside.split(sep).includes("..")) {
    throw new Error(`"${path}" belongs to the package under test, which is not written to`);
  }
  return target;
}

/** Runs Foundry with the Node that runs this tool. */
export function directLauncher(plan: LaunchPlan): Launcher {
  const { build, dataPath, port, world, onOutput } = plan;
  let child: Child | undefined;
  return {
    start: async () => {
      child = await startChild(
        process.execPath,
        [
          `--import=${PRELOAD_FILE.href}`,
          join(build.path, "main.mjs"),
          ...foundryArguments(dataPath, port, world),
        ],
        onOutput,
      );
    },
    exitReason: () => (child === undefined ? "not started" : child.exitReason()),
    stop: async () => {
      await child?.stop();
      // A process that was killed leaves its lock behind, which would block the next start.
      if (child?.wasKilled() === true) {
        await rm(join(dataPath, "Config", "options.json.lock"), FORCE);
      }
    },
    readData: async (path) => {
      const file = join(dataPath, path);
      return existsSync(file) ? readFile(file, "utf8") : undefined;
    },
    writeData: async (path, text) => {
      await writeFile(await writable(dataPath, path), text);
    },
    copyData: async (from, path) => {
      const target = await writable(dataPath, path);
      await rm(target, FORCE);
      await cp(from, target, { recursive: true, dereference: true });
    },
    dispose: () => Promise.resolve(),
  };
}

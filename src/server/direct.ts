import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, lstat, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { foundryArguments, type Launcher, type LaunchPlan } from "./launcher.ts";
import { PRELOAD_FILE } from "./preload-file.ts";

const STOP_TIMEOUT_MS = 5000;
const FORCE = { recursive: true, force: true } as const;

export function describeExit(child: ChildProcess): string | undefined {
  if (child.exitCode !== null) return `exit code ${child.exitCode}`;
  return child.signalCode ?? undefined;
}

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
  let child: ChildProcess | undefined;
  return {
    start: async () => {
      child = spawn(
        process.execPath,
        [
          `--import=${PRELOAD_FILE.href}`,
          join(build.path, "main.mjs"),
          ...foundryArguments(dataPath, port, world),
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on("data", (chunk: Buffer) => {
          onOutput(chunk.toString());
        });
      }
      await once(child, "spawn");
    },
    exitReason: () => (child === undefined ? "not started" : describeExit(child)),
    stop: async () => {
      if (child === undefined) return;
      const running = child;
      if (describeExit(running) === undefined) {
        const exited = once(running, "exit");
        // The preload script exits on this. Signals would end the process on Windows without
        // letting Foundry release its lock.
        running.stdin?.end();
        const force = setTimeout(() => running.kill("SIGKILL"), STOP_TIMEOUT_MS);
        await exited;
        clearTimeout(force);
      }
      // A process that was killed leaves its lock behind, which would block the next start.
      if (running.signalCode !== null) {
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

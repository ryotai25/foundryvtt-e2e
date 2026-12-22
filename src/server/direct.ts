import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { foundryArguments, type Launcher, type LaunchPlan } from "./launcher.ts";
import { PRELOAD_FILE } from "./preload-file.ts";

const STOP_TIMEOUT_MS = 5000;

export function describeExit(child: ChildProcess): string | undefined {
  if (child.exitCode !== null) return `exit code ${child.exitCode}`;
  return child.signalCode ?? undefined;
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
      if (child === undefined || describeExit(child) !== undefined) return;
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      const running = child;
      const force = setTimeout(() => running.kill("SIGKILL"), STOP_TIMEOUT_MS);
      await exited;
      clearTimeout(force);
    },
    readData: async (path) => {
      const file = join(dataPath, path);
      return existsSync(file) ? readFile(file, "utf8") : undefined;
    },
    writeData: async (path, text) => writeFile(join(dataPath, path), text),
    dispose: () => Promise.resolve(),
  };
}

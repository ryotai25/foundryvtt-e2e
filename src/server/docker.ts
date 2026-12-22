import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { layOutPackage, makeTemporaryFolder, packageTarget } from "./data-path.ts";
import { describeExit } from "./direct.ts";
import { foundryArguments, type Launcher, type LaunchPlan } from "./launcher.ts";
import { PRELOAD_FILE } from "./preload-file.ts";

const LABEL = "foundry-live-test";
const APP = "/foundry";
const DATA = "/data";
const PORT = 30_000;
const STOP_TIMEOUT_MS = 5000;

const run = promisify(execFile);

async function docker(...args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await run("docker", [...args]);
    return stdout.trim();
  } catch (cause) {
    const detail =
      cause instanceof Error && "stderr" in cause ? String(cause.stderr).trim() : String(cause);
    throw new Error(`docker ${args[0] ?? ""} failed: ${detail}`, { cause });
  }
}

/** An image inside the Node range that the generation declares. */
function imageFor(generation: number): string {
  return generation <= 13 ? "node:22-slim" : "node:24-slim";
}

const toPosix = (path: string): string => path.split(sep).join(posix.sep);

async function withScratch<Result>(work: (folder: string) => Promise<Result>): Promise<Result> {
  const folder = makeTemporaryFolder();
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Runs Foundry in a container of the official Node image, with the installed app and the packages
 * mounted read-only. It runs as root there, which is who `docker cp` makes the owner. The data path is copied in rather than mounted, because on a Mac the temporary
 * folder is usually not shared with the virtual machine.
 */
export function dockerLauncher(plan: LaunchPlan): Launcher {
  const { build, dataPath, port, world, packages, host, onOutput } = plan;
  let container: string | undefined;
  let child: ChildProcess | undefined;

  const create = async (): Promise<void> => {
    // Containers of runs that were killed. Recent ones may belong to a run in progress. This is
    // only housekeeping, and Docker refuses it while another worker is doing the same.
    const old = [`label=${LABEL}`, "until=1h"].flatMap((filter) => ["--filter", filter]);
    await docker("container", "prune", "--force", ...old).catch(() => undefined);
    const preload = `/preload${extname(PRELOAD_FILE.pathname)}`;
    const mounts = [
      [build.path, APP] as const,
      [fileURLToPath(PRELOAD_FILE), preload] as const,
      ...packages.flatMap((source) =>
        layOutPackage(source).links.map(
          (entry) =>
            [
              join(source.path, entry),
              posix.join(DATA, toPosix(packageTarget(source)), toPosix(entry)),
            ] as const,
        ),
      ),
    ];
    // Kept at once, so that it is removed even if the next step fails.
    container = await docker(
      "create",
      "--interactive",
      "--init",
      `--label=${LABEL}`,
      `--hostname=${host}`,
      `--publish=127.0.0.1:${port}:${PORT}`,
      // Reachable from outside the container only through the port published above.
      "--env=FOUNDRY_LIVE_TEST_LISTEN=0.0.0.0",
      ...mounts.map(([from, to]) => `--mount=type=bind,source=${from},target=${to},readonly`),
      imageFor(build.generation),
      "node",
      `--import=${preload}`,
      `${APP}/main.mjs`,
      ...foundryArguments(DATA, PORT, world),
    );
    // "/." copies the contents: the mounts above have already created the target folder.
    await docker("cp", "--quiet", `${dataPath}/.`, `${container}:${DATA}`);
  };

  return {
    start: async () => {
      if (container === undefined) await create();
      if (container === undefined) throw new Error("The container was not created");
      // Attached, so that the server sees its standard input close if this process is killed.
      child = spawn("docker", ["start", "--attach", "--interactive", container], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on("data", (chunk: Buffer) => {
          onOutput(chunk.toString());
        });
      }
      await once(child, "spawn");
    },
    exitReason: () => (child === undefined ? "not started" : describeExit(child)),
    stop: async () => {
      if (container === undefined || child === undefined) return;
      if (describeExit(child) !== undefined) return;
      const exited = once(child, "exit");
      child.stdin?.end();
      const running = container;
      const force = setTimeout(() => {
        void docker("kill", running).catch(() => undefined);
      }, STOP_TIMEOUT_MS);
      await exited;
      clearTimeout(force);
    },
    readData: async (path) =>
      withScratch(async (scratch) => {
        if (container === undefined) return undefined;
        const file = join(scratch, "file");
        try {
          await docker("cp", "--quiet", `${container}:${posix.join(DATA, toPosix(path))}`, file);
        } catch (error) {
          if (String(error).includes("Could not find the file")) return undefined;
          throw error;
        }
        return readFile(file, "utf8");
      }),
    writeData: async (path, text) =>
      withScratch(async (scratch) => {
        if (container === undefined) throw new Error("The container has not been created");
        const file = join(scratch, "file");
        await writeFile(file, text);
        await docker("cp", "--quiet", file, `${container}:${posix.join(DATA, toPosix(path))}`);
      }),
    dispose: async () => {
      if (container !== undefined) await docker("rm", "--force", "--volumes", container);
      container = undefined;
    },
  };
}

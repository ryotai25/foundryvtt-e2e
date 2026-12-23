import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { layOutPackage, makeTemporaryFolder, packageTarget } from "./data-path.ts";
import { describeExit } from "./direct.ts";
import { foundryArguments, type Launcher, type LaunchPlan } from "./launcher.ts";
import { PRELOAD_FILE } from "./preload-file.ts";

const LABEL = "foundry-live-test";
const IMAGE = "felddy/foundryvtt";
/** Where the image installs Foundry, relative to its working directory. */
const APP = "resources/app";
const HOME = "/home/node";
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
 * Runs Foundry in a container of `felddy/foundryvtt`, started the way that image starts it. Its
 * entry point finds the installed app where it would have put it, so it downloads nothing. The app
 * and the packages are mounted read-only. The data path is copied in rather than mounted, because
 * on a Mac the temporary folder is usually not shared with the virtual machine.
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
    // The extension says that it is an ES module, as no package.json does so there.
    const preload = `/preload${extname(PRELOAD_FILE.pathname).replace(".", ".m")}`;
    const mounts = [
      [build.path, posix.join(HOME, APP)] as const,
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
      `--label=${LABEL}`,
      `--hostname=${host}`,
      `--publish=127.0.0.1:${port}:${PORT}`,
      // Keep the options.json of the data path instead of generating one.
      "--env=CONTAINER_PRESERVE_CONFIG=true",
      ...mounts.map(([from, to]) => `--mount=type=bind,source=${from},target=${to},readonly`),
      `${IMAGE}:${build.version}`,
      // The image passes these to Node.
      `--import=file://${preload}?container`,
      `${APP}/main.mjs`,
      ...foundryArguments(DATA, PORT, world),
    );
    // "/." copies the contents: the mounts above have already created the target folder.
    // "--archive" makes the user of the image the owner.
    await docker("cp", "--quiet", "--archive", `${dataPath}/.`, `${container}:${DATA}`);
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
        await docker(
          "cp",
          "--quiet",
          "--archive",
          file,
          `${container}:${posix.join(DATA, toPosix(path))}`,
        );
      }),
    copyData: async (from, path) => {
      if (container === undefined) throw new Error("The container has not been created");
      const target = posix.join(DATA, toPosix(path));
      // "docker cp" merges into a folder that exists, and a stopped container runs no commands. So
      // another container removes the old folder from the volume they share.
      await docker(
        "run",
        "--rm",
        `--label=${LABEL}`,
        "--user=root",
        `--volumes-from=${container}`,
        "--entrypoint=rm",
        `${IMAGE}:${build.version}`,
        "-rf",
        "--",
        target,
      );
      await withScratch(async (scratch) => {
        // Docker would copy links as links, which lead nowhere in the container.
        const copy = join(scratch, "copy");
        await cp(from, copy, { recursive: true, dereference: true });
        await docker("cp", "--quiet", "--archive", copy, `${container ?? ""}:${target}`);
      });
    },
    dispose: async () => {
      if (container !== undefined) await docker("rm", "--force", "--volumes", container);
      container = undefined;
    },
  };
}

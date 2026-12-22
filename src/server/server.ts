import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";

import type { FoundryBuild } from "../store/index.ts";
import { createDataPath, WORLD_ID } from "./data-path.ts";
import type { PackageSource } from "./package-source.ts";

export interface ServerOptions {
  readonly build: FoundryBuild;
  /** A signed license.json for this machine. It is copied, never changed. */
  readonly license: string;
  readonly packages?: readonly PackageSource[];
  readonly timeoutMs?: number;
}

export interface FoundryServer {
  readonly url: string;
  readonly build: FoundryBuild;
  readonly packages: readonly PackageSource[];
  /** Everything the server has printed so far. */
  log(): string;
  /** Stop the server and start it again on the same data and address. */
  restart(): Promise<void>;
  /** Stop the server and delete its data path. */
  stop(): Promise<void>;
}

const PRELOAD = new URL(`./preload${extname(import.meta.url)}`, import.meta.url).href;
const POLL_MS = 50;
const STOP_TIMEOUT_MS = 5000;

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  await once(probe, "close");
  if (address === null || typeof address === "string")
    throw new Error("Could not find a free port");
  return address.port;
}

/** The page the server sends visitors to, or undefined while it is not answering. */
async function landingPage(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) });
    await response.body?.cancel();
    return response.headers.get("location") ?? "";
  } catch {
    return undefined;
  }
}

async function terminate(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
  await exited;
  clearTimeout(force);
}

async function waitForWorld(
  child: ChildProcess,
  url: string,
  timeoutMs: number,
): Promise<string | undefined> {
  const deadline = Date.now() + timeoutMs;
  let page: string | undefined;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      return `Foundry exited during startup (${child.exitCode ?? child.signalCode ?? "unknown"}).`;
    }
    page = await landingPage(url);
    if (page?.endsWith("/join") === true) return undefined;
    if (page?.endsWith("/license") === true) {
      return (
        "Foundry did not accept the license signature. A signature belongs to one host name; " +
        "import one that was signed on this machine."
      );
    }
    if (page?.endsWith("/setup") === true || page?.endsWith("/auth") === true) {
      return "Foundry started, but the test world did not open.";
    }
    await sleep(POLL_MS);
  }
  return `The test world did not open within ${timeoutMs} ms (last page: ${page ?? "no answer"}).`;
}

/** Start Foundry on a new, empty world. */
export async function startServer({
  build,
  license,
  packages = [],
  timeoutMs = 60_000,
}: ServerOptions): Promise<FoundryServer> {
  if (!existsSync(license)) {
    throw new Error(`No license signature at ${license}. Run: foundry-live-test license <file>`);
  }
  const dataPath = createDataPath({ build, license, packages });
  let output = "";
  const log = (): string => stripVTControlCharacters(output);
  let child: ChildProcess | undefined;
  const stop = async (): Promise<void> => {
    if (child !== undefined) await terminate(child);
    rmSync(dataPath, { recursive: true, force: true, maxRetries: 3 });
  };

  try {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const launch = async (): Promise<void> => {
      child = spawn(
        process.execPath,
        [
          `--import=${PRELOAD}`,
          join(build.path, "main.mjs"),
          `--dataPath=${dataPath}`,
          `--port=${port}`,
          `--world=${WORLD_ID}`,
          "--headless",
          "--noupdate",
          "--noupnp",
          // Without this, /join answers before the server can serve a login.
          "--noipdiscovery",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on("data", (chunk: Buffer) => {
          output += chunk.toString();
        });
      }
      const problem = await waitForWorld(child, url, timeoutMs);
      if (problem !== undefined) {
        const tail = log().trimEnd().split("\n").slice(-20).join("\n");
        throw new Error(`${problem}\nThe end of the server log:\n${tail}`);
      }
    };
    await launch();
    return {
      url,
      build,
      packages,
      log,
      stop,
      restart: async () => {
        if (child !== undefined) await terminate(child);
        await launch();
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

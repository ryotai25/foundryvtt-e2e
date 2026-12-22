import { once } from "node:events";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { hostname } from "node:os";
import { isAbsolute, normalize, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";

import { type FoundryBuild, readLicenseHost } from "../store/index.ts";
import { fillDataPath, makeTemporaryFolder, WORLD_ID } from "./data-path.ts";
import { directLauncher } from "./direct.ts";
import { dockerLauncher } from "./docker.ts";
import type { Launcher } from "./launcher.ts";
import type { PackageSource } from "./package-source.ts";

/** The host name of containers, when no signature decides it. */
const DOCKER_HOST_NAME = "foundry-live-test";
const POLL_MS = 50;

export interface ServerOptions {
  readonly build: FoundryBuild;
  /** A signed license.json. It is copied, never changed. */
  readonly license: string;
  readonly packages?: readonly PackageSource[];
  /** Run Foundry in a container instead of directly. */
  readonly docker?: boolean;
  /** Keep the data in this folder instead of a temporary one. Direct launch only. */
  readonly dataPath?: string;
  /** A fixed port instead of a free one. */
  readonly port?: number;
  /** Let Foundry reload changed styles, templates and translations. */
  readonly hotReload?: boolean;
  readonly timeoutMs?: number;
}

export interface FoundryServer {
  readonly url: string;
  readonly build: FoundryBuild;
  readonly packages: readonly PackageSource[];
  /** Everything the server has printed so far. */
  log(): string;
  /** Stop the server and start it again on the same data and address. */
  restart(whileStopped?: () => Promise<void>): Promise<void>;
  /** Read a file by its path in the data path, such as "Data/worlds/...". Undefined if missing. */
  readData(path: string): Promise<string | undefined>;
  /** Write a file in an existing folder of the data path. */
  writeData(path: string, text: string): Promise<void>;
  /** Stop the server, and delete its data unless it was given a folder for it. */
  stop(): Promise<void>;
}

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

/** Wait until the server shows the page. Returns what went wrong, or undefined. */
async function waitForPage(
  launcher: Launcher,
  url: string,
  wanted: "/join" | "/license",
  timeoutMs: number,
): Promise<string | undefined> {
  const deadline = Date.now() + timeoutMs;
  let page: string | undefined;
  while (Date.now() < deadline) {
    const exit = launcher.exitReason();
    if (exit !== undefined) return `Foundry stopped during startup (${exit}).`;
    page = await landingPage(url);
    if (page?.endsWith(wanted) === true) return undefined;
    if (page?.endsWith("/license") === true) {
      return (
        "Foundry did not accept the license signature. A signature belongs to one host name. " +
        "Sign again with: foundry-live-test license"
      );
    }
    if (page?.endsWith("/setup") === true || page?.endsWith("/auth") === true) {
      return "Foundry started, but the test world did not open.";
    }
    await sleep(POLL_MS);
  }
  return `Foundry did not show ${wanted} within ${timeoutMs} ms (last page: ${page ?? "no answer"}).`;
}

interface Running extends FoundryServer {
  readonly launcher: Launcher;
}

/** Refuse a path that would leave the data path. */
function insideData(path: string): string {
  const relative = normalize(path);
  if (isAbsolute(relative) || relative.split(sep).includes("..")) {
    throw new Error(`"${path}" is not inside the data path`);
  }
  return relative;
}

async function start(
  options: Omit<ServerOptions, "license"> & { readonly license: string | undefined },
): Promise<Running> {
  const { build, license, packages = [], docker = false, timeoutMs = 60_000 } = options;
  if (docker && options.dataPath !== undefined) {
    throw new Error("Data cannot be kept in a folder when Foundry runs in Docker");
  }
  const dataPath = options.dataPath ?? makeTemporaryFolder();
  let launcher: Launcher | undefined;
  let output = "";
  const log = (): string => stripVTControlCharacters(output);
  const stop = async (): Promise<void> => {
    await launcher?.stop();
    await launcher?.dispose();
    if (options.dataPath === undefined) {
      rmSync(dataPath, { recursive: true, force: true, maxRetries: 3 });
    }
  };

  try {
    fillDataPath(dataPath, {
      build,
      license,
      packages,
      withLinks: !docker,
      hotReload: options.hotReload ?? false,
    });
    const port = options.port ?? (await freePort());
    const url = `http://127.0.0.1:${port}`;
    const signedFor = license === undefined ? undefined : readLicenseHost(license);
    const current = (docker ? dockerLauncher : directLauncher)({
      build,
      dataPath,
      port,
      world: license === undefined ? undefined : WORLD_ID,
      packages,
      host: signedFor ?? (docker ? DOCKER_HOST_NAME : hostname()),
      onOutput: (text) => {
        output += text;
      },
    });
    launcher = current;
    const launch = async (): Promise<void> => {
      await current.start();
      const wanted = license === undefined ? "/license" : "/join";
      const problem = await waitForPage(current, url, wanted, timeoutMs);
      if (problem === undefined) return;
      const tail = log().trimEnd().split("\n").slice(-20).join("\n");
      throw new Error(`${problem}\nThe end of the server log:\n${tail}`);
    };
    await launch();
    return {
      url,
      build,
      packages,
      log,
      stop,
      launcher: current,
      restart: async (whileStopped) => {
        await current.stop();
        await whileStopped?.();
        await launch();
      },
      readData: async (path) => current.readData(insideData(path)),
      writeData: async (path, text) => current.writeData(insideData(path), text),
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** Start Foundry on a new, empty world. */
export async function startServer(options: ServerOptions): Promise<FoundryServer> {
  if (!existsSync(options.license)) {
    throw new Error(`No license signature at ${options.license}. Run: foundry-live-test license`);
  }
  return start(options);
}

/**
 * Start Foundry without a license, let the user enter their key and accept the agreement in a
 * browser, and return the license.json that results.
 */
export async function signLicense(
  build: FoundryBuild,
  docker: boolean,
  onReady: (url: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const server = await start({ build, license: undefined, docker });
  try {
    onReady(server.url);
    while (!signal.aborted) {
      const text = await server.readData("Config/license.json");
      if (text?.includes('"signature"') === true) return text;
      const exit = server.launcher.exitReason();
      if (exit !== undefined) throw new Error(`Foundry stopped before it was licensed (${exit}).`);
      await sleep(500, undefined, { signal }).catch(() => undefined);
    }
    throw new Error("Stopped before Foundry was licensed.");
  } finally {
    await server.stop();
  }
}

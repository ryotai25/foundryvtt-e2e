import type { FoundryBuild } from "../store/index.ts";
import type { PackageSource } from "./package-source.ts";

export interface LaunchPlan {
  readonly build: FoundryBuild;
  readonly dataPath: string;
  readonly port: number;
  /** The world to open, or undefined to stop at the setup or license screen. */
  readonly world: string | undefined;
  readonly packages: readonly PackageSource[];
  /** The host name the license signature belongs to. */
  readonly host: string;
  readonly onOutput: (text: string) => void;
}

/** One way of running a Foundry process. */
export interface Launcher {
  start(): Promise<void>;
  /** Why the process is no longer running, or undefined while it is. */
  exitReason(): string | undefined;
  /** Stop the process but keep its data, so that it can be started again. */
  stop(): Promise<void>;
  /** Read a file of the data path, running or not. Undefined if there is none. */
  readData(path: string): Promise<string | undefined>;
  /** Write a file of the data path, in a folder that exists. */
  writeData(path: string, text: string): Promise<void>;
  /** Replace a folder of the data path with a copy of `from`, in a folder that exists. */
  copyData(from: string, path: string): Promise<void>;
  /** Remove what the launcher itself created. The process is already stopped. */
  dispose(): Promise<void>;
}

/** Foundry's own arguments, the same for every launcher. */
export function foundryArguments(
  dataPath: string,
  port: number,
  world: string | undefined,
): string[] {
  return [
    `--dataPath=${dataPath}`,
    `--port=${port}`,
    ...(world === undefined ? [] : [`--world=${world}`]),
    "--headless",
    "--noupdate",
    "--noupnp",
    // Without this, /join answers before the server can serve a login.
    "--noipdiscovery",
  ];
}

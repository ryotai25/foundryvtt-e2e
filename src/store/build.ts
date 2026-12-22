import { join } from "node:path";

import { isObject, readJsonObject } from "../json.ts";

/** An extracted copy of Foundry. */
export interface FoundryBuild {
  readonly generation: number;
  readonly build: number;
  /** For example "14.371". */
  readonly version: string;
  /** Release channel, for example "stable". */
  readonly channel: string;
  /** The Node range Foundry declares, if any. */
  readonly nodeRange: string | undefined;
  /** The folder that holds main.mjs. */
  readonly path: string;
}

const FINAL_V13_BUILD = 351;

export function readBuild(path: string): FoundryBuild {
  const file = join(path, "package.json");
  const { release, engines } = readJsonObject(file);
  if (!isObject(release)) throw new Error(`${file} has no release information; is this Foundry?`);
  const { generation, build, channel } = release;
  if (typeof generation !== "number" || typeof build !== "number") {
    throw new Error(`${file} does not name a release generation and build`);
  }
  const node = isObject(engines) ? engines["node"] : undefined;
  return {
    generation,
    build,
    version: `${generation}.${build}`,
    channel: typeof channel === "string" ? channel : "unknown",
    nodeRange: typeof node === "string" ? node : undefined,
    path,
  };
}

/** Supported: the final v13 build and every stable v14 build. */
export function isSupported({
  generation,
  build,
  channel,
}: Pick<FoundryBuild, "generation" | "build" | "channel">): boolean {
  if (channel !== "stable") return false;
  return generation === 14 || (generation === 13 && build === FINAL_V13_BUILD);
}

/** Resolve "14" to the newest v14 build, or "14.366" to exactly that one. */
export function resolveBuild(builds: readonly FoundryBuild[], wanted: string): FoundryBuild {
  if (!/^\d+(\.\d+)?$/.test(wanted)) {
    throw new Error(`"${wanted}" is not a Foundry version; use "14" or "14.371"`);
  }
  const [newest] = builds
    .filter((candidate) =>
      wanted.includes(".") ? candidate.version === wanted : candidate.generation === Number(wanted),
    )
    .toSorted((a, b) => b.build - a.build);
  if (newest === undefined) {
    const installed = builds.map((candidate) => candidate.version).join(", ");
    throw new Error(
      `Foundry ${wanted} is not installed (installed: ${installed === "" ? "none" : installed}). ` +
        "Run: foundry-live-test install <zip>",
    );
  }
  return newest;
}

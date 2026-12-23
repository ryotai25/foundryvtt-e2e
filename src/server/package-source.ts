import { existsSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";

import { isObject, readJsonObject, requireString } from "../json.ts";

export type PackageKind = "module" | "system";

/** A module or system on disk, as described by its manifest. */
export interface PackageSource {
  readonly kind: PackageKind;
  readonly id: string;
  readonly path: string;
  /** Compendium pack folders, relative to the package. */
  readonly packs: readonly string[];
}

/** The declared packs that do not exist. Foundry starts with an empty one in their place. */
export function missingPacks({ path, packs }: PackageSource): string[] {
  return packs.filter((pack) => !existsSync(join(path, pack)));
}

export function readPackage(directory: string): PackageSource {
  const path = resolve(directory);
  const kinds = (["module", "system"] as const).filter((kind) =>
    existsSync(join(path, `${kind}.json`)),
  );
  const [kind] = kinds;
  if (kind === undefined) throw new Error(`No module.json or system.json in ${path}`);
  if (kinds.length > 1) throw new Error(`Both module.json and system.json are in ${path}`);

  const file = join(path, `${kind}.json`);
  const manifest = readJsonObject(file);
  const id = requireString(manifest, "id", file);
  if (!/^[\w-]+$/.test(id)) throw new Error(`${file}: "${id}" is not a valid package id`);
  const { packs = [] } = manifest;
  if (!Array.isArray(packs)) throw new Error(`${file}: "packs" must be an array`);
  return {
    kind,
    id,
    path,
    packs: packs.map((pack: unknown) => {
      if (!isObject(pack)) throw new Error(`${file}: every pack must be an object`);
      // The path is optional. A leading "/" or "./" means the package folder, and ".db" is a
      // leftover from when packs were single files.
      const name = requireString(pack, "name", file);
      const { path: listed } = pack;
      const given = typeof listed === "string" && listed !== "" ? listed : `packs/${name}`;
      const relative = normalize(
        given
          .replace(/^(\.?[/\\])+/, "")
          .replace(/[/\\]+$/, "")
          .replace(/\.db$/, ""),
      );
      if (relative.split(sep).includes("..")) {
        throw new Error(`${file}: pack path "${relative}" leaves the package`);
      }
      return relative;
    }),
  };
}

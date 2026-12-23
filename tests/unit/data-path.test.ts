import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { claimDataPath, layOutPackage, placePackage } from "../../src/server/data-path.ts";
import { missingPacks, readPackage } from "../../src/server/index.ts";
import { copySources } from "../../src/store/index.ts";

let root = "";
let source = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "flt-unit-"));
  source = join(root, "source");
  mkdirSync(join(source, "packs", "items"), { recursive: true });
  mkdirSync(join(source, "packs", "sources"));
  mkdirSync(join(source, "src"));
  writeFileSync(join(source, "packs", "items", "CURRENT"), "original");
  writeFileSync(join(source, "src", "main.js"), "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const manifest = (value: unknown, kind = "module"): void => {
  writeFileSync(join(source, `${kind}.json`), JSON.stringify(value));
};

describe("placePackage", () => {
  it("copies compendium packs and links everything else", () => {
    manifest({ id: "sample", packs: [{ name: "items", path: "./packs/items" }] });
    const target = join(root, "target");
    placePackage(readPackage(source), target, true);

    assert.equal(lstatSync(join(target, "src")).isSymbolicLink(), true);
    assert.equal(lstatSync(join(target, "module.json")).isSymbolicLink(), true);
    assert.equal(lstatSync(join(target, "packs", "sources")).isSymbolicLink(), true);
    assert.equal(lstatSync(join(target, "packs", "items")).isSymbolicLink(), false);

    writeFileSync(join(target, "packs", "items", "CURRENT"), "changed");
    assert.equal(readFileSync(join(source, "packs", "items", "CURRENT"), "utf8"), "original");

    rmSync(target, { recursive: true });
    assert.equal(existsSync(join(source, "src", "main.js")), true);
  });
});

const items = join("packs", "items");

function copiesFor(path: string): readonly string[] {
  manifest({ id: "sample", packs: [{ name: "items", path }] });
  return layOutPackage(readPackage(source)).copies;
}

describe("layOutPackage", () => {
  it("copies a pack however its path is written", () => {
    for (const path of ["packs/items", "/packs/items", "packs/items/", "packs/items.db", ""]) {
      assert.deepEqual(copiesFor(path), [items], path);
    }
  });
  it("copies the contents of a pack that is itself a link", () => {
    const real = join(root, "real-pack");
    mkdirSync(real);
    writeFileSync(join(real, "CURRENT"), "original");
    symlinkSync(real, join(source, "packs", "linked"), "junction");
    manifest({ id: "sample", packs: [{ name: "linked" }] });
    const target = join(root, "target");
    placePackage(readPackage(source), target, true);
    assert.equal(lstatSync(join(target, "packs", "linked")).isSymbolicLink(), false);
    writeFileSync(join(target, "packs", "linked", "CURRENT"), "changed");
    assert.equal(readFileSync(join(real, "CURRENT"), "utf8"), "original");
  });
  it("does not link the folder of a pack that has not been built", () => {
    rmSync(join(source, items), { recursive: true });
    manifest({ id: "sample", packs: [{ name: "items" }] });
    const found = readPackage(source);
    assert.deepEqual(missingPacks(found), [items]);
    const target = join(root, "target");
    placePackage(found, target, true);
    // Foundry creates the pack when it starts.
    mkdirSync(join(target, items));
    assert.equal(existsSync(join(source, items)), false);
  });
  it("copies the storage folder, which uploads go to", () => {
    mkdirSync(join(source, "storage"));
    assert.deepEqual(copiesFor("packs/items").toSorted(), [items, "storage"]);
  });
  it(
    "copies a pack whose case differs, where the file system does not care",
    { skip: !existsSync(import.meta.filename.toUpperCase()) },
    () => {
      assert.deepEqual(copiesFor("Packs/Items"), [items]);
    },
  );
});

describe("a kept data path", () => {
  it("keeps copies and renews links", () => {
    manifest({ id: "sample", packs: [{ name: "items" }] });
    const target = join(root, "target");
    placePackage(readPackage(source), target, true);
    writeFileSync(join(target, "packs", "items", "CURRENT"), "edited in Foundry");
    rmSync(join(source, "src"), { recursive: true });
    writeFileSync(join(source, "new.js"), "");
    placePackage(readPackage(source), target, true);
    assert.equal(
      readFileSync(join(target, "packs", "items", "CURRENT"), "utf8"),
      "edited in Foundry",
    );
    assert.deepEqual(readdirSync(target).toSorted(), ["module.json", "new.js", "packs"]);
  });
  it("is left alone where the package now has something else", () => {
    manifest({ id: "sample", packs: [{ name: "items" }] });
    const target = join(root, "target");
    placePackage(readPackage(source), target, true);
    manifest({ id: "sample" });
    assert.throws(() => {
      placePackage(readPackage(source), target, true);
    }, /holds data that was kept/);
    assert.equal(existsSync(join(target, items, "CURRENT")), true);
  });
  it("belongs to one process at a time", () => {
    const kept = join(root, "kept");
    const release = claimDataPath(kept);
    assert.throws(() => claimDataPath(kept), /in use by process/);
    release();
    // Left behind by a process that was killed.
    writeFileSync(join(kept, "foundry-live-test.lock"), "999999999");
    claimDataPath(kept)();
    assert.deepEqual(readdirSync(kept), []);
  });
});

describe("copySources", () => {
  it("replaces only what it created", () => {
    const app = join(root, "app");
    for (const name of ["client", "common"]) mkdirSync(join(app, name), { recursive: true });
    const build = {
      generation: 14,
      build: 371,
      version: "14.371",
      channel: "stable",
      nodeRange: undefined,
      path: app,
    };
    const target = join(root, "types");
    mkdirSync(join(target, "common"), { recursive: true });
    writeFileSync(join(target, "common", "mine.js"), "");
    assert.throws(() => {
      copySources(build, target);
    }, /was not created by this tool/);
    assert.equal(existsSync(join(target, "common", "mine.js")), true);
    assert.equal(existsSync(join(target, "client")), false);

    rmSync(join(target, "common"), { recursive: true });
    copySources(build, target);
    copySources(build, target);
  });
});

describe("readPackage", () => {
  it("reads the kind and id from the manifest", () => {
    manifest({ id: "sample" }, "system");
    const { kind, id, packs } = readPackage(source);
    assert.deepEqual({ kind, id, packs }, { kind: "system", id: "sample", packs: [] });
  });
  it("refuses ids and packs that would leave their folder", () => {
    manifest({ id: "../evil" });
    assert.throws(() => readPackage(source), /not a valid package id/);
    manifest({ id: "sample", packs: [{ name: "x", path: "packs/../../outside" }] });
    assert.throws(() => readPackage(source), /leaves the package/);
  });
  it("finds packs the way Foundry does", () => {
    const packs = [
      { name: "implied" },
      { name: "a", path: "/packs/rooted" },
      { name: "b", path: "packs/old.db" },
    ];
    manifest({ id: "sample", packs });
    assert.deepEqual(
      readPackage(source).packs,
      ["implied", "rooted", "old"].map((name) => join("packs", name)),
    );
    manifest({ id: "sample", packs: [{ name: "x", path: "../outside" }] });
    assert.throws(() => readPackage(source), /leaves the package/);
  });
  it("needs exactly one manifest", () => {
    assert.throws(() => readPackage(source), /No module\.json or system\.json/);
    manifest({ id: "sample" });
    manifest({ id: "sample" }, "system");
    assert.throws(() => readPackage(source), /Both/);
  });
});

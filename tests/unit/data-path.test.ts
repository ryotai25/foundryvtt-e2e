import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { placePackage } from "../../src/server/data-path.ts";
import { readPackage } from "../../src/server/index.ts";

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

describe("readPackage", () => {
  it("reads the kind and id from the manifest", () => {
    manifest({ id: "sample", title: "Sample" }, "system");
    const { kind, id, title, packs } = readPackage(source);
    assert.deepEqual(
      { kind, id, title, packs },
      { kind: "system", id: "sample", title: "Sample", packs: [] },
    );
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

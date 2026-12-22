import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

import { ErrorCollector } from "../../src/browser/errors.ts";
import { assertModulePackage, resolveConfig } from "../../src/config.ts";

describe("resolveConfig", () => {
  const file = resolve("/repo/foundry.config.ts");

  it("makes paths absolute and fills in defaults", () => {
    assert.deepEqual(
      resolveConfig(
        { foundry: ["14"], packages: [{ path: "." }], system: { path: "../sys" } },
        file,
      ),
      {
        foundry: ["14"],
        packages: [resolve("/repo"), resolve("/sys")],
        testDir: resolve("/repo/tests/live"),
        shareWorld: false,
        language: undefined,
      },
    );
  });
  it("explains what is wrong", () => {
    assert.throws(() => resolveConfig(undefined, file), /default export/);
    assert.throws(() => resolveConfig({ foundry: [], packages: [] }, file), /at least one version/);
    assert.throws(() => resolveConfig({ foundry: ["14"], packages: ["."] }, file), /needs a path/);
    assert.throws(
      () => resolveConfig({ foundry: ["14"], packages: [], tests: "x" }, file),
      /unknown option "tests"/,
    );
  });
});

describe("ErrorCollector", () => {
  const page = {};
  const other = {};

  it("leaves out errors that are notifications or allowed", () => {
    const errors = new ErrorCollector();
    errors.notified(page, "Pick a target first");
    errors.allow(/lacks permission/);
    errors.add({ user: "GM", page, text: "Pick a target first" });
    errors.add({ user: "GM", page, text: "Error: Pick a target first\n    at module.js:1" });
    errors.add({ user: "Player", page: other, text: "Player lacks permission to update Actor" });
    assert.deepEqual(errors.remaining(), ["[GM] Error: Pick a target first\n    at module.js:1"]);
  });
  it("lets a notification account for one error on its own page only", () => {
    const errors = new ErrorCollector();
    errors.notified(page, "Save failed");
    errors.add({ user: "GM", page, text: "Save failed" });
    errors.add({ user: "GM", page, text: "Save failed" });
    errors.add({ user: "Player", page: other, text: "Save failed" });
    assert.deepEqual(errors.remaining(), ["[GM] Save failed", "[Player] Save failed"]);
  });
});

describe("assertModulePackage", () => {
  it("looks at the nearest package.json", () => {
    const root = mkdtempSync(join(tmpdir(), "flt-unit-"));
    const inner = join(root, "tests", "live");
    mkdirSync(inner, { recursive: true });
    try {
      writeFileSync(join(root, "package.json"), "{}");
      assert.throws(() => {
        assertModulePackage(inner);
      }, /needs "type": "module"/);
      writeFileSync(join(inner, "package.json"), '{ "type": "module" }');
      assertModulePackage(inner);
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});

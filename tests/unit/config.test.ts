import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { ErrorCollector } from "../../src/browser/errors.ts";
import { resolveConfig } from "../../src/config.ts";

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
  it("leaves out errors that are notifications or allowed", () => {
    const errors = new ErrorCollector();
    errors.notified("Pick a target first");
    errors.allow(/lacks permission/);
    errors.add("GM", "Pick a target first");
    errors.add("GM", "Error: Pick a target first\n    at module.js:1");
    errors.add("Player", "User Player lacks permission to update Actor");
    assert.deepEqual(errors.remaining(), ["[GM] Error: Pick a target first\n    at module.js:1"]);
  });
});

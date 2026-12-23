import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { splitTestArgs } from "../../src/test-args.ts";

describe("splitTestArgs", () => {
  it("passes what it does not know to Playwright", () => {
    assert.deepEqual(
      splitTestArgs(["test", "--foundry", "14.370", "--grep", "a player", "--docker", "users"]),
      { own: ["test", "--foundry", "14.370", "--docker"], passed: ["--grep", "a player", "users"] },
    );
  });

  it("accepts values after an equals sign", () => {
    assert.deepEqual(splitTestArgs(["test", "--workers=1", "--foundry=13,14"]), {
      own: ["test", "--foundry=13,14"],
      passed: ["--workers=1"],
    });
  });

  it("passes everything after a separator", () => {
    assert.deepEqual(splitTestArgs(["test", "--docker", "--", "--config", "x"]), {
      own: ["test", "--docker"],
      passed: ["--config", "x"],
    });
  });
});

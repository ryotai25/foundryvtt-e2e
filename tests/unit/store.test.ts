import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type FoundryBuild,
  inNodeRange,
  isSupported,
  resolveBuild,
} from "../../src/store/index.ts";

const build = (generation: number, number: number, channel = "stable"): FoundryBuild => ({
  generation,
  build: number,
  version: `${generation}.${number}`,
  channel,
  nodeRange: undefined,
  path: "/app",
});

describe("resolveBuild", () => {
  const builds = [build(14, 366), build(14, 371), build(13, 351), build(14, 370)];

  it("takes the newest build of a generation", () => {
    assert.equal(resolveBuild(builds, "14").version, "14.371");
  });
  it("takes exactly the build that is named", () => {
    assert.equal(resolveBuild(builds, "14.366").version, "14.366");
  });
  it("says what is installed when nothing matches", () => {
    assert.throws(() => resolveBuild(builds, "14.9"), /14\.9 is not installed.*14\.366/);
    assert.throws(() => resolveBuild([], "14"), /installed: none/);
  });
  it("rejects anything that is not a version", () => {
    assert.throws(() => resolveBuild(builds, "latest"), /not a Foundry version/);
  });
});

describe("isSupported", () => {
  it("covers the final v13 build and stable v14 builds", () => {
    assert.equal(isSupported(build(13, 351)), true);
    assert.equal(isSupported(build(14, 366)), true);
    assert.equal(isSupported(build(13, 350)), false);
    assert.equal(isSupported(build(14, 349, "prototype")), false);
    assert.equal(isSupported(build(15, 400)), false);
  });
});

describe("inNodeRange", () => {
  const range = ">=24.22.3 <25.0.0 || >=26.13.1 <27.0.0";

  it("reads the ranges Foundry declares", () => {
    assert.equal(inNodeRange(range, "v24.22.3"), true);
    assert.equal(inNodeRange(range, "v24.18.1"), false);
    assert.equal(inNodeRange(range, "v25.0.0"), false);
    assert.equal(inNodeRange(range, "v26.14.0"), true);
    assert.equal(inNodeRange(range, "v27.0.0"), false);
  });
  it("refuses a range it does not understand", () => {
    assert.throws(() => inNodeRange("^24", "v24.0.0"), /Cannot read the Node range/);
  });
});

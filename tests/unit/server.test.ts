import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { startServer } from "../../src/server/index.ts";

describe("startServer", () => {
  it("never takes another server for its own", async () => {
    const root = mkdtempSync(join(tmpdir(), "flt-unit-"));
    // Stands in for a Foundry that the user is playing on.
    const theirs = createServer((_request, response) => {
      response.writeHead(302, { location: "/join" }).end();
    });
    const { promise, resolve } = Promise.withResolvers<undefined>();
    theirs.listen(0, "127.0.0.1", () => {
      resolve(undefined);
    });
    await promise;
    try {
      const address = theirs.address();
      assert.ok(address !== null && typeof address === "object");
      const license = join(root, "license.json");
      writeFileSync(license, "{}");
      writeFileSync(join(root, "main.mjs"), "setInterval(() => {}, 1000);");
      const build = {
        generation: 14,
        build: 371,
        version: "14.371",
        channel: "stable",
        nodeRange: undefined,
        path: root,
      };
      await assert.rejects(
        startServer({ build, license, port: address.port, timeoutMs: 1000 }),
        /already in use/,
      );
      await assert.rejects(startServer({ build, license, timeoutMs: 1000 }), /did not show/);
    } finally {
      theirs.close();
      rmSync(root, { recursive: true });
    }
  });
});

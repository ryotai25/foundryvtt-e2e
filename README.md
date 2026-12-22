# foundry-live-test

Test Foundry VTT modules and systems against a real Foundry server, in a throwaway world.

Status: early. Direct launch, disposable worlds and login work on Foundry 13.351 and v14. Docker, `up`, `source` and `init` are not implemented yet. See [docs/design.md](docs/design.md).

## Usage

You need Google Chrome, your own Foundry license, and the Node.js package of Foundry as a zip.

```sh
foundry-live-test install FoundryVTT-Node-14.371.zip
foundry-live-test license path/to/Config/license.json   # signed on this machine
foundry-live-test test                                  # reads foundry.config.ts
```

```ts
// foundry.config.ts
import { defineConfig } from "foundry-live-test";

export default defineConfig({
  foundry: ["14"],
  packages: [{ path: "." }],
});
```

```ts
// tests/live/example.test.ts
import { expect, test } from "foundry-live-test";

test("a player can join", async ({ foundry }) => {
  const player = await foundry.join({ name: "Alice", role: "PLAYER" });
  await expect(player.locator("#sidebar")).toBeVisible();
});
```

Pages are ordinary Playwright pages. Options after `--` go to Playwright, for example `foundry-live-test test -- --grep player`.

## Development

`npm run check` runs types, lint, format, unit tests and the build. `npm run test:live` runs the tool's own tests on a real Foundry; set `FOUNDRY_VERSIONS=14.370,14.371` to choose the builds.

# foundry-live-test

Test Foundry VTT modules and systems against a real Foundry server, in a throwaway world.

Status: early. It works on Foundry 13.351 and v14, directly or in Docker, but is not published. See [docs/design.md](docs/design.md) for the reasoning.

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

The nearest `package.json` needs `"type": "module"`. Pages are ordinary Playwright pages, and an uncaught exception or console error in any of them fails the test. `foundry` offers:

| | |
|---|---|
| `join(user)` | Log in and wait until Foundry is ready. Creates the user if needed. Takes a name, or `{ name, role, page }` to log in on a page there already is |
| `tryJoin(user)` | Send the join form and report the server's answer, such as 401 |
| `reload(page)` | Load a page again and wait until Foundry is ready |
| `reset()` | Replace the world with a new one |
| `restart(whileStopped?)` | Restart the server on the same world |
| `readData(path)`, `writeData(path, text)` | Read and write files of the data path |
| `copyData(from, path)` | Replace a folder of the data path with a copy of another, such as a pack during a restart |
| `allowErrors(pattern)` | Accept errors that the test expects |
| `url`, `version`, `worldId` | Where the server is, which build it runs, and the id of the world |

Each test file gets a new world. Tests in one file share it. After a test fails, Playwright starts the rest of the file on a new world, so a test that relies on an earlier one fails as well.

`foundry.config.ts` also takes:

| | |
|---|---|
| `system: { path }` | A real system, in place of an empty one |
| `testDir` | Where the tests are, `tests/live` by default |
| `language` | The interface language, such as `"ja"`. The module that translates Foundry has to be among the packages |
| `shareWorld` | Keep one world for all test files of a worker |

From 14.371 on, Foundry sends the world to the same user at most once every six seconds. A second login or a reload of that user within that time waits, so tests take longer there than on earlier builds.

Foundry opens User Configuration on every login of a player without a character. It can cover what a test wants to click, so close it or give the player a character first.

### Other commands

```sh
foundry-live-test init                  # create a configuration and a first test
foundry-live-test up                    # the same environment, to use by hand
foundry-live-test source                # Foundry's sources for type reference, in foundry/
foundry-live-test license               # sign in the browser instead of importing
foundry-live-test test --docker         # run Foundry in Docker, with a signature of its own (license --docker)
foundry-live-test test --foundry 14.370,14.371 --grep player
```

`test` passes the options it does not know to Playwright. An npm script such as `"verify:live": "foundry-live-test test"` therefore takes both kinds: `npm run verify:live -- --foundry 14.370 --grep player`. Two workers run by default.

## Development

`npm run check` runs types, lint, format, unit tests and the build. `npm run test:live` runs the tool's own tests on a real Foundry; set `FOUNDRY_VERSIONS=14.370,14.371` to choose the builds.

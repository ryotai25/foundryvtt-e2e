# Design

Status: step 4 of the [plan](#plan) is under way. The tool is implemented, including Docker and every command below. The six repos below have moved their E2E tests to it, under its earlier name `foundry-live-test`: backstage and emoklore in pull requests, the others merged locally. They still have to follow the rename.

## Purpose

**End-to-end testing of Foundry VTT modules and systems against a real Foundry.** When in doubt about a feature, ask whether it is needed to run an E2E test.

| | Role | In scope | Out of scope |
|---|---|---|---|
| E2E tests | The goal | Preparing worlds, logging in, multiple users, detecting errors | What the tests check |
| Managing Foundry | A means | Extracting the app, choosing a version, starting and stopping | Environments for play, keeping worlds, updating modules |
| Screenshots | A by-product | Automatic capture on failure (a Playwright feature) | Dedicated features for promotional shots or visual catalogues |

The one exception is extracting sources for type reference (`source`). Tests do not need it, but it keeps the types and the tests on the same version, from the same zip.

Before this tool, backstage, bcdice, declutter, force-player-settings, emoklore and regrid each carried their own code for this job. In the first four, the Chrome driver (174 lines) differed by a single line, and startup and waiting were nearly identical.

### Non-goals

- Redistributing Foundry, or logging in to foundryvtt.com and downloading it automatically. Users supply the zip under their own license
- Unit tests with mocks
- Checking translation keys or CSS, lint configuration, release registration
- Running servers for play

## Division of responsibility

This tool takes on what is specific to Foundry, the same for every package, and easy to get wrong.

| Area | What it covers | Owner |
|---|---|---|
| Preparing the app | Extracting the zip, choosing a version, the license signature | This tool |
| Building the environment | An empty data path, `world.json`, an empty system, linking and enabling the package under test | This tool (core) |
| Starting and stopping | A free port, telling whether the world opened, explaining failures, cleaning up, differences under Docker | This tool (core) |
| Logging in | Join fields that vary by build, waiting for `game.ready`, creating users by role, simultaneous logins | This tool (core) |
| Detecting errors | Telling real errors from notifications echoed to the console | This tool |
| Actions, waiting, assertions, capture, reports, parallel runs | | Playwright |
| Driving sheets, checking rules, test Actors | | Each repo |

Helpers for UI parts, such as "open a sheet" or "press a chat card", are left out at first. They break easily when Foundry changes and would add the most maintenance. Add one only once two or more repos turn out to need the same thing.

Playwright's `webServer` runs a command and waits for a URL to respond, so building the environment and recreating worlds are still needed separately.

## Central idea

**Create the data path afresh for every run and throw it away afterwards.** Only the extracted app and the license signature persist.

- Nothing left over from a previous run can interfere, and a test that dies midway needs no cleanup
- Data need not be separated by version, and a world opened in v14 can never be opened in v13 by accident
- Any number of runs can go at once, with no contention for the data path lock or the port
- There is no setting for the data path of the environment used for play, so it cannot be damaged

Confirmed with direct launch on 2026-12-23. Using data paths that held only `Config/license.json`, an empty system and `world.json`, two copies of 14.371 and one of 13.351 were started at once, and all reached `/join` (1.7 s for 14.371, 0.6 s for 13.351).

Throwing the data path away costs no time. This compares it with reusing one, on 14.371 with direct launch (medians of 3 to 4 runs each). The worlds were almost empty, and one Gamemaster logged in.

| System | Data path | Start → `/join` | Login → `game.ready` |
|---|---|---|---|
| Empty | Disposable | 1.38 s | 2.04 s |
| Empty | Reused | 1.39 s | 2.04 s |
| dnd5e 5.3.3 (132 MB, symlink) | Disposable | 1.72 s | 1.68 s |
| dnd5e 5.3.3 | Reused | 1.72 s | 1.66 s |

What takes time is the number of startups: one startup plus login takes about 3.5 s.

## Borrowed from prior art

Based on each project's README and documentation, read on 2026-12-23.

| Project | What to borrow |
|---|---|
| [Playwright](https://playwright.dev/docs/browser-contexts) | Isolate by starting clean rather than cleaning up afterwards. Put setup and teardown in fixtures. Wait on conditions, never for fixed times |
| [wdio-obsidian-service](https://github.com/jesse-r-s-hines/wdio-obsidian-service) (Obsidian plugins) | The closest in purpose. Runs on several versions, isolation from the everyday environment, parallel runs. Launching the app and integrating with tests are separate packages |
| [@vscode/test-electron](https://github.com/microsoft/vscode-test) and [test-cli](https://github.com/microsoft/vscode-test-cli) (VS Code extensions) | Two layers: a low one that only launches, and a CLI driven by a configuration file. The version is set in the configuration |
| [@wordpress/env](https://github.com/WordPress/gutenberg/tree/trunk/packages/env) and [e2e-test-utils-playwright](https://github.com/WordPress/gutenberg/tree/trunk/packages/e2e-test-utils-playwright) | Switches between Docker and no Docker under the same configuration. Extends Playwright's `test` |
| [@grafana/plugin-e2e](https://github.com/grafana/plugin-tools/tree/main/packages/plugin-e2e) (Grafana plugins) | The closest in how tests read. Extends Playwright with login fixtures and its own matchers. Its models of UI parts are not copied |

The aim is Obsidian's kind of environment with Grafana's way of writing tests. The Obsidian tool offers both a full reset that restarts the app and a quick reset of the data alone.

Downloading the app automatically is left out on purpose: Foundry is paid software and needs the user's license.

Two projects test Foundry packages themselves (READMEs read on 2026-12-27).

| Project | What it does | How this tool differs |
|---|---|---|
| [@thefehr/foundry-playwright](https://github.com/TheFehr/foundry-playwright) (MIT) | Playwright on v13 and v14, against a running Foundry or one it starts in Docker with the user's Foundry account. Rich helpers for dnd5e and PF2e: Actors, sheets, dropping items | Starts Foundry directly too, from a zip, without an account. Each test file gets a new data path. No helpers for particular systems |
| [foundryvtt-test-framework](https://github.com/Tiamanti/foundryvtt-test-framework) (GPL-3.0-or-later) | A real v14 server with Foundry's client on jsdom under Vitest, which is fast but has no canvas or layout; or Chromium through Playwright. Helpers for wfrp4e and impmal. Can download Foundry with the user's license | Always a real browser, so layout and canvas count. v13 as well. The world is new for each file, not restored once per run |

### How to write tests

Playwright recommends testing behaviour visible to users rather than internals. For Foundry, that divides as follows.

- For UI behaviour, act through locators and check what becomes visible
- To check a refusal, use `foundry.tryJoin()`, which reports the server's answer without waiting for Foundry to load
- For setup, such as creating Actors or changing settings, call Foundry's API through `evaluate`
- What never reaches the screen, such as a refusal by the server or stored data, may be checked directly through `evaluate`

## Proposed usage

```ts
// foundry.config.ts
export default defineConfig({
  foundry: ["14"],                    // add "13" to run on both; a build such as "14.366" also works
  packages: [{ path: "." }],          // type and id are read from module.json / system.json
  // system: omit for an empty system, or pass { path } to use a real one
});
```

```ts
// tests/e2e/lockout.test.ts
import { test, expect } from "@ryotai25/foundryvtt-e2e";

test("a player is sent back to the join screen", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const player = await foundry.join({ name: "Player", role: "PLAYER" });

  await gm.evaluate(() => game.settings.set("backstage", "locked", true));

  await expect(player).toHaveURL(/\/join$/);
});
```

| Command | What it does |
|---|---|
| `install <zip>` | Extracts and registers the app. Builds sit side by side; installing one never removes another |
| `license [<file>]` | Prepares the signature: imports an existing `license.json`, or starts Foundry so the user can accept the EULA in a browser |
| `test` | Runs the tests |
| `up` | Starts the same environment as the tests, to open and inspect by hand. Disposable by default; data is kept only with `--keep` |
| `source [dir]` | Extracts `client/` and `common/` for type reference |
| `init` | Creates a configuration file and a first test |

## Structure

| Layer | Responsibility | Depends on |
|---|---|---|
| store | Where apps and signatures live, resolving versions (`"14"` → 14.371), extracting sources | Nothing |
| server | Creating disposable data paths, starting, waiting, stopping, restarting. Two launch methods | store |
| browser | Logging in, multiple users, collecting errors | server |

store and server do not depend on a browser, so that a repo with a large body of tests, such as emoklore, can use startup alone.

### Launch methods

| | Direct (default) | Docker |
|---|---|---|
| Requires | Node | Docker |
| Suited to | Everyday testing | Avoiding a local install of the Node that Foundry wants; checking on Linux |
| Node | The one running this tool | The one in the `felddy/foundryvtt` image of the same version |
| Signature | The machine's host name | Any host name: the container takes the one recorded in `license.json` |

The signature is tied to the host name. Each repo currently sets a different `hostname`, so each needs its own EULA acceptance. `license.json` records the name it was signed for, so one existing signature serves every repo.

Docker is optional (`--docker` switches to it). Requiring it would ask people who only want a quick try to install it and keep a VM running on a Mac. It does give a consistent Node and a check on Linux, so it is supported by the first release.

With direct launch, warn if the local Node is older than Foundry requires. 14.371 asks for 24.22.3 or later, though the measurements above also worked on 24.18.1.

The same tests must pass either way.

Docker runs [`felddy/foundryvtt`](https://github.com/felddy/foundryvtt-docker), the image the repos and many hosts already use, at the tag of the Foundry version under test. Its own entry point, user, Node and launcher are used unchanged. The installed app is mounted, read-only, where the image would install it. The entry point then finds the version it wants and skips downloading and extracting, so it needs no zip and no account.

- `CONTAINER_PRESERVE_CONFIG` keeps our `options.json`; without it the image generates its own
- A new Foundry can be tested in Docker once its image is out. Direct launch does not wait for that
- The data path is copied in with `docker cp`, because colima shares only the home directory and not the OS temporary directory. Tests reach its files through `foundry.readData()` and `foundry.writeData()`, which work either way
- `docker cp --archive` makes the user of the image (`node`) the owner of the copied files
- The image runs Foundry in the background, where its standard input is empty. The preload script watches the standard input of the container's first process instead, to exit when the tool goes away
- `up --keep` is refused with `--docker`, because the data stays in the container
- The port is published on `127.0.0.1` only
- A missing image is downloaded before the tests start, not within the time limit of the first one
- A killed run stops its container, and the next run removes stopped ones older than an hour
- File change notifications may not cross shared folders, so hot reload in `up --docker` is not guaranteed. Direct launch is the way to edit while looking

### Readiness and safety

- **Always pass `--noipdiscovery`.** Foundry starts serving `/join` while it is still asking an external API for its own IP address. Logging in during that time throws an exception on the server, and the page never reaches `game.ready`. Logging in right after startup succeeded 0 times out of 3 without the flag and 3 out of 3 with it, on both v13 and v14
- **Always turn UPnP off** (`--noupnp` and `options.json`). It is on by default and tries to open a port on the router
- **Listen on `127.0.0.1` only.** Foundry listens on every interface by default, and no setting to change that was found. Replacing `net.Server.prototype.listen` through `--import` restricts it on both v13 and v14, and logging in still works
- **Stop with the parent.** The server exits when its standard input closes, so killing the test run by force leaves no server behind. Its data path does stay in the temporary directory in that case. The server runs in a process group of its own, so that Ctrl+C reaches the tool alone, which then stops it

### Locations

```
~/.local/share/foundryvtt-e2e/
├── app/14.371/             extracted app
├── app/13.351/
├── license/                signatures (one for direct launch, one for Docker)
└── worlds/<package id>/14/ data kept by `up --keep`, per generation
```

`install` removes `com.apple.quarantine` from the files it extracts. Both `unzip` and `ditto` carry the attribute over from a zip downloaded by a browser, and macOS then refuses to load LevelDB's native module (`classic-level.node`, ad-hoc signed). It loads once the attribute is gone. Remove it only inside the folder this tool extracted.

Disposable data paths go in the OS temporary directory. Only `install` reads the zip.

Sources for type reference are extracted to `foundry/` in each repo and ignored by git, because Foundry may not be redistributed. `source` stops if either destination folder is not ignored by git, or was not created by `source`.

### Supplying the package under test

Direct launch uses symlinks; Docker uses mounts. The repo lies outside the temporary directory, so the symlinks cannot loop.

**Compendium packs (LevelDB) are always copied.** The package folder is a real directory whose top-level entries are symlinks, except for the packs and `storage/`, which are copies because Foundry writes to them. With `up --keep`, links are renewed on each start and copies are left alone, so what was added in Foundry stays; delete the kept folder to take in new pack contents. Foundry creates a declared pack that does not exist, so the folder it would go in is not linked either.

When a copy of emoklore was symlinked as a whole folder and opened by two servers, the second could not get the lock and ran a repair on files the first was using. `MANIFEST` was rebuilt and the original files were moved to `lost/`. With only the packs copied, both servers read every document and the originals did not change.

Under Docker the links become mounts and the packs are copied in with the data path.

### Logging in

- The user field varies by build: free text in 14.366, a select in 14.370. Handle both
- Each user gets a separate browser context, because the session is tied to a cookie
- The join screen disables users it believes are connected, including one that left a moment ago. Enable the option before choosing it
- Create users through the Gamemaster page the test already has, or else log one in briefly, one at a time
- Return only after `game.ready`
- Suppress the welcome tour of a new world (`core.welcome`). A few seconds after login it covers the whole screen and blocks clicks. Setting `core.tourProgress` in localStorage to `{"core":{"welcome":0}}` before the page opens prevents both the tour and the default scene it creates
- A new world starts with two introductory chat messages, so tests must not assume a message count
- Collect page exceptions and `console.error`, and fail the test if any remain at the end. `ui.notifications.error()` also goes to the console, so let each error notification account for one error with exactly its text on the same page: exclude an error whose whole text is a notification that was shown. A partial match is not enough: Foundry logs a hook's exception and also notifies its message. Actions the server refuses for lack of permission appear in `console.error` too, so tests allow a refusal they expect with `foundry.allowErrors()`

## Language and static checks

Code, comments, messages and documentation are in English.

The tool is written in TypeScript. During development Node runs the `.ts` files directly; the npm package contains JavaScript and type declarations built with `tsc`, because Node does not run `.ts` files inside `node_modules`.

Static checks are in place from the first commit and are not loosened later. The type settings start from those of backstage and declutter.

| | What |
|---|---|
| Types | `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature` and others. `skipLibCheck` is off |
| Lint | oxlint with `oxlint-tsgolint` for rules that use types. `any` and unawaited promises are errors, and warnings count as failures |
| Format | oxfmt with its defaults (100 columns). Markdown is excluded, because padding table columns makes a one-line edit touch the whole table |
| Layer boundaries | Importing Playwright or browser from store or server is an error |
| Outside values | `package.json`, `world.json` and configuration files are received as `unknown` and validated before use |
| Running | `npm run check` covers types, lint, format, unit tests and the build. Public CI runs the same command; it needs no real Foundry |

TypeScript is version 7. ESLint is not used, because typescript-eslint 8.77 supports only up to version 6. oxlint 1.99 was confirmed to catch `any` leaking in, unawaited promises, pointless conditions and imports across layers. Biome is not used, because its check for unawaited promises is still experimental. Formatting uses oxfmt, from the same project as oxlint. It is still in beta (0.84) and an update may change its output, so pin its version and update it in a commit of its own.

### Node

Node 24 and 26 are supported. `engines` follows what 14.371 declares, `>=24.22.3 <25 || >=26.13.1 <27`, and development uses 24.

| Foundry | Declared Node | 22.24.0 | 24.18.1 | 26.14.0 |
|---|---|---|---|---|
| 13.351 | `>=20.18.0 <23` | Passes | Passes | Passes |
| 14.371 | `>=24.22.3 <25`, `>=26.13.1 <27` | Does not start | Passes | Passes |

"Passes" means the check from logging in four users to acting through the UI succeeded. Running v13 on 24 or later is outside its declared range, so the tool warns but does not stop.

## Supported Foundry versions

- Supported: the final v13 build (13.351) and each stable v14 build. v12 and earlier, earlier v13 builds, and development builds are not
- `install` warns about an unsupported build. It does not refuse it, but problems there will not be fixed
- The same code passed from logging in four users to acting through the UI on 13.351, 14.366, 14.370 and 14.371 (2026-12-23). The only difference was the user field: free text in 14.366, a select in the others
- When v15 comes out, decide the range again
- Automated tests cannot use the real Foundry, which may not be placed in public CI. Before a release, run 13.351 and every v14 build at hand locally

## Limiting dependence on one author

- Nothing from this tool goes into the packages it tests. It is only a `devDependency`
- In each repo, `tests/e2e/` has its own `package.json`, so regular CI and releases work without this tool
- Do not invent ways of writing tests. Keep them in ordinary style, so that most would survive dropping this tool

## Decisions (2026-12-23)

### Browser control uses Playwright Test

A CDP driver of our own (today's `cdp.ts`) has no dependencies, and existing tests could move over almost unchanged. Playwright is chosen anyway: it brings failure traces and automatic waiting, many people know it, and this tool carries less code. In exchange, zero dependencies is given up and existing tests are rewritten (`evaluate` takes a single argument).

### Worlds are shared by default and recreated where needed

- Every test gets new browser contexts
- Every test file gets a new world. Repos with many tests can opt to share one across files
- To start over in the middle of a test, recreate the world with `foundry.reset()`

Playwright's worker fixtures are reused across files, so the world has to be recreated when the file changes.

### Helpers for Foundry's interface stay in each repo

With six repos side by side, what repeats is small: opening a sidebar tab (one line) and opening Configure Settings (a few). Both depend on Foundry's markup, so in this tool one change in Foundry would break every repo at once, and each repo waits for something different afterwards. `foundry.reload()` is here because knowing when a client is ready again is the tool's own business.

### The name is `@ryotai25/foundryvtt-e2e` (2026-12-27)

It says what the tool is for: E2E tests on a real Foundry VTT. "Foundry" alone is also the name of an Ethereum development tool, so `foundryvtt` is easier to find. The scope keeps it from looking official, or like the one definitive tool. The command and the repository are `foundryvtt-e2e`, without the scope, and so are the folder, the environment variables and the Docker label.

## Still open

- Whether to publish to npm
- Whether the npm scope `@ryotai25` can be had. If not, only the scope changes: it is written in `package.json` and in the examples of the documentation, and `init` reads it from `package.json`

## Checked before implementation (2026-12-23)

| | Result |
|---|---|
| 1. Multiple users | Works. On 14.371, 13.351 and 14.371 under Docker: four simultaneous logins, syncing of simultaneous writes, refusal by permission, and creation through the UI. Requires `--noipdiscovery` and suppressing the tour |
| 2. Signature under Docker | Reusable with another data path if the host name is the same |
| 3. Compendium packs | Cannot be shared by symlink. Copy the packs only |
| 4. Terms of use | As we read them, servers need not run one at a time (see below) |
| 5. Gatekeeper | Blocks the app. `install` removes the quarantine attribute |

### Terms of use

The [EULA](https://foundryvtt.com/article/license/) allows several installations, and limits those accessible to anyone but the license owner to one at a time.

> only one hosted instance of the software may be accessible to users other than the license owner at any given time

The [FAQ](https://foundryvtt.com/article/faq/) also gives a private server for module development as an accepted use of the same license, provided that other people cannot get past the login screen. Listening on `127.0.0.1` only satisfies that.

Neither mentions automated tests or CI. This is our reading of the text, not something confirmed with Foundry.

## Plan

1. Finish the pre-implementation checks and record the results here (done)
2. Build direct launch, disposable worlds and login, then move the E2E tests of backstage and declutter onto them (done, in branches)
3. Add `source` and Docker (done), and use them in regrid and emoklore (in branches)
4. Extend to the remaining repos (done, in branches), merge, and remove every reference to `~/FoundryVTT`
5. Decide whether to publish

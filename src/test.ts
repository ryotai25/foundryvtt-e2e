import { type Page, test as base } from "@playwright/test";

import { ErrorCollector } from "./browser/errors.ts";
import { login, openPage, prepareContext, submitJoin, waitForReady } from "./browser/login.ts";
import {
  assertModulesActive,
  createWorld,
  ensureUser,
  GAMEMASTER,
  type Role,
} from "./browser/world.ts";
import { type FoundryServer, type ServerOptions, WORLD_ID } from "./server/index.ts";

export interface JoinOptions {
  readonly name: string;
  /** The user's role. A user that does not exist yet is created, as a PLAYER by default. */
  readonly role?: Role;
  /** Log in on this page, keeping its cookies, instead of in a new browser context. */
  readonly page?: Page;
}

export interface JoinAttempt {
  readonly page: Page;
  /** The HTTP status of the server's answer: 401 when it refuses. */
  readonly status: number;
}

export interface Foundry {
  /** The address of the running server. */
  readonly url: string;
  /** For example "14.371". */
  readonly version: string;
  /** Log a user in, in a browser context of their own. Resolves once Foundry is ready. */
  join(user: string | JoinOptions): Promise<Page>;
  /**
   * Send the join form of an existing user and report the answer, without waiting for Foundry to
   * load. For checking that the server refuses someone.
   */
  tryJoin(user: string | Pick<JoinOptions, "name" | "page">): Promise<JoinAttempt>;
  /** Load a page again, and wait until Foundry is ready. */
  reload(page: Page): Promise<void>;
  /** The id of the world. */
  readonly worldId: string;
  /** Read a file by its path in the data path, such as "Data/worlds/...". Undefined if missing. */
  readData(path: string): Promise<string | undefined>;
  /** Write a file in an existing folder of the data path. */
  writeData(path: string, text: string): Promise<void>;
  /**
   * Replace a folder of the data path with a copy of the folder `from`, such as a compendium pack
   * with the one in a new release. Foundry holds its packs open, so do that during a `restart`.
   */
  copyData(from: string, path: string): Promise<void>;
  /** Replace the world with a new one. Pages joined before this are closed. */
  reset(): Promise<void>;
  /**
   * Restart the server on the same world, running `whileStopped` in between. Pages joined before
   * this are closed.
   */
  restart(whileStopped?: () => Promise<void>): Promise<void>;
  /** Accept console errors and page exceptions that match, such as an expected refusal. */
  allowErrors(pattern: string | RegExp): void;
}

/** What the generated Playwright configuration passes to the fixtures. */
export interface FoundryTarget extends ServerOptions {
  readonly shareWorld: boolean;
  readonly language: string | undefined;
}

interface World {
  readonly server: FoundryServer;
  readonly file: string;
  /** Users known to exist. */
  readonly users: Set<string>;
  /** Whether the modules were seen to be active. */
  checked: boolean;
}

interface WorldHolder {
  current: World | undefined;
  /** A server on its way. If the test runs out of time meanwhile, nobody else will stop it. */
  starting: Promise<FoundryServer> | undefined;
}

export const test = base.extend<
  { foundry: Foundry },
  { foundryTarget: FoundryTarget | undefined; worldHolder: WorldHolder }
>({
  foundryTarget: [undefined, { option: true, scope: "worker" }],

  // Worker fixtures outlive a test file, so the test fixture replaces the world when it changes.
  worldHolder: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructuring pattern
    async ({}, use) => {
      const holder: WorldHolder = { current: undefined, starting: undefined };
      await use(holder);
      const starting = await holder.starting?.catch(() => undefined);
      await (starting ?? holder.current?.server)?.stop();
    },
    { scope: "worker" },
  ],

  foundry: async ({ browser, foundryTarget: target, worldHolder: holder }, use, testInfo) => {
    if (target === undefined) {
      throw new Error("Run these tests with: foundry-live-test test");
    }
    const errors = new ErrorCollector();
    let pages: { readonly user: string; readonly page: Page }[] = [];
    let preparing: Promise<void> = Promise.resolve();
    let ended = false;

    const replaceWorld = async (): Promise<World> => {
      await holder.current?.server.stop();
      holder.current = undefined;
      // A test that ran out of time carries on in the background.
      if (ended) throw new Error("The test is over");
      holder.starting = createWorld(browser, target, errors);
      const server = await holder.starting;
      holder.starting = undefined;
      const users = new Set([GAMEMASTER]);
      holder.current = { server, file: testInfo.file, users, checked: false };
      return holder.current;
    };
    const { current } = holder;
    let world =
      current !== undefined && (target.shareWorld || current.file === testInfo.file)
        ? current
        : await replaceWorld();

    const closePages = async (): Promise<void> => {
      const open = pages;
      pages = [];
      await Promise.all(open.map(async ({ page }) => page.context().close()));
    };
    const pageFor = async (name: string, given: Page | undefined): Promise<Page> => {
      const page = given ?? (await openPage(browser, world.server, name, errors, target.language));
      await prepareContext(page.context(), name, errors, target.language);
      pages = [...pages.filter((entry) => entry.page !== page), { user: name, page }];
      return page;
    };
    const prepareUser = async (name: string, role: Role | undefined): Promise<void> => {
      if (role === undefined && world.users.has(name)) return;
      // One at a time, so that simultaneous joins do not each log a Gamemaster in.
      const previous = preparing;
      preparing = (async () => {
        await previous.catch(() => undefined);
        const gamemaster = pages.find(
          ({ user, page }) =>
            user === GAMEMASTER && !page.isClosed() && page.url().endsWith("/game"),
        );
        await ensureUser(browser, world.server, errors, gamemaster?.page, name, role);
        world.users.add(name);
      })();
      await preparing;
    };

    await use({
      get url() {
        return world.server.url;
      },
      version: target.build.version,
      worldId: WORLD_ID,
      join: async (user) => {
        const {
          name,
          role,
          page: given,
        }: JoinOptions = typeof user === "string" ? { name: user } : user;
        await prepareUser(name, role);
        const page = await pageFor(name, given);
        await login(page, world.server, name);
        // Only once per world: a test may well switch a module off.
        if (!world.checked) {
          await assertModulesActive(page, world.server);
          world.checked = true;
        }
        return page;
      },
      tryJoin: async (user) => {
        const { name, page: given }: JoinOptions = typeof user === "string" ? { name: user } : user;
        const page = await pageFor(name, given);
        const response = await submitJoin(page, world.server, name);
        return { page, status: response.status() };
      },
      reload: async (page) => {
        const user = pages.find((entry) => entry.page === page)?.user ?? "The user";
        await page.reload();
        await waitForReady(page, user, world.server);
      },
      readData: async (path) => world.server.readData(path),
      writeData: async (path, text) => world.server.writeData(path, text),
      copyData: async (from, path) => world.server.copyData(from, path),
      reset: async () => {
        await closePages();
        world = await replaceWorld();
      },
      restart: async (whileStopped) => {
        await closePages();
        await world.server.restart(whileStopped);
      },
      allowErrors: (pattern) => {
        errors.allow(pattern);
      },
    });

    ended = true;
    await closePages();
    const remaining = errors.remaining();
    if (testInfo.status !== testInfo.expectedStatus || remaining.length > 0) {
      await testInfo.attach("foundry-server.log", {
        body: world.server.log(),
        contentType: "text/plain",
      });
    }
    if (remaining.length > 0) {
      throw new Error(`Errors in the browser during the test:\n${remaining.join("\n")}`);
    }
  },
});

export { expect } from "@playwright/test";

import { type Page, test as base } from "@playwright/test";

import { ErrorCollector } from "./browser/errors.ts";
import { login } from "./browser/login.ts";
import {
  assertModulesActive,
  createWorld,
  ensureUser,
  GAMEMASTER,
  type Role,
} from "./browser/world.ts";
import type { FoundryServer, ServerOptions } from "./server/index.ts";

export interface JoinOptions {
  readonly name: string;
  /** The user's role. A user that does not exist yet is created, as a PLAYER by default. */
  readonly role?: Role;
}

export interface Foundry {
  /** The address of the running server. */
  readonly url: string;
  /** For example "14.371". */
  readonly version: string;
  /** Log a user in, in a browser context of their own. Resolves once Foundry is ready. */
  join(user: string | JoinOptions): Promise<Page>;
  /** Replace the world with a new one. Pages joined before this are closed. */
  reset(): Promise<void>;
  /** Restart the server on the same world. Pages joined before this are closed. */
  restart(): Promise<void>;
  /** Accept console errors and page exceptions that match, such as an expected refusal. */
  allowErrors(pattern: string | RegExp): void;
}

/** What the generated Playwright configuration passes to the fixtures. */
export interface FoundryTarget extends ServerOptions {
  readonly shareWorld: boolean;
  readonly language: string | undefined;
}

interface WorldHolder {
  current: { readonly server: FoundryServer; readonly file: string; checked: boolean } | undefined;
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
      const holder: WorldHolder = { current: undefined };
      await use(holder);
      await holder.current?.server.stop();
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

    const replaceWorld = async (): Promise<FoundryServer> => {
      const old = holder.current;
      holder.current = undefined;
      await old?.server.stop();
      const server = await createWorld(browser, target);
      holder.current = { server, file: testInfo.file, checked: false };
      return server;
    };
    const reusable =
      holder.current !== undefined && (target.shareWorld || holder.current.file === testInfo.file);
    let server = reusable && holder.current ? holder.current.server : await replaceWorld();

    const closePages = async (): Promise<void> => {
      const open = pages;
      pages = [];
      await Promise.all(open.map(async ({ page }) => page.context().close()));
    };

    await use({
      get url() {
        return server.url;
      },
      version: target.build.version,
      join: async (user) => {
        const { name, role } = typeof user === "string" ? { name: user } : user;
        if (name !== GAMEMASTER) {
          // One at a time, so that simultaneous joins do not each log a Gamemaster in.
          const previous = preparing;
          preparing = (async () => {
            await previous;
            const gamemaster = pages.find(({ user: joined, page }) => {
              return joined === GAMEMASTER && !page.isClosed() && page.url().endsWith("/game");
            });
            await ensureUser(browser, server, gamemaster?.page, name, role);
          })();
          await preparing;
        }
        const page = await login(browser, server, name, errors, target.language);
        pages.push({ user: name, page });
        // Only once per world: a test may well switch a module off.
        if (holder.current?.checked === false) {
          await assertModulesActive(page, server);
          holder.current.checked = true;
        }
        return page;
      },
      reset: async () => {
        await closePages();
        server = await replaceWorld();
      },
      restart: async () => {
        await closePages();
        await server.restart();
      },
      allowErrors: (pattern) => {
        errors.allow(pattern);
      },
    });

    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("foundry-server.log", {
        body: server.log(),
        contentType: "text/plain",
      });
    }
    await closePages();
    const remaining = errors.remaining();
    if (remaining.length > 0) {
      throw new Error(`Errors in the browser during the test:\n${remaining.join("\n")}`);
    }
  },
});

export { expect } from "@playwright/test";

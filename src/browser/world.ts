import type { Browser, Page } from "@playwright/test";

import { type FoundryServer, type ServerOptions, startServer } from "../server/index.ts";
import { ErrorCollector } from "./errors.ts";
import { login, openPage, waitForReady } from "./login.ts";
import type { FoundryGlobals } from "./page-globals.ts";

export const GAMEMASTER = "Gamemaster";

export const ROLES = { PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 } as const;
export type Role = keyof typeof ROLES;

const moduleIds = ({ packages }: FoundryServer): string[] =>
  packages.filter(({ kind }) => kind === "module").map(({ id }) => id);

/** Log in as the Gamemaster just long enough to prepare something. */
async function asGamemaster<Result>(
  browser: Browser,
  server: FoundryServer,
  errors: ErrorCollector,
  work: (page: Page) => Promise<Result>,
): Promise<Result> {
  const page = await openPage(browser, server, GAMEMASTER, errors);
  try {
    await login(page, server, GAMEMASTER);
    return await work(page);
  } finally {
    await page.context().close();
  }
}

/** Start a server on a new world with every given module enabled. */
export async function createWorld(
  browser: Browser,
  options: ServerOptions,
  errors = new ErrorCollector(),
): Promise<FoundryServer> {
  const server = await startServer(options);
  const modules = moduleIds(server);
  if (modules.length === 0) return server;
  try {
    const unknown = await asGamemaster(browser, server, errors, (page) =>
      page.evaluate(async (ids) => {
        const { game } = globalThis as unknown as FoundryGlobals;
        const missing = ids.filter((id) => game?.modules.get(id) === undefined);
        const enabled = Object.fromEntries(ids.map((id) => [id, true]));
        if (missing.length === 0) {
          const current = game?.settings.get("core", "moduleConfiguration");
          await game?.settings.set("core", "moduleConfiguration", {
            ...(typeof current === "object" ? current : {}),
            ...enabled,
          });
        }
        return missing;
      }, modules),
    );
    if (unknown.length > 0) {
      throw new Error(
        `Foundry ${server.build.version} did not load ${unknown.join(", ")}. ` +
          "Check the manifest and its compatibility.",
      );
    }
    return server;
  } catch (error) {
    await server.stop();
    throw error;
  }
}

/**
 * Make sure a user exists, with the given role if one is named. Works through `gamemaster`, a page
 * where the Gamemaster is logged in, or else logs in for the purpose.
 */
export async function ensureUser(
  browser: Browser,
  server: FoundryServer,
  errors: ErrorCollector,
  gamemaster: Page | undefined,
  name: string,
  role: Role | undefined,
): Promise<void> {
  const work = async (page: Page): Promise<void> => {
    // The page may still be loading, when the Gamemaster is joining at the same time.
    await waitForReady(page, GAMEMASTER, server);
    await page.evaluate(
      async ({ userName, wanted, fallback }) => {
        const users = (globalThis as unknown as FoundryGlobals).game?.users;
        if (users === undefined) throw new Error("Foundry has no users");
        const existing = users.getName(userName);
        if (existing === undefined) {
          await users.documentClass.create({ name: userName, role: wanted ?? fallback });
        } else if (wanted !== undefined && existing.role !== wanted) {
          await existing.update({ role: wanted });
        }
      },
      {
        userName: name,
        wanted: role === undefined ? undefined : ROLES[role],
        fallback: ROLES.PLAYER,
      },
    );
  };
  await (gamemaster === undefined ? asGamemaster(browser, server, errors, work) : work(gamemaster));
}

/** Fail if a module is enabled but Foundry left it inactive, for example over a missing dependency. */
export async function assertModulesActive(page: Page, server: FoundryServer): Promise<void> {
  const modules = moduleIds(server);
  const inactive = await page.evaluate(
    (ids) =>
      ids.filter(
        (id) => (globalThis as unknown as FoundryGlobals).game?.modules.get(id)?.active !== true,
      ),
    modules,
  );
  if (inactive.length > 0) throw new Error(`Foundry did not activate: ${inactive.join(", ")}`);
}

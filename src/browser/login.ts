import type { Browser, Page } from "@playwright/test";

import type { FoundryServer } from "../server/index.ts";
import type { ErrorCollector } from "./errors.ts";
import type { FoundryGlobals } from "./page-globals.ts";

const LOGIN_TIMEOUT_MS = 30_000;

/** Log in to the world in a browser context of its own, and wait until Foundry is ready. */
export async function login(
  browser: Browser,
  server: FoundryServer,
  user: string,
  errors: ErrorCollector,
  language?: string,
): Promise<Page> {
  const context = await browser.newContext({ baseURL: server.url });
  try {
    // A new world opens with a tour that covers the screen a few seconds after the first login.
    await context.addInitScript(() => {
      const key = "core.tourProgress";
      if (localStorage.getItem(key) === null) {
        localStorage.setItem(key, JSON.stringify({ core: { welcome: 0 } }));
      }
    });
    if (language !== undefined) {
      await context.addInitScript((value) => {
        if (localStorage.getItem("core.language") === null) {
          localStorage.setItem("core.language", JSON.stringify(value));
        }
      }, language);
    }
    const page = await context.newPage();
    await errors.watch(page, user);
    await page.goto("/join");

    // The user field is free text in 14.366 and a select in the other builds.
    const select = page.locator("select[name=userId], select[name=userid]");
    const input = page.locator("input[name=username]");
    await select.or(input).first().waitFor();
    if ((await select.count()) > 0) {
      // Foundry disables users it believes are connected, including one that left a moment ago.
      await select.evaluate((element) => {
        for (const option of element.querySelectorAll("option")) option.disabled = false;
      });
      await select.selectOption({ label: user });
    } else {
      await input.fill(user);
    }
    await page.locator("button[name=join]").click();

    await waitForReady(page, user, server);
    await errors.watchNotifications(page);
    return page;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function waitForReady(page: Page, user: string, server: FoundryServer): Promise<void> {
  try {
    await page.waitForFunction(
      () => (globalThis as unknown as FoundryGlobals).game?.ready === true,
      undefined,
      { timeout: LOGIN_TIMEOUT_MS },
    );
  } catch (cause) {
    const tail = server.log().trimEnd().split("\n").slice(-10).join("\n");
    throw new Error(
      `${user} logged in but Foundry did not become ready (at ${page.url()}).\n` +
        `The end of the server log:\n${tail}`,
      { cause },
    );
  }
}

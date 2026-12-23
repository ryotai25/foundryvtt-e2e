import type { Browser, BrowserContext, Page, Response } from "@playwright/test";

import type { FoundryServer } from "../server/index.ts";
import type { ErrorCollector } from "./errors.ts";
import type { FoundryGlobals } from "./page-globals.ts";

const LOGIN_TIMEOUT_MS = 30_000;
const NAVIGATION_TIMEOUT_MS = 5000;
const NAVIGATION_ATTEMPTS = 4;

/** Collect the errors of a browser context, and keep Foundry's first-time screens out of it. */
export async function prepareContext(
  context: BrowserContext,
  user: string,
  errors: ErrorCollector,
  language?: string,
): Promise<void> {
  if (!(await errors.watch(context, user))) return;
  // A new world opens with a tour that covers the screen a few seconds after the first login.
  const defaults = {
    "core.tourProgress": { core: { welcome: 0 } },
    ...(language === undefined ? {} : { "core.language": language }),
  };
  await context.addInitScript((values) => {
    // The page starts out blank, and a blank page has no storage.
    if (location.protocol === "about:") return;
    for (const [key, value] of Object.entries(values)) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value));
    }
  }, defaults);
}

/** Open an empty page in a browser context of its own, prepared for Foundry. */
export async function openPage(
  browser: Browser,
  server: FoundryServer,
  user: string,
  errors: ErrorCollector,
  language?: string,
): Promise<Page> {
  const context = await browser.newContext({ baseURL: server.url });
  await prepareContext(context, user, errors, language);
  return context.newPage();
}

/**
 * Foundry sends a user it logs out to the join screen by itself. When that coincides with this
 * navigation, Chrome either aborts this one or never reports its end, so it is tried again. On a
 * busy machine that can happen more than once.
 */
async function openJoinScreen(page: Page, server: FoundryServer): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // The last attempt may take as long as the test has left.
      const timeout = attempt === NAVIGATION_ATTEMPTS ? 0 : NAVIGATION_TIMEOUT_MS;
      await page.goto(`${server.url}/join`, { timeout });
      return;
    } catch (error) {
      const collided = /ERR_ABORTED|interrupted by another navigation|Timeout/.test(String(error));
      if (!collided || page.isClosed() || attempt === NAVIGATION_ATTEMPTS) throw error;
      await page.waitForLoadState();
    }
  }
}

/** Fill in and send the join form. Returns the server's answer, which may be a refusal. */
export async function submitJoin(
  page: Page,
  server: FoundryServer,
  user: string,
): Promise<Response> {
  await openJoinScreen(page, server);
  // The user field is free text in 14.366 and a select in the other builds.
  const select = page.locator("select[name=userId], select[name=userid]");
  const input = page.locator("input[name=username]");
  await select.or(input).first().waitFor();
  if ((await select.count()) > 0) {
    // Foundry disables users it believes are connected, including one that left a moment ago.
    await select.evaluate((element) => {
      for (const option of element.querySelectorAll("option")) option.disabled = false;
    });
    const names = await select.locator("option").allTextContents();
    if (!names.some((name) => name.trim() === user)) {
      throw new Error(`The world has no user named ${user}`);
    }
    await select.selectOption({ label: user });
  } else {
    await input.fill(user);
  }
  const answer = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === "/join",
  );
  await page.locator("button[name=join]").click();
  return answer;
}

/** Log in on a page from `openPage`, and wait until Foundry is ready. */
export async function login(page: Page, server: FoundryServer, user: string): Promise<void> {
  const response = await submitJoin(page, server, user);
  if (!response.ok()) {
    throw new Error(`The server refused to let ${user} join (status ${response.status()})`);
  }
  await waitForReady(page, user, server);
}

export async function waitForReady(page: Page, user: string, server: FoundryServer): Promise<void> {
  try {
    await page.waitForFunction(
      () => (globalThis as unknown as FoundryGlobals).game?.ready === true,
      undefined,
      { timeout: LOGIN_TIMEOUT_MS },
    );
  } catch (cause) {
    const tail = server.log().trimEnd().split("\n").slice(-10).join("\n");
    throw new Error(
      `${user} is logged in, but Foundry did not become ready (at ${page.url()}).\n` +
        `The end of the server log:\n${tail}`,
      { cause },
    );
  }
}

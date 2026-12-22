import type { Page } from "@playwright/test";

import type { FoundryGlobals } from "./page-globals.ts";

const BINDING = "__foundryLiveTestNotified";

/**
 * Collects what went wrong in the pages of one test.
 *
 * Foundry also prints every notification to the console, so `ui.notifications.error("...")` looks
 * like a console error. An error whose whole text is a notification the page showed is left out.
 */
export class ErrorCollector {
  readonly #errors: { readonly user: string; readonly text: string }[] = [];
  readonly #notified = new Set<string>();
  readonly #allowed: (string | RegExp)[] = [];

  allow(pattern: string | RegExp): void {
    this.#allowed.push(pattern);
  }

  add(user: string, text: string): void {
    this.#errors.push({ user, text });
  }

  notified(text: string): void {
    this.#notified.add(text.trim());
  }

  remaining(): string[] {
    return this.#errors
      .filter(
        ({ text }) =>
          !this.#notified.has(text.trim()) &&
          !this.#allowed.some((pattern) =>
            typeof pattern === "string" ? text.includes(pattern) : text.search(pattern) !== -1,
          ),
      )
      .map(({ user, text }) => `[${user}] ${text}`);
  }

  /** Start listening to a page. Call before it navigates anywhere. */
  async watch(page: Page, user: string): Promise<void> {
    page.on("pageerror", (error) => {
      this.add(user, error.stack ?? error.message);
    });
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const { url } = message.location();
      // Chrome reports a failed request without saying which one.
      const failedRequest = message.text().startsWith("Failed to load resource");
      this.add(user, failedRequest ? `${message.text()} ${url}` : message.text());
    });
    await page.exposeFunction(BINDING, (text: string) => {
      this.notified(text);
    });
    // As an init script, so that it also covers the page after a reload.
    await page.addInitScript(reportNotifications, BINDING);
  }
}

/** Runs in the page: report every notification that is a message rather than a failure. */
function reportNotifications(binding: string): void {
  const scope = globalThis as unknown as FoundryGlobals & Record<string, unknown>;
  const timer = setInterval(() => {
    const notifications = scope.ui?.notifications;
    if (notifications === undefined || notifications === null) return;
    clearInterval(timer);
    const report = scope[binding] as (text: string) => Promise<void>;
    const notify = notifications.notify.bind(notifications);
    Object.assign(notifications, {
      notify: (message: unknown, ...rest: readonly unknown[]) => {
        const notification = notify(message, ...rest);
        // A notified Error object is a failure, not a message to the user.
        if (!(message instanceof Error) && typeof notification?.message === "string") {
          const holder = document.createElement("template");
          holder.innerHTML = notification.message;
          void report(holder.content.textContent);
        }
        return notification;
      },
    });
  }, 20);
}

import type { BrowserContext, Page } from "@playwright/test";

import type { FoundryGlobals } from "./page-globals.ts";

const BINDING = "__foundryLiveTestNotified";

interface Problem {
  readonly user: string;
  /** Tells pages apart. Any object will do. */
  readonly page: object | null;
  readonly text: string;
}

/**
 * Collects what went wrong in the pages of one test.
 *
 * Foundry also prints every notification to the console, so `ui.notifications.error("...")` looks
 * like a console error. Each error notification accounts for one console error with exactly its
 * text on the same page.
 */
export class ErrorCollector {
  readonly #problems: Problem[] = [];
  readonly #notified: Omit<Problem, "user">[] = [];
  readonly #allowed: (string | RegExp)[] = [];
  readonly #watched = new WeakSet<BrowserContext>();

  allow(pattern: string | RegExp): void {
    this.#allowed.push(pattern);
  }

  add(problem: Problem): void {
    this.#problems.push(problem);
  }

  notified(page: object | null, text: string): void {
    this.#notified.push({ page, text: text.trim() });
  }

  remaining(): string[] {
    const notified = [...this.#notified];
    return this.#problems
      .filter(({ page, text }) => {
        const index = notified.findIndex(
          (entry) => entry.page === page && entry.text === text.trim(),
        );
        if (index !== -1) notified.splice(index, 1);
        return index === -1 && !this.#isAllowed(text);
      })
      .map(({ user, text }) => `[${user}] ${text}`);
  }

  #isAllowed(text: string): boolean {
    return this.#allowed.some((pattern) =>
      typeof pattern === "string" ? text.includes(pattern) : text.search(pattern) !== -1,
    );
  }

  /**
   * Listen to every page of a context, including any that open later. Returns false if that was
   * done before.
   */
  async watch(context: BrowserContext, user: string): Promise<boolean> {
    if (this.#watched.has(context)) return false;
    this.#watched.add(context);
    context.on("weberror", (webError) => {
      const thrown = webError.error();
      const { message, stack = "" } = thrown;
      // The stack is empty when something other than an Error was thrown.
      const text = stack.includes(message) ? stack : `${message}\n${stack}`.trim();
      this.add({ user, page: webError.page(), text });
    });
    context.on("console", (message) => {
      if (message.type() !== "error") return;
      const { url } = message.location();
      // Chrome reports a failed request without saying which one.
      const failedRequest = message.text().startsWith("Failed to load resource");
      const text = failedRequest ? `${message.text()} ${url}` : message.text();
      this.add({ user, page: message.page(), text });
    });
    await context.exposeBinding(BINDING, ({ page }: { page: Page }, text: string) => {
      this.notified(page, text);
    });
    await context.addInitScript(reportNotifications, BINDING);
    return true;
  }
}

/** Runs in the page: report every error notification that is a message rather than a failure. */
function reportNotifications(binding: string): void {
  const scope = globalThis as unknown as FoundryGlobals & Record<string, unknown>;
  const timer = setInterval(() => {
    const notifications = scope.ui?.notifications;
    if (notifications === undefined || notifications === null) return;
    clearInterval(timer);
    const report = scope[binding] as (text: string) => Promise<void>;
    // Looked up on every call, because a module may wrap the method of the class later on.
    const own = Object.hasOwn(notifications, "notify")
      ? notifications.notify.bind(notifications)
      : undefined;
    const inherited = Object.getPrototypeOf(notifications) as typeof notifications;
    Object.assign(notifications, {
      notify: (message: unknown, type?: unknown, options?: { readonly console?: boolean }) => {
        const notification =
          own === undefined
            ? inherited.notify.call(notifications, message, type, options)
            : own(message, type, options);
        // A notified Error object is a failure, not a message to the user.
        const isMessage = type === "error" && !(message instanceof Error);
        if (isMessage && options?.console !== false && typeof notification?.message === "string") {
          const holder = document.createElement("template");
          holder.innerHTML = notification.message;
          void report(holder.content.textContent);
        }
        return notification;
      },
    });
  }, 20);
}

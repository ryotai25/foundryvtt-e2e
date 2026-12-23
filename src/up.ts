import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "@playwright/test";

import { createWorld } from "./browser/world.ts";
import type { ServerOptions } from "./server/index.ts";

/** Start a world with its modules enabled, and keep it running until interrupted. */
export async function up(options: ServerOptions): Promise<void> {
  let interrupted = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      interrupted = true;
    });
  }
  // Playwright would end this process on a signal, before the server and its data are gone.
  const browser = await chromium.launch({
    channel: "chrome",
    handleSIGINT: false,
    handleSIGTERM: false,
  });
  let server;
  try {
    server = await createWorld(browser, options);
  } finally {
    await browser.close();
  }
  console.log(`Foundry ${options.build.version} is running at ${server.url}`);
  console.log("Log in as Gamemaster, without a password. Press Ctrl+C to stop.");
  const isInterrupted = (): boolean => interrupted;
  while (!isInterrupted() && server.exitReason() === undefined) await sleep(200);
  const exit = isInterrupted() ? undefined : server.exitReason();
  await server.stop();
  if (exit !== undefined) {
    throw new Error(`Foundry stopped by itself (${exit}).\n${server.log().slice(-2000)}`);
  }
  console.log(
    options.dataPath === undefined
      ? "Stopped, and deleted the world"
      : `Stopped. The world is kept in ${options.dataPath}`,
  );
}

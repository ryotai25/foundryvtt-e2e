import { chromium } from "@playwright/test";

import { createWorld } from "./browser/world.ts";
import type { ServerOptions } from "./server/index.ts";

/** Start a world with its modules enabled, and keep it running until interrupted. */
export async function up(options: ServerOptions): Promise<void> {
  const interrupted = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        resolve();
      });
    }
  });
  const browser = await chromium.launch({ channel: "chrome" });
  let server;
  try {
    server = await createWorld(browser, options);
  } finally {
    await browser.close();
  }
  console.log(`Foundry ${options.build.version} is running at ${server.url}`);
  console.log("Log in as Gamemaster, without a password. Press Ctrl+C to stop.");
  await interrupted;
  await server.stop();
  console.log(
    options.dataPath === undefined
      ? "Stopped, and deleted the world"
      : `Stopped. The world is kept in ${options.dataPath}`,
  );
}

const FLAGS = new Set(["--docker", "--help", "-h"]);
const WITH_VALUE = new Set(["--config", "--foundry"]);

/**
 * Separate the arguments of the `test` command into this tool's own and those for Playwright. This
 * way the arguments of an npm script can be either kind. After a "--", all are for Playwright.
 */
export function splitTestArgs(args: readonly string[]): { own: string[]; passed: string[] } {
  const [command, ...rest] = args;
  const own = command === undefined ? [] : [command];
  const passed: string[] = [];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] ?? "";
    if (arg === "--") {
      passed.push(...rest.slice(index + 1));
      break;
    }
    const [name = ""] = arg.split("=");
    if (!FLAGS.has(arg) && !WITH_VALUE.has(name)) {
      passed.push(arg);
      continue;
    }
    own.push(arg);
    if (arg === name && WITH_VALUE.has(name)) {
      index += 1;
      own.push(...rest.slice(index, index + 1));
    }
  }
  return { own, passed };
}

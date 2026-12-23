import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";

const STOP_TIMEOUT_MS = 5000;

/** A process that ends when its standard input closes. */
export interface Child {
  /** Why the process is no longer running, or undefined while it is. */
  exitReason(): string | undefined;
  /** Close the standard input, and kill the process if it is still there after a while. */
  stop(kill?: () => void): Promise<void>;
  /** Whether a signal ended the process, so that it could not clean up. */
  wasKilled(): boolean;
}

export async function startChild(
  command: string,
  args: readonly string[],
  onOutput: (text: string) => void,
): Promise<Child> {
  const child: ChildProcess = spawn(command, [...args], {
    stdio: ["pipe", "pipe", "pipe"],
    // Ctrl+C in a terminal reaches the whole process group. The server has to outlive the browsers
    // that use it, so it gets a group of its own. On Windows this would open a console window.
    detached: process.platform !== "win32",
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => {
      onOutput(chunk.toString());
    });
  }
  await once(child, "spawn");
  const exitReason = (): string | undefined =>
    child.exitCode === null ? (child.signalCode ?? undefined) : `exit code ${child.exitCode}`;
  return {
    exitReason,
    wasKilled: () => child.signalCode !== null,
    stop: async (kill = () => child.kill("SIGKILL")) => {
      if (exitReason() !== undefined) return;
      const exited = once(child, "exit");
      // Signals would end the process on Windows without letting Foundry release its lock.
      child.stdin?.end();
      const force = setTimeout(kill, STOP_TIMEOUT_MS);
      await exited;
      clearTimeout(force);
    },
  };
}

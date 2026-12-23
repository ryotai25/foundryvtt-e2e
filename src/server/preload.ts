/**
 * Loaded into the Foundry process before Foundry itself.
 *
 * - Listen on the loopback interface only. Foundry has no option for this, and its license allows
 *   extra servers only while nobody else can log in to them.
 * - Exit when the process that started the server goes away, even if it was killed.
 *
 * Imported as "preload?container", it listens on every interface of the container, whose port is
 * published on the loopback interface of the host. The image runs Foundry in the background, away
 * from the standard input, so that of the container's first process is watched instead.
 */
import { openSync } from "node:fs";
import { Server, Socket } from "node:net";

const LISTENING = "foundry-live-test: listening";

const inContainer = new URL(import.meta.url).search === "?container";
const host = inContainer ? "0.0.0.0" : "127.0.0.1";

// oxlint-disable-next-line typescript/unbound-method -- called below with the right receiver
const { listen } = Server.prototype;

Server.prototype.listen = function (this: Server, ...args: unknown[]): Server {
  const [port] = args;
  if (typeof port !== "number") {
    throw new TypeError("foundry-live-test: Foundry listened in an unexpected way");
  }
  const callback = args.find((arg) => typeof arg === "function");
  this.once("listening", () => {
    // Tells the parent that whatever answers on this port from now on is this process.
    console.log(LISTENING);
  });
  Reflect.apply(listen, this, [{ port, host }, callback]);
  return this;
};

const input = inContainer
  ? new Socket({ fd: openSync("/proc/1/fd/0", "r"), readable: true, writable: false })
  : process.stdin;
input.once("end", () => process.exit());
input.resume();

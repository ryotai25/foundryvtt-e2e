/**
 * Loaded into the Foundry process before Foundry itself.
 *
 * - Listen on the loopback interface only. Foundry has no option for this, and its license allows
 *   extra servers only while nobody else can log in to them.
 * - Exit when the process that started the server goes away, even if it was killed.
 */
import { Server } from "node:net";

// oxlint-disable-next-line typescript/unbound-method -- called below with the right receiver
const { listen } = Server.prototype;

Server.prototype.listen = function (this: Server, ...args: unknown[]): Server {
  const [port] = args;
  if (typeof port !== "number") {
    throw new TypeError("foundry-live-test: Foundry listened in an unexpected way");
  }
  const callback = args.find((arg) => typeof arg === "function");
  Reflect.apply(listen, this, [{ port, host: "127.0.0.1" }, callback]);
  return this;
};

process.stdin.once("end", () => process.exit());
process.stdin.resume();

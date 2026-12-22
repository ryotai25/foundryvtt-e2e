/**
 * Loaded into the Foundry process before Foundry itself.
 *
 * - Listen on the loopback interface only. Foundry has no option for this, and its license allows
 *   extra servers only while nobody else can log in to them. In a container the variable below
 *   widens it, and the port is published on the loopback interface of the host instead.
 * - Exit when the process that started the server goes away, even if it was killed.
 */
import { Server } from "node:net";

const LISTENING = "foundry-live-test: listening";

const host = process.env["FOUNDRY_LIVE_TEST_LISTEN"] ?? "127.0.0.1";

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

process.stdin.once("end", () => process.exit());
process.stdin.resume();

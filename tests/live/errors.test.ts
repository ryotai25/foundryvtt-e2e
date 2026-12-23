import { expect, test } from "../../src/index.ts";

/** Called at the end, so that a test that fails before it reaches the error does not count. */
function expectFailure(): void {
  test.fail();
}

test("an error notification is not a failure", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  await gm.reload();
  await gm.waitForFunction(() => game.ready);
  const shown = gm.waitForEvent("console", (message) => message.text().includes("Pick a <target>"));
  await gm.evaluate(() => {
    ui.notifications.error("Pick a &lt;target&gt; first");
  });
  await shown;
});

test("a module can wrap the method that shows notifications", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const calls = await gm.evaluate(() => {
    let count = 0;
    const wrapped = Object.getPrototypeOf(ui.notifications) as typeof ui.notifications;
    // oxlint-disable-next-line typescript/unbound-method -- called below with the right receiver
    const { notify } = wrapped;
    wrapped.notify = function (...args) {
      count += 1;
      return notify.call(this, ...args);
    };
    ui.notifications.error("Seen by the wrapper");
    return count;
  });
  expect(calls).toBe(1);
});

test("an uncaught exception fails the test", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const thrown = gm.waitForEvent("pageerror");
  await gm.evaluate(() => {
    setTimeout(() => {
      throw new Error("broken module");
    });
  });
  await thrown;
  expectFailure();
});

test("a console error fails the test", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  await gm.evaluate(() => {
    console.error("something broke");
  });
  expectFailure();
});

test("an error in a second page of the same user fails the test", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const second = await gm.context().newPage();
  await second.goto("/game");
  await second.evaluate(() => {
    console.error("broken in the second page");
  });
  expectFailure();
});

test("an error in a page of the test's own fails the test", async ({ browser, foundry }) => {
  const own = await (await browser.newContext()).newPage();
  await foundry.join({ name: "Gamemaster", page: own });
  await own.evaluate(() => {
    console.error("broken in a page of the test's own");
  });
  expectFailure();
});

test("a thrown value that is not an Error can be allowed", async ({ foundry }) => {
  foundry.allowErrors("just a string");
  const gm = await foundry.join("Gamemaster");
  const thrown = gm.context().waitForEvent("weberror");
  await gm.evaluate(() => {
    setTimeout(() => {
      // oxlint-disable-next-line typescript/only-throw-error -- this is the case under test
      throw "just a string";
    });
  });
  await thrown;
});

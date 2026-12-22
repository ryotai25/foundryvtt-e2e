import { test } from "../../src/index.ts";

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

test("an uncaught exception fails the test", async ({ foundry }) => {
  test.fail();
  const gm = await foundry.join("Gamemaster");
  const thrown = gm.waitForEvent("pageerror");
  await gm.evaluate(() => {
    setTimeout(() => {
      throw new Error("broken module");
    });
  });
  await thrown;
});

test("a console error fails the test", async ({ foundry }) => {
  test.fail();
  const gm = await foundry.join("Gamemaster");
  await gm.evaluate(() => {
    console.error("something broke");
  });
});

test("an error in a second page of the same user fails the test", async ({ foundry }) => {
  test.fail();
  const gm = await foundry.join("Gamemaster");
  const second = await gm.context().newPage();
  await second.goto("/game");
  await second.evaluate(() => {
    console.error("broken in the second page");
  });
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

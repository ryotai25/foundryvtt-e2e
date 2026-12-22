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

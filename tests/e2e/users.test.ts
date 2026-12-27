import { expect, test } from "../../src/index.ts";

test("several users share one world, each with their own permissions", async ({ foundry }) => {
  const [gm, owner, other] = [
    await foundry.join("Gamemaster"),
    ...(await Promise.all([
      foundry.join("Owner"),
      foundry.join({ name: "Other", role: "TRUSTED" }),
    ])),
  ];
  expect(await owner.evaluate(() => game.user.role)).toBe(1);
  expect(await other.evaluate(() => game.user.role)).toBe(2);

  const id = await gm.evaluate(async () => {
    const user = game.users.getName("Owner")?.id ?? "";
    const entry = await JournalEntry.create({ name: "Plan", ownership: { default: 0, [user]: 3 } });
    return entry.id;
  });
  await owner.waitForFunction((entry) => game.journal.get(entry)?.visible === true, id);
  await owner.evaluate((entry) => game.journal.get(entry)?.update({ name: "Renamed" }), id);
  await gm.waitForFunction((entry) => game.journal.get(entry)?.name === "Renamed", id);

  foundry.allowErrors("lacks permission to update JournalEntry");
  await expect(
    other.evaluate((entry) => game.journal.get(entry)?.update({ name: "Stolen" }), id),
  ).rejects.toThrow("lacks permission");
  expect(await gm.evaluate((entry) => game.journal.get(entry)?.name, id)).toBe("Renamed");
});

test("the screen stays usable after the first login", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  await gm.locator('[data-action="tab"][data-tab="journal"]').click();
  // The welcome tour would create a scene, then cover the page about two seconds after login.
  await gm.waitForTimeout(3000);
  expect(await gm.evaluate(() => game.scenes.size)).toBe(0);
  await gm.locator('#journal [data-action="createEntry"]').click();
  await gm.locator('dialog input[name="name"]').fill("From the screen");
  await gm.locator('dialog button[data-action="ok"]').click();
  await gm.waitForFunction(() => game.journal.getName("From the screen") !== undefined);
});

test("users can join in any order, and again after leaving", async ({ foundry }) => {
  const first = await foundry.join("Player");
  await first.context().close();
  const again = await foundry.join("Player");
  await foundry.join("Gamemaster");
  await again.waitForFunction(() => game.users.getName("Gamemaster")?.active === true);
});

test("a refused login is reported, and a page can join again", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  const player = await foundry.join("Player");

  await gm.evaluate(() => game.users.getName("Player")?.update({ role: 0 }));
  foundry.allowErrors("status of 401");
  expect((await foundry.tryJoin({ name: "Player", page: player })).status).toBe(401);
  expect((await foundry.tryJoin("Player")).status).toBe(401);

  await gm.evaluate(() => game.users.getName("Player")?.update({ role: 1 }));
  expect(await foundry.join({ name: "Player", page: player })).toBe(player);
});

test("everyone can join at the same moment, the Gamemaster included", async ({ foundry }) => {
  const names = ["Gamemaster", "Alice", "Bob", "Cat"];
  const [gm] = await Promise.all(names.map(async (name) => foundry.join(name)));
  await gm?.waitForFunction(
    (all) => all.every((name) => game.users.getName(name)?.active === true),
    names,
  );
  await expect(foundry.tryJoin("Nobody")).rejects.toThrow("no user named Nobody");
});

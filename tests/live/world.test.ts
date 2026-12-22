import { expect, test } from "../../src/index.ts";

const KEY = ["live-test-notes", "greeting"] as const;

test("a file starts with a new world and its module enabled", async ({ foundry }) => {
  const gm = await foundry.join("Gamemaster");
  expect(await gm.evaluate(() => game.journal.size)).toBe(0);
  expect(await gm.evaluate(([scope, key]) => game.settings.get(scope, key), KEY)).toBe("hello");
  expect(
    await gm.evaluate(
      async () => (await game.packs.get("live-test-notes.notes")?.getDocuments())?.length,
    ),
  ).toBe(0);
  await gm.evaluate(([scope, key]) => game.settings.set(scope, key, "changed"), KEY);
});

test("tests in a file share the world until it is reset", async ({ foundry }) => {
  const before = await foundry.join("Gamemaster");
  expect(await before.evaluate(([scope, key]) => game.settings.get(scope, key), KEY)).toBe(
    "changed",
  );
  await foundry.reset();
  expect(before.isClosed()).toBe(true);
  const after = await foundry.join("Gamemaster");
  expect(await after.evaluate(([scope, key]) => game.settings.get(scope, key), KEY)).toBe("hello");
});

test("a restart keeps the world", async ({ foundry }) => {
  const before = await foundry.join("Gamemaster");
  await before.evaluate(([scope, key]) => game.settings.set(scope, key, "kept"), KEY);
  const file = `Data/worlds/${foundry.worldId}/note.txt`;
  expect(await foundry.readData(file)).toBeUndefined();
  await foundry.restart(async () => {
    await expect(fetch(foundry.url)).rejects.toThrow("fetch failed");
    await foundry.writeData(file, "written while stopped");
  });
  expect(await foundry.readData(file)).toBe("written while stopped");
  expect(before.isClosed()).toBe(true);
  const after = await foundry.join("Player");
  expect(await after.evaluate(([scope, key]) => game.settings.get(scope, key), KEY)).toBe("kept");
});

test("the package under test cannot be written to", async ({ foundry }) => {
  await expect(
    foundry.writeData("Data/modules/live-test-notes/notes.js", "overwritten"),
  ).rejects.toThrow();
  await expect(foundry.writeData("../outside.txt", "")).rejects.toThrow("not inside");
});

Hooks.once("init", () => {
  game.settings.register("live-test-notes", "greeting", {
    scope: "world",
    config: false,
    type: String,
    default: "hello",
  });
});

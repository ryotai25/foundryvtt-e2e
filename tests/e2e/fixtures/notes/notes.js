Hooks.once("init", () => {
  game.settings.register("e2e-notes", "greeting", {
    scope: "world",
    config: false,
    type: String,
    default: "hello",
  });
});

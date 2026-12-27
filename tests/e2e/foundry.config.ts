import { defineConfig } from "../../src/index.ts";

export default defineConfig({
  foundry: (process.env["FOUNDRY_VERSIONS"] ?? "13,14").split(","),
  packages: [{ path: "fixtures/notes" }],
  testDir: ".",
});

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["functions/tests/emulator/**/*.test.ts", "tests/rules/**/*.test.ts"],
    hookTimeout: 120_000,
    testTimeout: 30_000,
    fileParallelism: false,
    sequence: {
      concurrent: false,
    },
  },
});

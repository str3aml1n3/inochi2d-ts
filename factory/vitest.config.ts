import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
        },
      },
      {
        // Runtime loading tests need the official oracle (npm run oracle:build).
        // They FAIL, never skip, when the oracle is missing.
        test: {
          name: "runtime",
          include: ["test/runtime/**/*.test.ts"],
          testTimeout: 60_000,
        },
      },
    ],
  },
});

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
        // Tests that run the official SDK need the native bridge (npm run native:build).
        // They FAIL, never skip, when it is missing.
        test: {
          name: "native",
          include: ["test/native/**/*.test.ts"],
          testTimeout: 60_000,
        },
      },
    ],
  },
});

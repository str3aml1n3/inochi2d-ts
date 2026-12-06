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
      {
        // The Three.js viewer in headless Chromium (Playwright), drawing the
        // official runtime's draw list. Needs the native bridge and Chromium.
        test: {
          name: "viewer",
          include: ["test/viewer/**/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});

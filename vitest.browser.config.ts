import { defineConfig } from "vitest/config";

/** `npm run test:browser`: the widget in a real Chromium, with the real server. */
export default defineConfig({
  test: {
    include: ["apps/*/test/**/*.browser.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 15_000 } },
  },
});

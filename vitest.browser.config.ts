import { defineConfig } from "vitest/config";

/** `npm run test:browser`: the widget with the real server, and the page of the calls, in a real Chromium. */
export default defineConfig({
  test: {
    include: ["{apps,agents}/*/test/**/*.browser.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 15_000 } },
  },
});

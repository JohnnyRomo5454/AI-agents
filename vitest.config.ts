import { configDefaults, defineConfig } from "vitest/config";

/** Without a real server, everything runs on PGlite except the files that need several connections. */
const needsServer = process.env.DATABASE_URL ? [] : ["**/*.postgres.test.ts"];

export default defineConfig({
  test: {
    include: ["{packages,agents,apps,examples}/*/test/**/*.test.ts", "{scripts,tools}/**/*.test.ts"],
    exclude: [...configDefaults.exclude, ...needsServer, "**/*.browser.test.ts"],
  },
});

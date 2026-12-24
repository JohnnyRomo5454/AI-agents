import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import { dependencyRule } from "./tools/eslint/dependency-rule.ts";

const notSkipped = ["it", "test", "describe"].flatMap((object) =>
  ["skip", "only", "todo"].map((property) => ({ object, property, message: "Every test runs, always." })),
);

export default defineConfig(
  { ignores: ["**/node_modules/", "apps/demo-site/public/", "agents/*/demo/public/", "examples/*/vendor/", "**/dist/", "coverage/", ".data/"] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    plugins: { repo: { rules: { "dependency-rule": dependencyRule } } },
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "repo/dependency-rule": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      // Adapters are async by contract even when an implementation has nothing to await.
      "@typescript-eslint/require-await": "off",
      "no-restricted-properties": ["error", ...notSkipped],
      "no-warning-comments": ["error", { terms: ["todo", "fixme", "xxx"] }],
      eqeqeq: "error",
    },
  },
  {
    // The product receives its clock, ids and randomness, so any run can be repeated exactly.
    files: ["{packages,agents,apps}/*/src/**/*.{ts,tsx}", "agents/**/*.ts"],
    ignores: ["packages/core/src/{clock,ids}.ts", "**/demo.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Use the injected Clock." },
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: "Use the injected Clock." },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: "Use the injected Random." },
        { selector: "Identifier[name='randomUUID']", message: "Use the injected IdGenerator." },
      ],
    },
  },
);

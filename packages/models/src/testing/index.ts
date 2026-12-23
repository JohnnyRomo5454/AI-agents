/**
 * Contract tests that every adapter passes, the mock included:
 *
 *   describe("MyModel", () => {
 *     it.each(modelProviderContract)("$name", ({ check }) => check(createMyModel));
 *   });
 */
export * from "./embedding-contract.ts";
export * from "./model-contract.ts";

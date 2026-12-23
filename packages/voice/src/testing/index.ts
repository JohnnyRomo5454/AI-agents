/**
 * What the calls need to be tested without a phone. The contracts are for whoever remembers the calls, and for the
 * adapter of each voice platform:
 *
 *   describe("MyCallStore", () => {
 *     it.each(callStoreContract)("$name", ({ check }) => check(createMyCallStore));
 *   });
 */
export * from "./call-store-contract.ts";
export { FakeVoicePlatform } from "./fake-platform.ts";
export * from "./platform-contract.ts";
export { SILENCE, simulateCall, type CallerStep, type CallMoment, type CallScript, type Fault, type SimulatorDeps } from "./simulator.ts";

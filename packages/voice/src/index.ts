/** Public entry: other packages can import only what is exported here. */
export { isEmergency } from "./emergency.ts";
export { VoiceGateway, type Desk, type GatewayOptions, type VoiceGatewayDeps } from "./gateway.ts";
export { MemoryCallStore } from "./memory-store.ts";
export { EMERGENCY, type CallNote, type VoiceTool } from "./report.ts";
export { atTime, firstSentences, forSpeech, MAX_OPTIONS, sayDate, sayDigits, sayMoment, sayMoney, sayNumber, sayOptions, sayPhone, sayTime, spellEmail } from "./speech.ts";
export { readWhen, type When } from "./when.ts";

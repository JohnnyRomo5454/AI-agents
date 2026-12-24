/** The configuration of Bright Home's receptionist for a real voice platform, built from its blueprint and tools. */
import { buildSystemPrompt } from "@ai-agents/agent-engine";
import { AppError, type Language, type VoicePlatform } from "@ai-agents/contracts";
import { RetellVoice, VapiVoice } from "@ai-agents/voice";
import { brightHomeDesk, ON_DUTY } from "../bright-home/index.ts";
import { blueprint, openPhone } from "./world.ts";

export const PLATFORMS = ["retell", "vapi"] as const;
export type PlatformName = (typeof PLATFORMS)[number];

export interface VoiceConfigOptions {
  platform: PlatformName;
  webhookUrl: string;
  language?: Language;
}

const transfers = { transfer_to_desk: brightHomeDesk.phone, transfer_to_on_duty: ON_DUTY.phone };

/** Without any key: writing the configuration signs nothing. */
const platformOf = (name: PlatformName, language: Language): VoicePlatform =>
  name === "retell"
    ? new RetellVoice({ apiKey: "", transfers, language: language === "es" ? ["es-419"] : ["en-US"] })
    : new VapiVoice({ auth: { hmacSecret: "" }, transfers, assistantName: blueprint.name });

export async function voiceConfig({ platform, webhookUrl, language = "en" }: VoiceConfigOptions): Promise<unknown> {
  if (!URL.canParse(webhookUrl) || new URL(webhookUrl).protocol !== "https:") throw new AppError("invalid_input", "The address of the webhook has to start with https://");
  // Only the definitions of the tools are used: nothing is searched or booked.
  const { engine } = await openPhone({ knowledge: { search: () => Promise.reject(new AppError("internal", "Nothing is searched while exporting")) } });
  return platformOf(platform, language).exportAssistant({ systemPrompt: buildSystemPrompt(blueprint), greeting: blueprint.greeting[language], tools: engine.actionsOf(blueprint), webhookUrl });
}

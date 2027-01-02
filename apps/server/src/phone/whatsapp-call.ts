/**
 * A call by WhatsApp, answered by the same assistant as the phone.
 *
 * WhatsApp gives the offer of a connection, and the platform of voice answers offers, so they are introduced to each
 * other: the audio goes straight between them and never passes through this server.
 *
 * - The calls of WhatsApp: https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/user-initiated-calls
 * - The call without a number of Retell: https://docs.retellai.com/api-references/create-web-call
 * - How its browser connects: `src/gateway-transport.ts` of https://www.npmjs.com/package/retell-client-js-sdk/v/3.0.6
 *
 * Read on 2027-01-02. That day the side of Retell was tried for real, with a browser in the place of WhatsApp: it was
 * connected in half a second and heard the greeting. The side of WhatsApp was tested with invented deliveries only.
 */
import type { TenantId } from "@ai-agents/contracts";
import { AppError } from "@ai-agents/contracts";
import type { OfferedCall, WhatsAppChannel } from "@ai-agents/channels";
import { isOverLimit } from "../http/limits.ts";
import type { Runtime } from "../runtime.ts";
import { CANNOT_CALL } from "../texts.ts";
import type { PhoneLine } from "./line.ts";

export interface WhatsAppLine {
  tenantId: TenantId;
  connectionId: string;
  channel: WhatsAppChannel;
}

/** What goes with the call to the platform, and comes back signed when it ends. */
export const callMetadata = ({ connectionId }: Pick<WhatsAppLine, "connectionId">, { callId, from }: OfferedCall) => ({ channel: "whatsapp", from, whatsapp_call: callId, connection: connectionId });

/** Why it cannot be answered, for the log. Undefined: it can. */
async function refusalOf(runtime: Runtime, tenantId: TenantId, line: PhoneLine | undefined, from: string): Promise<string | undefined> {
  if (line === undefined) return "the business has no phone folder in this server";
  if (line.answerOffer === undefined) return "its assistant is not created in Retell yet";
  if ((await runtime.phones?.accepts(line, from)) !== true) return "blocked, or too many calls in an hour";
  // The minutes of the month are used up, and the business chose that its calls go to a person.
  const passes = await runtime.storage.forServer(tenantId, (_, { phone }) => phone.passesTo());
  return passes === null ? undefined : "the limit of the month";
}

export async function takeCall(runtime: Runtime, whatsapp: WhatsAppLine, call: OfferedCall): Promise<void> {
  const { tenantId, channel } = whatsapp;
  // WhatsApp delivers again what it thinks that was lost.
  if (await isOverLimit(runtime, tenantId, `whatsapp-call:${call.callId}`, 1)) return;
  const logger = runtime.logger.child("whatsapp-call", { tenantId });
  const line = runtime.phones?.lineOf(tenantId);
  try {
    const why = await refusalOf(runtime, tenantId, line, call.from);
    if (why !== undefined) throw new AppError("forbidden", why);
    const answer = await line?.answerOffer?.(call.sdp, callMetadata(whatsapp, call));
    if (answer === undefined) throw new AppError("internal", "There is no answer");
    // First the connection, and then the voice: this way the first words are not cut.
    await channel.answerCall(call.callId, "pre_accept", answer);
    await channel.answerCall(call.callId, "accept", answer);
    logger.info("A call of WhatsApp was answered", shapeOf(call.sdp, answer));
  } catch (error) {
    logger.warn("A call of WhatsApp was not answered", { error });
    const language = line?.file.languages[0] ?? "en";
    await channel.endCall(call.callId, "reject").catch(() => undefined);
    // Whoever calls opens the window of 24 hours, so they can be told.
    await channel.send({ tenantId, to: { channelUserId: call.from.slice(1) }, text: CANNOT_CALL[language], language, idempotencyKey: `call:${call.callId}` }).catch(() => undefined);
  }
}

/** The assistant hung up: WhatsApp has to know. When the customer did it first, there is nothing to end. */
export async function endCall(runtime: Runtime, { channel, tenantId }: WhatsAppLine, callId: string): Promise<void> {
  await channel.endCall(callId, "terminate").catch((error: unknown) => runtime.logger.debug("A call of WhatsApp had already ended", { tenantId, error }));
}

/** To find out why there is no sound: how each side connects, without addresses. */
function shapeOf(offer: string, answer: string): Record<string, unknown> {
  const look = (sdp: string) => ({ setup: /a=setup:(\w+)/.exec(sdp)?.[1], isLite: sdp.includes("a=ice-lite"), candidates: sdp.match(/a=candidate/g)?.length ?? 0, codecs: [...sdp.matchAll(/a=rtpmap:\d+ ([\w-]+)/g)].map(([, name]) => name).join(" ") });
  return { offer: look(offer), answer: look(answer) };
}

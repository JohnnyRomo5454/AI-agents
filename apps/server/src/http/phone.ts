/** Where the platforms of voice deliver the calls, and Twilio the answers to the texts. */
import { WhatsAppChannel } from "@ai-agents/channels";
import { AppError, type RawRequest } from "@ai-agents/contracts";
import { RetellVoice } from "@ai-agents/voice";
import type { PhoneLine } from "../phone/line.ts";
import type { Phones } from "../phone/phones.ts";
import { endCall } from "../phone/whatsapp-call.ts";
import { connectionChannel, type Runtime } from "../runtime.ts";
import type { AppContext, Input, Routes } from "./routes.ts";

/** What is written in the platform, and in Twilio. */
export const voicePath = ({ platform, tenantId }: Pick<PhoneLine, "platform" | "tenantId">): string => `/v1/voice/${platform.name}/${tenantId}`;
export const incomingPath = (line: Pick<PhoneLine, "platform" | "tenantId">): string => `${voicePath(line)}/incoming`;
export const textsPath = ({ tenantId }: Pick<PhoneLine, "tenantId">): string => `/v1/texts/${tenantId}`;

const requestOf = (context: AppContext, { raw }: Input<unknown, unknown>): RawRequest => ({ headers: context.req.header(), body: raw, query: context.req.query() });
const XML: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const asXml = (text: string): string => text.replace(/[&<>"']/g, (one) => XML[one] ?? one);

export function phoneRoutes(routes: Routes, runtime: Runtime, phones: Phones): void {
  const { settings } = runtime;
  const hangUp = async ({ tenantId }: PhoneLine, { callId, connectionId }: { callId: string; connectionId: string }): Promise<void> => {
    const connection = await runtime.storage.forServer(tenantId, (_, server) => server.connections.get(connectionId));
    const channel = connection === null ? undefined : connectionChannel(runtime, connection);
    if (channel instanceof WhatsAppChannel) await endCall(runtime, { tenantId, connectionId, channel }, callId);
  };
  // The same answer for a business that is not here and for one with another platform.
  const lineOf = (id: string, platform?: string): PhoneLine => {
    const line = phones.lineOf(id);
    if (line === undefined || (platform !== undefined && line.platform.name !== platform)) throw new AppError("unauthorized", "There is no such phone");
    return line;
  };

  routes.add({ method: "post", path: "/v1/voice/retell/:business/incoming", summary: "Whether a call is answered, before it is", door: "provider" }, async (context, input) => {
    const line = lineOf(input.param("business"), "retell");
    const { platform } = line;
    if (!(platform instanceof RetellVoice)) throw new AppError("unauthorized", "There is no such phone");
    const request = requestOf(context, input);
    await platform.verify(request);
    return platform.formatIncomingReply({ accept: await phones.accepts(line, platform.parseIncoming(request).from) }) as object;
  });

  routes.add({ method: "post", path: "/v1/voice/:platform/:business", summary: "What happens in the calls of a business", door: "provider" }, async (context, input) => {
    const line = lineOf(input.param("business"), input.param("platform"));
    const request = requestOf(context, input);
    const reply = (await line.gateway.receive(line.platform, request)) as object;
    const ended = line.platform instanceof RetellVoice ? line.platform.endedByWhatsApp(request) : undefined;
    if (ended !== undefined) await hangUp(line, ended);
    return reply;
  });

  routes.add({ method: "post", path: "/v1/texts/:business", summary: "What a customer answers to a text, from Twilio", door: "provider" }, async (context, input) => {
    const line = lineOf(input.param("business"));
    if (line.readText === undefined || settings.publicUrl === undefined) throw new AppError("unauthorized", "There is no such phone");
    const answer = await phones.receiveText(line, line.readText(requestOf(context, input), `${settings.publicUrl}${textsPath(line)}`));
    context.header("content-type", "text/xml; charset=utf-8");
    return context.body(`<?xml version="1.0" encoding="UTF-8"?><Response>${answer === undefined ? "" : `<Message>${asXml(answer)}</Message>`}</Response>`);
  });
}

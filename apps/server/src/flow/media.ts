/** Before a turn is taken: voice messages and pictures become words, so that the rest reads only text. */
import type { Conversation, Media, TenantId } from "@ai-agents/contracts";
import type { StoredMessage } from "@ai-agents/storage";
import { MAX_AUDIO_BYTES, MAX_PICTURE_BYTES } from "../readers.ts";
import { channelOf, type Runtime } from "../runtime.ts";
import { pictureNote } from "../texts.ts";
import { noteSpending } from "./budget.ts";

/** What this server can read of what customers send. */
export const canRead = ({ readers }: Runtime, { attachment }: Pick<StoredMessage, "attachment">): boolean =>
  (attachment === "audio" && readers.listen !== undefined) || (attachment === "image" && readers.look !== undefined);

/** One after another, outside of any transaction: a voice message takes seconds. What cannot be read stays as an attachment. */
export async function readMedia(runtime: Runtime, tenantId: TenantId, conversationId: string, signal: AbortSignal): Promise<void> {
  for (;;) {
    const next = await runtime.storage.forServer(tenantId, async (store, server) => {
      const conversation = await store.conversations.get(conversationId);
      if (conversation === null || conversation.status === "closed") return null;
      const message = (await server.inbox.unclaimed(conversationId)).find(({ mediaId }) => mediaId !== undefined);
      return message === undefined ? null : { conversation, message, channel: await channelOf(runtime, server, conversation) };
    });
    if (next === null) return;
    const { conversation, message, channel } = next;
    let reading: string | null = null;
    try {
      const { mediaId = "" } = message;
      const attended = conversation.status !== "ai" && message.attachment !== "audio";
      if (canRead(runtime, message) && !attended && channel?.media !== undefined) {
        const maxBytes = message.attachment === "audio" ? MAX_AUDIO_BYTES : MAX_PICTURE_BYTES;
        const media = await channel.media(mediaId, { maxBytes, signal });
        reading = message.attachment === "audio" ? await runtime.readers.listen?.(media, conversation.language, signal) ?? null : await look(runtime, tenantId, conversation, message, media, signal);
      }
    } catch (error) {
      // The server is stopping: another one reads it.
      if (signal.aborted) throw error;
      runtime.logger.warn("Something that a customer sent could not be read", { tenantId, conversationId, kind: message.attachment, error });
    }
    await runtime.storage.forServer(tenantId, (_, server) => server.inbox.setReading(message.id, reading === "" ? null : reading));
  }
}

async function look(runtime: Runtime, tenantId: TenantId, { language }: Conversation, message: StoredMessage, media: Media, signal: AbortSignal): Promise<string | null> {
  const seen = await runtime.readers.look?.(tenantId, media, language, signal);
  if (seen === undefined || seen === null) return null;
  if (seen.costUsd > 0) {
    await runtime.storage.forTenant(tenantId, (store) =>
      store.costs.add({ runId: `look_${message.id}`, kind: "model", provider: "agent", model: seen.model, costUsd: seen.costUsd, at: runtime.clock.now().toISOString() }),
    );
    await noteSpending(runtime, tenantId);
  }
  return seen.text === "" ? null : [message.text, pictureNote(seen.text)].filter((part) => part !== "").join("\n");
}

import type { Messenger, TextMessage } from "@ai-agents/contracts";
import { TelegramSender, type TelegramSenderOptions } from "../telegram.ts";
import { fit } from "./fit.ts";

const MAX_TEXT = 4096;

/**
 * Notices from a bot. `to` is the id of the chat, which can be a group of the team. A bot cannot write first to a
 * person: somebody has to open it and press Start, or add it to the group.
 */
export class TelegramMessenger implements Messenger {
  readonly name = "telegram";
  readonly #sender: TelegramSender;

  constructor(options: TelegramSenderOptions) {
    this.#sender = new TelegramSender(options);
  }

  send({ to, text }: TextMessage): Promise<{ externalId: string }> {
    return this.#sender.send(to, fit(text, MAX_TEXT));
  }
}

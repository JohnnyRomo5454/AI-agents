/**
 * Reads Server-Sent Events from a `fetch`. `EventSource` cannot send the token in a header, and an address with a
 * token ends in the logs of every proxy. It also hides why it failed.
 */
export interface ServerEvent {
  id: string;
  type: string;
  data: string;
}

export async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: ServerEvent) => void, onBytes: () => void = () => undefined): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let event: ServerEvent = { id: "", type: "message", data: "" };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onBytes();
      rest += decoder.decode(value, { stream: true });
      const lines = rest.split(/\r\n|\n|\r(?!$)/);
      // The last one is not complete yet. An event that is cut never counts.
      rest = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          if (event.data !== "") onEvent({ ...event, data: event.data.slice(0, -1) });
          event = { id: event.id, type: "message", data: "" };
          continue;
        }
        const at = line.indexOf(":");
        // ": ping"
        if (at === 0) continue;
        const field = at === -1 ? line : line.slice(0, at);
        const text = at === -1 ? "" : line.slice(at + 1).replace(/^ /, "");
        if (field === "data") event.data += `${text}\n`;
        if (field === "event") event.type = text;
        if (field === "id") event.id = text;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

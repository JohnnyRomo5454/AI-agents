/** What the widget shows, and how each thing that happens changes it. Without a browser, so every order can be tested. */
import type { ConversationStatus } from "@ai-agents/contracts";
import type { Message } from "./protocol.ts";

/** - `refused`: this site or this key cannot use the widget. Trying again changes nothing. */
export type Connection = "connecting" | "online" | "offline" | "refused";
export type FailReason = "offline" | "too_many" | "rejected";

/** Something that the visitor wrote and that did not come back from the server yet. */
export interface Pending {
  id: string;
  text: string;
  state: "sending" | "sent" | "failed";
  reason?: FailReason;
}

export interface State {
  connection: Connection;
  /** null before the first message. */
  status: ConversationStatus | null;
  greeting: string;
  messages: readonly Message[];
  pending: readonly Pending[];
  /** The answer that is being written. */
  live?: { runId: string; text: string };
}

export type Action =
  | { type: "connection"; connection: Connection }
  | { type: "greeting"; greeting: string }
  | { type: "loaded"; status: ConversationStatus | null; messages: readonly Message[] }
  | { type: "message"; message: Message }
  | { type: "delta"; runId: string; text: string }
  | { type: "restart"; runId: string }
  | { type: "status"; status: ConversationStatus }
  | { type: "sending"; id: string; text: string }
  | { type: "sent"; id: string }
  | { type: "failed"; id: string; text: string; reason: FailReason };

export const initialState: State = { connection: "connecting", status: null, greeting: "", messages: [], pending: [] };

function withoutLive({ live: _, ...rest }: State): State {
  return rest;
}

/** What the visitor wrote comes back with its `clientId`, also by another tab: then it is not pending anymore. */
function arrived(state: State, messages: readonly Message[]): State {
  const ids = new Set(messages.map(({ clientId }) => clientId));
  return { ...state, messages, pending: state.pending.filter(({ id }) => !ids.has(id)) };
}

function setPending(state: State, next: Pending): State {
  // It came back before the answer to sending it.
  if (state.messages.some(({ clientId }) => clientId === next.id)) return state;
  const known = state.pending.some(({ id }) => id === next.id);
  return { ...state, pending: known ? state.pending.map((one) => (one.id === next.id ? next : one)) : [...state.pending, next] };
}

export function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "connection":
      return { ...state, connection: action.connection };
    case "greeting":
      return { ...state, greeting: action.greeting };
    case "loaded": {
      const ids = new Set(action.messages.map(({ id }) => id));
      // The server gives the last ones, and those of a conversation that ended are not in the new one.
      const before = state.messages.filter(({ id }) => !ids.has(id));
      return arrived({ ...withoutLive(state), status: action.status }, [...before, ...action.messages]);
    }
    case "message": {
      const { message } = action;
      const known = state.messages.some(({ id }) => id === message.id);
      const messages = known ? state.messages.map((one) => (one.id === message.id ? message : one)) : [...state.messages, message];
      const isFinal = message.author !== "customer" && (message.runId === undefined || message.runId === state.live?.runId);
      // Something new after the end is another conversation.
      const status = state.status === "closed" && !known ? "ai" : state.status;
      return arrived({ ...(isFinal ? withoutLive(state) : state), status }, messages);
    }
    case "delta": {
      const { runId, text } = action;
      // A piece that arrives after the whole answer.
      if (state.messages.some((message) => message.runId === runId)) return state;
      if (state.status === "human" || state.status === "waiting_human") return state;
      return { ...state, live: { runId, text: state.live?.runId === runId ? state.live.text + text : text } };
    }
    case "restart":
      return state.live?.runId === action.runId ? withoutLive(state) : state;
    case "status":
      return { ...(action.status === "ai" ? state : withoutLive(state)), status: action.status };
    case "sending":
      return setPending(state, { id: action.id, text: action.text, state: "sending" });
    case "sent":
      return { ...state, pending: state.pending.map((one) => (one.id === action.id ? { id: one.id, text: one.text, state: "sent" } : one)) };
    case "failed":
      return setPending(state, { id: action.id, text: action.text, state: "failed", reason: action.reason });
  }
}

const attendedByPerson = ({ status }: State): boolean => status === "human" || status === "waiting_human";

/** The agent has something to answer and has not begun. */
export function isThinking(state: State): boolean {
  if (attendedByPerson(state) || state.live !== undefined || state.connection !== "online") return false;
  if (state.pending.some(({ state: sending }) => sending !== "failed")) return true;
  return state.messages.at(-1)?.author === "customer" && state.pending.length === 0;
}

/** Only the last question can be answered with its buttons, and only once. */
export function currentOptions(state: State): readonly string[] {
  const last = state.messages.at(-1);
  if (last === undefined || last.author === "customer" || state.pending.length > 0 || state.live !== undefined || attendedByPerson(state)) return [];
  return last.options;
}

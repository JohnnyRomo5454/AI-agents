import type { AgentBlueprint, PendingApproval } from "./agent.ts";
import type { Page, PageRequest, TenantId, Timestamp } from "./common.ts";
import type { ChannelName, Conversation, ConversationStatus, Message } from "./conversation.ts";
import type { ProcessedDocument, DocumentStatus } from "./document.ts";
import type { KnowledgeStore } from "./knowledge.ts";
import type { ModelMessage } from "./model.ts";
import type { ActionOutcome, OpenAction } from "./run-memory.ts";

/**
 * All access to data goes through a tenant scope: there is no method that reads "everything".
 * The database enforces it again with row-level security.
 */
export interface Storage {
  /** Runs `work` in one transaction that can only see this tenant. */
  forTenant<T>(tenantId: TenantId, work: (store: TenantStore) => Promise<T>): Promise<T>;
}

export interface TenantStore {
  agents: {
    /** Latest version when `version` is absent. */
    get(id: string, version?: number): Promise<AgentBlueprint | null>;
    /** Always creates a new version. */
    save(blueprint: Omit<AgentBlueprint, "version" | "tenantId">): Promise<AgentBlueprint>;
  };
  conversations: {
    findOpen(channel: ChannelName, channelUserId: string): Promise<Conversation | null>;
    get(id: string): Promise<Conversation | null>;
    /** One open conversation per person and channel. Fails with `conflict` when there is one: `findOpen` returns it. */
    create(input: Omit<Conversation, "id" | "createdAt" | "lastMessageAt">): Promise<Conversation>;
    /** Fails with `conflict` when the status is no longer `from`: two people cannot take the same chat. */
    changeStatus(id: string, from: ConversationStatus, to: ConversationStatus): Promise<Conversation>;
    /** The person of a conversation cannot change: `customer.channelUserId` must be the same. */
    update(id: string, patch: Partial<Pick<Conversation, "language" | "customer" | "handoffReason">>): Promise<Conversation>;
    /** Replaces any previous approval. null cancels it. */
    setApproval(id: string, approval: PendingApproval | null): Promise<void>;
    /** Takes the approval out, once. null when it expired, changed or someone already used it. */
    takeApproval(id: string, approvalId: string): Promise<PendingApproval | null>;
    list(filter: { status?: ConversationStatus }, page: PageRequest): Promise<Page<Conversation>>;
  };
  messages: {
    /** `created: false` when the externalId already exists. */
    add(input: Omit<Message, "id" | "createdAt">): Promise<{ message: Message; created: boolean }>;
    /** The latest ones, oldest first. */
    recent(conversationId: string, limit: number): Promise<Message[]>;
  };
  /**
   * The conversation as the model reads it, with the tool calls and results that `messages` does not show.
   * One entry per run, or per message that the model must know about and no run answered.
   */
  history: {
    /** `key` is the run id, or the id of the message. `created: false` when it was already saved. */
    append(conversationId: string, key: string, messages: readonly ModelMessage[]): Promise<{ created: boolean }>;
    /** null when it was never saved: that run did not finish. */
    get(conversationId: string, key: string): Promise<ModelMessage[] | null>;
    /** The messages of the latest entries, oldest first. */
    recent(conversationId: string, entries: number): Promise<ModelMessage[]>;
  };
  /** Actions that started and nobody knows how they ended. A person checks them and closes them. */
  actions: {
    /** Oldest first. */
    listOpen(page: PageRequest): Promise<Page<OpenAction>>;
    /** Fails with `conflict` when it already has an outcome. */
    close(key: string, outcome: ActionOutcome): Promise<void>;
  };
  documents: {
    get(id: string): Promise<ProcessedDocument | null>;
    save(document: ProcessedDocument): Promise<void>;
    list(filter: { status?: DocumentStatus }, page: PageRequest): Promise<Page<ProcessedDocument>>;
  };
  knowledge: KnowledgeStore;
  /** Jobs are added in the same transaction as the data that causes them. */
  jobs: {
    enqueue(job: NewJob): Promise<{ id: string; created: boolean }>;
    /** Jobs that failed for good, latest first. */
    listDead(page: PageRequest): Promise<Page<DeadJob>>;
    /** Gives a dead job all its attempts again. Fails with `conflict` when it is not dead. */
    retry(id: string): Promise<void>;
  };
  costs: {
    add(entry: CostEntry): Promise<void>;
    totalSince(since: Timestamp): Promise<number>;
  };
  privacy: {
    /** Deletes everything about a person. Returns how many rows of each kind. */
    eraseCustomer(channel: ChannelName, channelUserId: string): Promise<Record<string, number>>;
  };
}

export interface NewJob {
  type: string;
  payload: unknown;
  runAt?: Timestamp;
  /** The person it is about. Deleting their data deletes the job too. */
  conversationId?: string;
  /** Same key, same job, also when it already ended. */
  dedupeKey?: string;
  /** Jobs with the same key run one at a time and in order: one conversation, one answer at a time. */
  concurrencyKey?: string;
  /** Default 5. */
  maxAttempts?: number;
}

export interface Job extends NewJob {
  id: string;
  tenantId: TenantId;
  attempt: number;
}

export interface DeadJob extends Job {
  /** Why the last attempt failed. Never the text of a customer. */
  error: string;
  diedAt: Timestamp;
}

export interface JobWorker {
  on(type: string, handler: (job: Job, signal: AbortSignal) => Promise<void>): void;
  start(): void;
  /** Finishes what is running and takes nothing new. */
  stop(): Promise<void>;
}

export interface CostEntry {
  runId?: string;
  kind: "model" | "embedding" | "voice";
  provider: string;
  model: string;
  costUsd: number;
  at: Timestamp;
}

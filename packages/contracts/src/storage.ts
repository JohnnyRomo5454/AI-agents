import type { AgentBlueprint, PendingApproval } from "./agent.ts";
import type { Page, PageRequest, TenantId, Timestamp } from "./common.ts";
import type { ChannelName, Conversation, ConversationStatus, Message } from "./conversation.ts";
import type { ProcessedDocument, DocumentStatus } from "./document.ts";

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
    create(input: Omit<Conversation, "id" | "createdAt" | "lastMessageAt">): Promise<Conversation>;
    /** Fails with `conflict` when the status is no longer `from`: two people cannot take the same chat. */
    changeStatus(id: string, from: ConversationStatus, to: ConversationStatus): Promise<Conversation>;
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
    recent(conversationId: string, limit: number): Promise<Message[]>;
  };
  documents: {
    get(id: string): Promise<ProcessedDocument | null>;
    save(document: ProcessedDocument): Promise<void>;
    list(filter: { status?: DocumentStatus }, page: PageRequest): Promise<Page<ProcessedDocument>>;
  };
  /** Jobs are added in the same transaction as the data that causes them. */
  jobs: {
    enqueue(job: NewJob): Promise<{ id: string; created: boolean }>;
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
  /** Same key, same job. */
  dedupeKey?: string;
  /** Jobs with the same key never run at the same time: one conversation, one answer at a time. */
  concurrencyKey?: string;
  maxAttempts?: number;
}

export interface Job extends NewJob {
  id: string;
  tenantId: TenantId;
  attempt: number;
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

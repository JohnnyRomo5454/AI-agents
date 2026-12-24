/* What the bridge uses of the copied code. */
export interface BridgeLead {
  id: string;
  contactId: string;
  ownerId?: string;
  score?: string;
  customFields: Record<string, unknown>;
}
export interface BridgeContact {
  id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
}
export interface BridgeCrm {
  listLeads(filter?: { contactId?: string }): Promise<BridgeLead[]>;
  listContacts(filter?: Record<string, unknown>): Promise<BridgeContact[]>;
  listNotes(target: { type: string; id: string }): Promise<{ body: string }[]>;
  createNote(input: { target: { type: string; id: string }; body: string }): Promise<{ id: string }>;
}
export interface Captured {
  status: "created" | "updated" | "repeated" | "rejected";
  contactId?: string;
  leadId?: string;
  ownerId?: string;
  score?: { label: string; confidence: number; reason: string };
  reason?: string;
}
export declare class LeadCapture {
  constructor(options: { crm: BridgeCrm; ai: MockAi; now: () => Date; logger: Logger });
  captureWebForm(payload: unknown): Promise<Captured>;
}
export declare class MockAi {
  readonly provider: string;
}
export interface MockCrm extends BridgeCrm {}
export declare class MockCrm {
  constructor(options: { now: () => Date });
}
export interface Logger {
  error(message: string): void;
}
export declare function createLogger(options: { level: "error" }): Logger;

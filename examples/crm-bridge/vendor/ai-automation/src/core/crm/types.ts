/** Common CRM model. Every adapter maps its own objects to these types. All dates are ISO 8601 strings in UTC. */

export type CustomFieldValue = string | number | boolean | null;

interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface Contact extends BaseRecord {
  firstName: string;
  lastName?: string;
  /** Lowercase. */
  email?: string;
  /** E.164 when it could be parsed (+15125550101), otherwise as received. */
  phone?: string;
  company?: string;
  /** ISO 639-1 code: "en", "es"... */
  language?: string;
  source?: string;
  ownerId?: string;
  /** The person asked not to be contacted. Modules must respect it before sending anything. */
  doNotContact: boolean;
  tags: string[];
  customFields: Record<string, CustomFieldValue>;
  /**
   * Set by real adapters when the CRM holds the email or phone written another way than above, for
   * example "(512) 555-0101". Cleanup reads it; writing the field replaces what is stored.
   */
  asStored?: { email?: string; phone?: string };
}

export type LeadStatus = "new" | "contacted" | "qualified" | "unqualified" | "converted";
export type LeadScore = "hot" | "warm" | "cold";

export interface Lead extends BaseRecord {
  contactId: string;
  status: LeadStatus;
  score?: LeadScore;
  /** What the person asked for, in their own words. */
  message?: string;
  /** Service or product they are interested in. */
  service?: string;
  source?: string;
  ownerId?: string;
  customFields: Record<string, CustomFieldValue>;
}

export interface Stage {
  id: string;
  name: string;
  order: number;
  outcome: "open" | "won" | "lost";
}

export interface Deal extends BaseRecord {
  title: string;
  contactId: string;
  leadId?: string;
  stageId: string;
  amount: number;
  /** ISO 4217: "USD", "MXN"... */
  currency: string;
  ownerId?: string;
  /** Set when the deal enters a won or lost stage, cleared if it is reopened. */
  closedAt?: string;
  customFields: Record<string, CustomFieldValue>;
}

/** The record a note or task hangs from. */
export interface RecordRef {
  type: "contact" | "lead" | "deal";
  id: string;
}

export interface Note extends BaseRecord {
  target: RecordRef;
  body: string;
  /** User id. Missing means the automation wrote it. */
  authorId?: string;
}

export type TaskPriority = "low" | "normal" | "high" | "urgent";

export interface Task extends BaseRecord {
  title: string;
  description?: string;
  target?: RecordRef;
  assigneeId?: string;
  priority: TaskPriority;
  status: "open" | "done";
  dueAt?: string;
  completedAt?: string;
}

export type AppointmentStatus = "scheduled" | "confirmed" | "completed" | "no_show" | "cancelled";

export interface Appointment extends BaseRecord {
  contactId: string;
  ownerId?: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  /** Address or meeting link. */
  location?: string;
  customFields: Record<string, CustomFieldValue>;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: "rep" | "manager" | "admin";
  /** Inactive users never receive new records. */
  active: boolean;
}

/** Fields the CRM sets by itself. */
type Generated = keyof BaseRecord;

/** Input for a create call: `Defaults` are optional because the adapter fills them in. */
type Create<T, Defaults extends keyof T = never> = Omit<T, Generated | Defaults> & Partial<Pick<T, Defaults>>;

type OptionalKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];

/**
 * Input for an update call. Missing or undefined fields stay as they are; null clears an optional field.
 * `customFields` is merged key by key; `tags` replaces the whole list.
 */
type Update<T, Fixed extends keyof T = never> = {
  [K in Exclude<keyof T, Generated | Fixed>]?: T[K] | (K extends OptionalKeys<T> ? null : never);
};

export type CreateContact = Omit<Create<Contact, "doNotContact" | "tags" | "customFields">, "asStored">;
export type UpdateContact = Update<Contact, "asStored">;
export type CreateLead = Create<Lead, "status" | "customFields">;
export type UpdateLead = Update<Lead, "contactId">;
/** Without `stageId` the deal starts in the first open stage. */
export type CreateDeal = Omit<Create<Deal, "stageId" | "customFields">, "closedAt">;
export type UpdateDeal = Update<Deal, "contactId" | "closedAt">;
export type CreateNote = Create<Note>;
export type CreateTask = Omit<Create<Task, "priority">, "status" | "completedAt">;
export type UpdateTask = Update<Task, "target" | "completedAt">;
export type CreateAppointment = Create<Appointment, "status" | "customFields">;
export type UpdateAppointment = Update<Appointment, "contactId">;

export interface ContactFilter {
  /** Compared after normalizing both sides. */
  email?: string;
  /** Compared after normalizing both sides. */
  phone?: string;
  ownerId?: string;
}

export interface LeadFilter {
  contactId?: string;
  status?: LeadStatus;
  score?: LeadScore;
  ownerId?: string;
}

export interface DealFilter {
  contactId?: string;
  stageId?: string;
  ownerId?: string;
}

export interface TaskFilter {
  target?: RecordRef;
  assigneeId?: string;
  status?: Task["status"];
}

export interface AppointmentFilter {
  contactId?: string;
  ownerId?: string;
  status?: AppointmentStatus;
  /** Inclusive, compared with `startsAt`. */
  from?: string;
  /** Exclusive, compared with `startsAt`. */
  to?: string;
}

interface CreatedEvent<T> {
  record: T;
}

interface UpdatedEvent<T> {
  record: T;
  previous: T;
}

export interface CrmEventMap {
  "contact.created": CreatedEvent<Contact>;
  "contact.updated": UpdatedEvent<Contact>;
  "lead.created": CreatedEvent<Lead>;
  "lead.updated": UpdatedEvent<Lead>;
  "deal.created": CreatedEvent<Deal>;
  "deal.updated": UpdatedEvent<Deal>;
  /** Sent after `deal.updated` when the stage is different. */
  "deal.stage_changed": UpdatedEvent<Deal> & { from: Stage; to: Stage };
  "note.created": CreatedEvent<Note>;
  "task.created": CreatedEvent<Task>;
  "task.updated": UpdatedEvent<Task>;
  "appointment.created": CreatedEvent<Appointment>;
  "appointment.updated": UpdatedEvent<Appointment>;
}

export type CrmEventType = keyof CrmEventMap;

/** `CrmEvent` is a union you can narrow by `type`; `CrmEvent<"lead.created">` is a single member. */
export type CrmEvent<T extends CrmEventType = CrmEventType> = {
  [K in T]: { id: string; type: K; occurredAt: string } & CrmEventMap[K];
}[T];

export type CrmEventHandler<T extends CrmEventType = CrmEventType> = (event: CrmEvent<T>) => void | Promise<void>;

/**
 * The only door between modules and a CRM.
 * - `get*` and `update*` throw `CrmNotFoundError` when the id does not exist.
 * - `list*` return every match, oldest first; the adapter handles paging.
 */
export interface CrmAdapter {
  /** "mock", "hubspot"... */
  readonly provider: string;

  createContact(input: CreateContact): Promise<Contact>;
  getContact(id: string): Promise<Contact>;
  updateContact(id: string, changes: UpdateContact): Promise<Contact>;
  listContacts(filter?: ContactFilter): Promise<Contact[]>;

  createLead(input: CreateLead): Promise<Lead>;
  getLead(id: string): Promise<Lead>;
  updateLead(id: string, changes: UpdateLead): Promise<Lead>;
  listLeads(filter?: LeadFilter): Promise<Lead[]>;

  /** Pipeline stages in order. */
  listStages(): Promise<Stage[]>;

  createDeal(input: CreateDeal): Promise<Deal>;
  getDeal(id: string): Promise<Deal>;
  updateDeal(id: string, changes: UpdateDeal): Promise<Deal>;
  listDeals(filter?: DealFilter): Promise<Deal[]>;

  createNote(input: CreateNote): Promise<Note>;
  listNotes(target: RecordRef): Promise<Note[]>;

  createTask(input: CreateTask): Promise<Task>;
  getTask(id: string): Promise<Task>;
  updateTask(id: string, changes: UpdateTask): Promise<Task>;
  listTasks(filter?: TaskFilter): Promise<Task[]>;

  createAppointment(input: CreateAppointment): Promise<Appointment>;
  getAppointment(id: string): Promise<Appointment>;
  updateAppointment(id: string, changes: UpdateAppointment): Promise<Appointment>;
  listAppointments(filter?: AppointmentFilter): Promise<Appointment[]>;

  getUser(id: string): Promise<User>;
  listUsers(filter?: { active?: boolean }): Promise<User[]>;

  /** Subscribes to one event type, or to all with "*". Returns the function that unsubscribes. */
  on<T extends CrmEventType>(type: T, handler: CrmEventHandler<T>): () => void;
  on(type: "*", handler: CrmEventHandler): () => void;
}

export type CrmEntity = "contact" | "lead" | "stage" | "deal" | "task" | "appointment" | "user";

export class CrmNotFoundError extends Error {
  readonly entity: CrmEntity;
  readonly id: string;

  constructor(entity: CrmEntity, id: string) {
    super(`CRM ${entity} not found: ${id}`);
    this.name = "CrmNotFoundError";
    this.entity = entity;
    this.id = id;
  }
}

/** The CRM refused the data: missing name, invalid date, negative amount... */
export class CrmValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrmValidationError";
  }
}

/** The CRM, or this adapter, has no way to do it. The message says what to do instead. */
export class NotSupportedError extends Error {
  readonly provider: string;

  constructor(provider: string, message: string) {
    super(`${provider}: ${message}`);
    this.name = "NotSupportedError";
    this.provider = provider;
  }
}

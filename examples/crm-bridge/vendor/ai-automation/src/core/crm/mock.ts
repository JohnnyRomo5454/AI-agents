import { isDeepStrictEqual } from "node:util";
import { createLogger, type Logger } from "../utils/logger.ts";
import { CrmEvents } from "./events.ts";
import { DEMO_STAGES, DEMO_USERS } from "./mock-data.ts";
import { normalizeEmail, normalizePhone, type PhoneOptions } from "./normalize.ts";
import { appointmentTimes, compact, mergeRecord, oldestFirst, requireAmount, requireText, toIso } from "./rules.ts";
import {
  CrmNotFoundError,
  CrmValidationError,
  type Appointment,
  type AppointmentFilter,
  type Contact,
  type ContactFilter,
  type CreateAppointment,
  type CreateContact,
  type CreateDeal,
  type CreateLead,
  type CreateNote,
  type CreateTask,
  type CrmAdapter,
  type CrmEventHandler,
  type CrmEventMap,
  type CrmEventType,
  type Deal,
  type DealFilter,
  type Lead,
  type LeadFilter,
  type Note,
  type RecordRef,
  type Stage,
  type Task,
  type TaskFilter,
  type UpdateAppointment,
  type UpdateContact,
  type UpdateDeal,
  type UpdateLead,
  type UpdateTask,
  type User,
} from "./types.ts";

export interface CrmSnapshot {
  contacts: Contact[];
  leads: Lead[];
  stages: Stage[];
  deals: Deal[];
  notes: Note[];
  tasks: Task[];
  appointments: Appointment[];
  users: User[];
}

export interface MockCrmOptions {
  /** Injectable clock. */
  now?: () => Date;
  /** Starting data, loaded exactly as given. Users and stages default to the demo ones. */
  seed?: Partial<CrmSnapshot>;
  phone?: PhoneOptions;
  /** Receives the errors thrown by event handlers. */
  logger?: Logger;
}

interface Stored {
  id: string;
  createdAt: string;
  updatedAt: string;
}

const byId = <T extends { id: string }>(items: readonly T[]): Map<string, T> =>
  new Map(structuredClone(items as T[]).map((item) => [item.id, item]));

function matches<T extends object>(record: T, filter: Partial<T>): boolean {
  return Object.entries(filter).every(
    ([key, value]) => value === undefined || isDeepStrictEqual(record[key as keyof T], value),
  );
}

/**
 * In-memory CRM for tests and demos. Behaves like a real one from the outside:
 * it checks references, normalizes emails and phones, returns copies and emits events.
 */
export class MockCrm implements CrmAdapter {
  readonly provider = "mock";

  readonly #now: () => Date;
  readonly #phone: PhoneOptions;
  readonly #events: CrmEvents;
  readonly #contacts: Map<string, Contact>;
  readonly #leads: Map<string, Lead>;
  readonly #stages: Map<string, Stage>;
  readonly #deals: Map<string, Deal>;
  readonly #notes: Map<string, Note>;
  readonly #tasks: Map<string, Task>;
  readonly #appointments: Map<string, Appointment>;
  readonly #users: Map<string, User>;
  readonly #counters = new Map<string, number>();

  constructor(options: MockCrmOptions = {}) {
    const { now = () => new Date(), seed = {}, phone = {}, logger = createLogger({ scope: "crm:mock" }) } = options;
    this.#now = now;
    this.#phone = phone;
    this.#events = new CrmEvents(logger);
    this.#contacts = byId(seed.contacts ?? []);
    this.#leads = byId(seed.leads ?? []);
    this.#stages = byId(seed.stages ?? DEMO_STAGES);
    this.#deals = byId(seed.deals ?? []);
    this.#notes = byId(seed.notes ?? []);
    this.#tasks = byId(seed.tasks ?? []);
    this.#appointments = byId(seed.appointments ?? []);
    this.#users = byId(seed.users ?? DEMO_USERS);
  }

  // --- Contacts

  async createContact(input: CreateContact): Promise<Contact> {
    const contact = this.#cleanContact({
      doNotContact: false,
      tags: [],
      customFields: {},
      ...compact(input),
      ...this.#stamp("contact", this.#contacts),
    });
    return this.#create(this.#contacts, contact, "contact.created");
  }

  async getContact(id: string): Promise<Contact> {
    return this.#get(this.#contacts, "contact", id);
  }

  async updateContact(id: string, changes: UpdateContact): Promise<Contact> {
    const previous = this.#get(this.#contacts, "contact", id);
    return this.#update(
      this.#contacts,
      previous,
      this.#cleanContact(mergeRecord(previous, changes)),
      "contact.updated",
    );
  }

  async listContacts(filter: ContactFilter = {}): Promise<Contact[]> {
    const { email, phone, ...rest } = filter;
    return this.#list(
      this.#contacts,
      (contact) =>
        matches(contact, rest) &&
        (email === undefined ||
          (contact.email !== undefined && this.#emailKey(contact.email) === this.#emailKey(email))) &&
        (phone === undefined ||
          (contact.phone !== undefined && this.#phoneKey(contact.phone) === this.#phoneKey(phone))),
    );
  }

  // --- Leads

  async createLead(input: CreateLead): Promise<Lead> {
    this.#get(this.#contacts, "contact", input.contactId);
    this.#checkUser(input.ownerId);
    const lead: Lead = {
      status: "new",
      customFields: {},
      ...compact(input),
      ...this.#stamp("lead", this.#leads),
    };
    return this.#create(this.#leads, lead, "lead.created");
  }

  async getLead(id: string): Promise<Lead> {
    return this.#get(this.#leads, "lead", id);
  }

  async updateLead(id: string, changes: UpdateLead): Promise<Lead> {
    const previous = this.#get(this.#leads, "lead", id);
    this.#checkUser(changes.ownerId);
    return this.#update(this.#leads, previous, mergeRecord(previous, changes), "lead.updated");
  }

  async listLeads(filter: LeadFilter = {}): Promise<Lead[]> {
    return this.#list(this.#leads, (lead) => matches(lead, filter));
  }

  // --- Stages and deals

  async listStages(): Promise<Stage[]> {
    return structuredClone([...this.#stages.values()]).sort((a, b) => a.order - b.order);
  }

  async createDeal(input: CreateDeal): Promise<Deal> {
    this.#get(this.#contacts, "contact", input.contactId);
    if (input.leadId !== undefined) this.#get(this.#leads, "lead", input.leadId);
    const stageId = input.stageId ?? (await this.listStages()).find((stage) => stage.outcome === "open")?.id;
    if (stageId === undefined) throw new CrmValidationError("The pipeline has no open stage");
    const stamp = this.#stamp("deal", this.#deals);
    const deal = this.#cleanDeal({ customFields: {}, ...compact(input), stageId, ...stamp });
    if (this.#get(this.#stages, "stage", stageId).outcome !== "open") deal.closedAt = stamp.createdAt;
    return this.#create(this.#deals, deal, "deal.created");
  }

  async getDeal(id: string): Promise<Deal> {
    return this.#get(this.#deals, "deal", id);
  }

  async updateDeal(id: string, changes: UpdateDeal): Promise<Deal> {
    const previous = this.#get(this.#deals, "deal", id);
    const next = this.#cleanDeal(mergeRecord(previous, changes));
    if (next.leadId !== undefined) this.#get(this.#leads, "lead", next.leadId);

    const from = this.#get(this.#stages, "stage", previous.stageId);
    const to = this.#get(this.#stages, "stage", next.stageId);
    if (from.id !== to.id) {
      if (to.outcome === "open") delete next.closedAt;
      else next.closedAt = this.#now().toISOString();
    }

    const record = await this.#update(this.#deals, previous, next, "deal.updated");
    if (from.id !== to.id) await this.#emit("deal.stage_changed", { record, previous, from, to });
    return record;
  }

  async listDeals(filter: DealFilter = {}): Promise<Deal[]> {
    return this.#list(this.#deals, (deal) => matches(deal, filter));
  }

  // --- Notes

  async createNote(input: CreateNote): Promise<Note> {
    requireText(input.body, "Note body");
    this.#checkTarget(input.target);
    this.#checkUser(input.authorId);
    return this.#create(this.#notes, { ...compact(input), ...this.#stamp("note", this.#notes) }, "note.created");
  }

  async listNotes(target: RecordRef): Promise<Note[]> {
    this.#checkTarget(target);
    return this.#list(this.#notes, (note) => note.target.type === target.type && note.target.id === target.id);
  }

  // --- Tasks

  async createTask(input: CreateTask): Promise<Task> {
    if (input.target) this.#checkTarget(input.target);
    const task = this.#cleanTask({
      priority: "normal",
      ...compact(input),
      status: "open",
      ...this.#stamp("task", this.#tasks),
    });
    return this.#create(this.#tasks, task, "task.created");
  }

  async getTask(id: string): Promise<Task> {
    return this.#get(this.#tasks, "task", id);
  }

  async updateTask(id: string, changes: UpdateTask): Promise<Task> {
    const previous = this.#get(this.#tasks, "task", id);
    const next = this.#cleanTask(mergeRecord(previous, changes));
    if (next.status === "open") delete next.completedAt;
    else next.completedAt ??= this.#now().toISOString();
    return this.#update(this.#tasks, previous, next, "task.updated");
  }

  async listTasks(filter: TaskFilter = {}): Promise<Task[]> {
    return this.#list(this.#tasks, (task) => matches(task, filter));
  }

  // --- Appointments

  async createAppointment(input: CreateAppointment): Promise<Appointment> {
    this.#get(this.#contacts, "contact", input.contactId);
    const appointment = this.#cleanAppointment({
      status: "scheduled",
      customFields: {},
      ...compact(input),
      ...this.#stamp("appointment", this.#appointments),
    });
    return this.#create(this.#appointments, appointment, "appointment.created");
  }

  async getAppointment(id: string): Promise<Appointment> {
    return this.#get(this.#appointments, "appointment", id);
  }

  async updateAppointment(id: string, changes: UpdateAppointment): Promise<Appointment> {
    const previous = this.#get(this.#appointments, "appointment", id);
    const next = this.#cleanAppointment(mergeRecord(previous, changes));
    return this.#update(this.#appointments, previous, next, "appointment.updated");
  }

  async listAppointments(filter: AppointmentFilter = {}): Promise<Appointment[]> {
    const { from, to, ...rest } = filter;
    const fromIso = from === undefined ? undefined : toIso(from, "from");
    const toIsoLimit = to === undefined ? undefined : toIso(to, "to");
    return this.#list(
      this.#appointments,
      (item) =>
        matches(item, rest) &&
        (fromIso === undefined || item.startsAt >= fromIso) &&
        (toIsoLimit === undefined || item.startsAt < toIsoLimit),
    );
  }

  // --- Users

  async getUser(id: string): Promise<User> {
    return this.#get(this.#users, "user", id);
  }

  async listUsers(filter: { active?: boolean } = {}): Promise<User[]> {
    return structuredClone([...this.#users.values()].filter((user) => matches(user, filter)));
  }

  // --- Events

  on<T extends CrmEventType>(type: T, handler: CrmEventHandler<T>): () => void;
  on(type: "*", handler: CrmEventHandler): () => void;
  on(type: CrmEventType | "*", handler: CrmEventHandler<never>): () => void {
    return this.#events.on(type, handler);
  }

  /** Copy of everything stored. Can be passed back as `seed`. */
  snapshot(): CrmSnapshot {
    return structuredClone({
      contacts: [...this.#contacts.values()],
      leads: [...this.#leads.values()],
      stages: [...this.#stages.values()],
      deals: [...this.#deals.values()],
      notes: [...this.#notes.values()],
      tasks: [...this.#tasks.values()],
      appointments: [...this.#appointments.values()],
      users: [...this.#users.values()],
    });
  }

  // --- Internals

  #emailKey(email: string): string {
    return normalizeEmail(email) ?? email.trim().toLowerCase();
  }

  #phoneKey(phone: string): string {
    return normalizePhone(phone, this.#phone) ?? phone.trim();
  }

  #cleanContact(contact: Contact): Contact {
    requireText(contact.firstName, "Contact firstName");
    this.#checkUser(contact.ownerId);
    // Values that cannot be normalized are kept: losing a lead's only phone is worse than storing it untidy.
    const email = contact.email === undefined ? "" : this.#emailKey(contact.email);
    const phone = contact.phone === undefined ? "" : this.#phoneKey(contact.phone);
    return compact({ ...contact, email: email || undefined, phone: phone || undefined });
  }

  #cleanDeal(deal: Deal): Deal {
    requireText(deal.title, "Deal title");
    this.#checkUser(deal.ownerId);
    requireAmount(deal.amount);
    return deal;
  }

  #cleanTask(task: Task): Task {
    requireText(task.title, "Task title");
    this.#checkUser(task.assigneeId);
    return task.dueAt === undefined ? task : { ...task, dueAt: toIso(task.dueAt, "Task dueAt") };
  }

  #cleanAppointment(appointment: Appointment): Appointment {
    this.#checkUser(appointment.ownerId);
    return { ...appointment, ...appointmentTimes(appointment) };
  }

  #checkUser(id: string | null | undefined): void {
    if (id !== undefined && id !== null) this.#get(this.#users, "user", id);
  }

  #checkTarget(target: RecordRef): void {
    const store = { contact: this.#contacts, lead: this.#leads, deal: this.#deals }[target.type];
    if (!store.has(target.id)) throw new CrmNotFoundError(target.type, target.id);
  }

  #stamp(prefix: string, store: ReadonlyMap<string, unknown>): Stored {
    let count = this.#counters.get(prefix) ?? 0;
    let id: string;
    do id = `${prefix}_${++count}`;
    while (store.has(id)); // Seeded data may already use this id.
    this.#counters.set(prefix, count);
    const at = this.#now().toISOString();
    return { id, createdAt: at, updatedAt: at };
  }

  #get<T>(store: ReadonlyMap<string, T>, entity: CrmNotFoundError["entity"], id: string): T {
    const record = store.get(id);
    if (record === undefined) throw new CrmNotFoundError(entity, id);
    return structuredClone(record);
  }

  #list<T extends Stored>(store: ReadonlyMap<string, T>, keep: (record: T) => boolean): T[] {
    return oldestFirst(structuredClone([...store.values()].filter(keep)));
  }

  async #create<T extends Stored, E extends CrmEventType>(store: Map<string, T>, record: T, type: E): Promise<T> {
    store.set(record.id, structuredClone(record));
    await this.#emit(type, { record } as unknown as CrmEventMap[E]);
    return structuredClone(record);
  }

  /** Writes and emits only when something changed, so handlers that update records cannot loop forever. */
  async #update<T extends Stored, E extends CrmEventType>(
    store: Map<string, T>,
    previous: T,
    next: T,
    type: E,
  ): Promise<T> {
    if (isDeepStrictEqual(previous, next)) return previous;
    const record = { ...structuredClone(next), updatedAt: this.#now().toISOString() };
    store.set(record.id, structuredClone(record));
    await this.#emit(type, { record, previous } as unknown as CrmEventMap[E]);
    return record;
  }

  #emit<E extends CrmEventType>(type: E, payload: CrmEventMap[E]): Promise<void> {
    return this.#events.emit(type, payload, this.#now());
  }
}

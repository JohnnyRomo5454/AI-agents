/** How the server behaves. Every number can be changed, and the tests change several. */
export interface Settings {
  /** Messages closer than this are answered together. */
  debounceMs: number;
  /** A person who keeps writing is answered anyway after this long. */
  maxWaitMs: number;
  /** Waiting for a person longer than this, the team is told again and the customer is told the truth. */
  handoffReminderMs: number;
  sessionMs: number;
  visitorTokenMs: number;
  limits: {
    /** Requests of one address to the public doors. */
    ipPerMinute: number;
    /** Messages of one visitor, phone number or Telegram user. */
    visitorPerMinute: number;
    /** Messages of all the customers of one business. */
    tenantPerMinute: number;
    loginsPerMinute: number;
  };
  /** Live connections open at the same time in one server. Each one asks the database again and again. */
  streams: { perVisitor: number; perAddress: number };
  /** The server is behind a proxy that writes `x-forwarded-for`. Without one, that header can be invented. */
  trustProxy: boolean;
  /** The address of this server from outside, without its path. What Twilio signs starts with it. */
  publicUrl?: string;
  /** Cookies only over HTTPS. Off for a demo on localhost. */
  secureCookies: boolean;
  /** How often an open stream looks for new events. */
  streamPollMs: number;
  /** The most of the daily budget that reading documents can use. The rest is for answering people. */
  documentsBudgetShare: number;
}

export const DEFAULT_SETTINGS: Settings = {
  debounceMs: 1500,
  maxWaitMs: 15_000,
  handoffReminderMs: 10 * 60_000,
  sessionMs: 8 * 60 * 60_000,
  visitorTokenMs: 7 * 24 * 60 * 60_000,
  limits: { ipPerMinute: 120, visitorPerMinute: 20, tenantPerMinute: 600, loginsPerMinute: 10 },
  streams: { perVisitor: 10, perAddress: 100 },
  trustProxy: false,
  secureCookies: true,
  streamPollMs: 300,
  documentsBudgetShare: 0.7,
};

import type { Stage, User } from "./types.ts";

/** Invented team. One user is inactive on purpose, to prove that assignment skips them. */
export const DEMO_USERS: readonly User[] = [
  { id: "user_ana", name: "Ana Torres", email: "ana@acme-demo.test", role: "rep", active: true },
  { id: "user_ben", name: "Ben Carter", email: "ben@acme-demo.test", role: "rep", active: true },
  { id: "user_carla", name: "Carla Ruiz", email: "carla@acme-demo.test", role: "rep", active: true },
  { id: "user_dan", name: "Dan Lee", email: "dan@acme-demo.test", role: "rep", active: false },
  { id: "user_maria", name: "Maria Gomez", email: "maria@acme-demo.test", role: "manager", active: true },
];

export const DEMO_STAGES: readonly Stage[] = [
  { id: "stage_new", name: "New", order: 1, outcome: "open" },
  { id: "stage_contacted", name: "Contacted", order: 2, outcome: "open" },
  { id: "stage_proposal", name: "Proposal", order: 3, outcome: "open" },
  { id: "stage_won", name: "Won", order: 4, outcome: "won" },
  { id: "stage_lost", name: "Lost", order: 5, outcome: "lost" },
];

/** Somebody in danger is not asked for their name and their phone. Found by code, in what the caller says, whatever the model wants. */
import { fold } from "@ai-agents/core";

const DANGER = [
  "gas leak|leaking gas|leak of gas|smell(?:s|ed)? (?:like |of |a lot of )?gas|smelling gas|gas smell|carbon monoxide",
  "fuga de gas|escape de gas|huele a gas|olor a gas|oliendo a gas|sale gas|monoxido de carbono",
  "(?:there is|there's|is) a fire|on fire|caught fire|(?:house|kitchen|room|place) is burning|full of smoke",
  "(?:hay|es) un incendio|hay fuego|se (?:esta )?(?:quema|incendia|quemando|incendiando)|lleno de humo|mucho humo",
  "(?:can't|cannot|can not|isn't|is not|not) breath(?:e|ing)|unconscious|passed out|heart attack|electrocuted|bleeding|(?:badly|seriously) (?:hurt|injured)|(?:is|am|are|got|someone|somebody|he's|she's|i'm) (?:hurt|injured)|broke (?:his|her|my) (?:leg|arm|head|back)",
  "no (?:puede |puedo )?respir(?:a|ar)|inconsciente|se desmayo|infarto|se electrocuto|electrocutad[oa]|sangrando|sangra|(?:hay|esta|estoy) (?:un |una |mal )?(?:herid|lesionad)[oa]s?|se (?:rompio|quebro) (?:la|el) (?:pierna|brazo|cabeza|espalda)",
  "(?<!not |n't )chok(?:ing(?! hazard)|ed on)|(?<!not |n't )(?:suffocating|drowning)|having (?:a|an) (?:seizure|stroke|(?:bad |severe |serious )?allergic reaction)|overdosed?|collapsed on the floor",
  "(?:(?:se|me|te) )?(?:(?:esta|estoy|estan) )?(?:atragant|asfixi|convulsion)(?:a|o|ado|ada|ando|andose|andome|aron)|(?:se|me) (?:esta |estoy |estan )?ahog(?:a|o|ando)|ahogandose|convulsiones|sobredosis|(?:teniendo|dando|sufriendo) (?:un|una) (?:derrame|ataque|reaccion alergica)",
  "call (?:an )?ambulance|need an ambulance|una ambulancia",
].map((source) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, "gu"));

/*
 * What makes a mention of danger not a danger now. It has to be about those very words: a "can you" or a "sin"
 * anywhere in the sentence used to silence "can you help me, there is a gas leak".
 */
const RIGHT_BEFORE = new RegExp(
  `(?<!\\p{L})(?:${[
    // A question about what the business does, about no leak in particular: "the gas leak" is one that exists.
    "(?:do you|can you|do they) (?:also )?(?:repair|fix|handle|check|deal with|work on|service|help with|take care of) (?:a |an |any )?",
    "(?:reparan|arreglan|hacen|atienden|revisan) (?:un |una )?",
    // Something that could happen.
    "(?:if|in case(?: of)?|si|en caso de) (?:[\\p{L}']+ ){0,2}?(?:a |an |un |una )?",
    // Something that is not happening.
    "(?:no|not an?|isn't an?|there (?:is|was) no|there's no|no hay|without|sin) (?:a |any |un |una )?",
  ].join("|")})$`,
  "u",
);
const PAST = /(?<!\p{L})(?:last (?:week|month|year)|yesterday|(?:days?|weeks?|months?|years?) ago|ayer|la semana pasada|el (?:mes|ano) pasado|hace (?:\p{L}+|\d+) (?:dias?|semanas?|mes|meses|anos?))(?!\p{L})/u;

/** "She got hurt last week" is over. "It smelled yesterday and there is gas again" is two statements. */
export function isEmergency(said: string): boolean {
  return fold(said)
    .split(/[.!?;,]+| (?:and|but|y|pero) /)
    .filter((clause) => !PAST.test(clause))
    .some((clause) => DANGER.some((pattern) => Array.from(clause.matchAll(pattern)).some(({ index }) => !RIGHT_BEFORE.test(clause.slice(0, index)))));
}

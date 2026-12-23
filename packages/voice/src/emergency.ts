/** Somebody in danger is not asked for their name and their phone. Found by code, in what the caller says, whatever the model wants. */
import { fold } from "@ai-agents/core";

const DANGER = [
  "gas leak|leaking gas|leak of gas|smells? (?:like |of |a lot of )?gas|smelling gas|gas smell|carbon monoxide",
  "fuga de gas|escape de gas|huele a gas|olor a gas|oliendo a gas|sale gas|monoxido de carbono",
  "(?:there is|there's|is) a fire|on fire|caught fire|(?:house|kitchen|room|place) is burning|full of smoke",
  "(?:hay|es) un incendio|hay fuego|se (?:esta )?(?:quema|incendia|quemando|incendiando)|lleno de humo|mucho humo",
  "(?:can't|cannot|can not|isn't|is not|not) breath(?:e|ing)|unconscious|passed out|heart attack|electrocuted|bleeding|(?:badly|seriously) (?:hurt|injured)|(?:is|am|are|got|someone|somebody|he's|she's|i'm) (?:hurt|injured)|broke (?:his|her|my) (?:leg|arm|head|back)",
  "no (?:puede |puedo )?respir(?:a|ar)|inconsciente|se desmayo|infarto|se electrocuto|electrocutad[oa]|sangrando|sangra|(?:hay|esta|estoy) (?:un |una |mal )?(?:herid|lesionad)[oa]s?|se (?:rompio|quebro) (?:la|el) (?:pierna|brazo|cabeza|espalda)",
  "call (?:an )?ambulance|need an ambulance|una ambulancia",
].map((source) => new RegExp(`(?<!\\p{L})(?:${source})(?!\\p{L})`, "u"));

/** "Do you repair gas leaks?" and "she got hurt last month" are not happening now. */
const NOT_NOW = /(?<!\p{L})(?:do you|can you|if|in case|last (?:week|month|year|night)|yesterday|ago|there (?:is|was) no|no hay|is not an?|isn't an?|without|reparan|arreglan|hacen|atienden|si (?:hay|hubiera)|en caso de|ayer|anoche|hace (?:un|una|unos|unas|dos|tres|\d+)|la semana pasada|el mes pasado|sin)(?!\p{L})/u;

export function isEmergency(said: string): boolean {
  return fold(said)
    .split(/[.!?;]+/)
    .some((sentence) => DANGER.some((pattern) => pattern.test(sentence)) && !NOT_NOW.test(sentence));
}

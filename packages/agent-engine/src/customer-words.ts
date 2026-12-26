import { cleanText, fold, phrasePattern } from "@ai-agents/core";

/** What the engine understands by itself, without asking the model: a yes, a no, a call for a person, a delicate subject. */

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));

/** Phrases that mean yes or no as a whole, and would mean something else word by word. */
const PHRASES: readonly (readonly [RegExp, string])[] = [
  // How it sounds on the phone: "mm-hmm", "uh-huh", and "uh-uh", which is a no.
  [/\b(?:m+[- ]?h+m+|u+h?[- ]?h+u+h+)\b/g, " yes "],
  [/\bn?u+h[- ]u+h\b/g, " no "],
  [/\b(?:go ahead|(?:sounds|looks) good|that works|(?:that's|that is|it's|it is) (?:right|correct|fine|good|perfect)|of course|(?:please |let's )?do it|please do|book it|confirm it|i confirm(?: it)?|all good)\b/g, " yes "],
  [/\byes,? (?:i do|it is)\b(?! not\b)/g, " yes "],
  [/^(?:i do|it is)\W*$/, " yes "],
  [/\b(?:de acuerdo|(?:asi )?(?:esta|es) (?:todo )?(?:bien|correcto|perfecto)|todo (?:bien|correcto|perfecto)|por supuesto|me parece bien|me sirve|claro que si|lo confirmo|hazlo|hagalo|reserva(?:lo|la)|agenda(?:lo|la)|confirmalo|asi es|eso es|dejalo asi)\b/g, " yes "],
  [/\b(?:not now|ahora no|mejor no|claro que no|para nada|do not|don't|cancel it|cancel that|cancelalo|cancelala)\b/g, " no "],
  [/[👍✅👌]/gu, " yes "],
  [/[👎❌🚫]/gu, " no "],
];
const YES = words("yes yeah yep yup sure ok okay okey confirm confirmed correct perfect fine absolutely exactly si claro dale va vale listo confirmo confirmado correcto adelante perfecto sip aja aha orale sale andale andele exacto exactamente afirmativo");
const NO = words("no nope nah cancel cancelar cancela nop negativo");
/** Politeness, and what people say while they think: nothing about the decision. */
const FILLER = words(
  "please thanks thank you very much gracias muchas por favor porfa porfavor great genial sir maam ma'am senor senora senorita joven amigo amiga " +
    "um uh eh em mm mmm hmm ah ay oh oye oiga mira mire well so then and y pues pos bueno este entonces eso",
);

/**
 * Whether an answer accepts or rejects exactly what was asked. Anything with more to say is "other":
 * "yes, but at 5" changes the request, so it must never approve the original one.
 */
export function readReply(text: string): "yes" | "no" | "other" {
  // "Ok?" asks, it does not accept.
  if (/[?¿]/.test(text)) return "other";
  // "siiii" and "yesss"; skin tones and invisible joiners of emojis.
  let said = fold(cleanText(text).replace(/[\p{Emoji_Modifier}\u{fe0f}]/gu, "")).replace(/(\p{L})\1{2,}/gu, "$1");
  for (const [pattern, meaning] of PHRASES) said = said.replace(pattern, meaning);

  // Only alone: "y" is also "and" in Spanish.
  if (said === "y") return "yes";
  if (said === "n") return "no";
  const left = said.split(/[\s.,;:!¡()"-]+/u).filter((word) => word !== "" && !FILLER.has(word));
  if (left.length === 0) return "other";
  if (left.every((word) => YES.has(word))) return "yes";
  return left.every((word) => NO.has(word)) ? "no" : "other";
}

const PERSON_EN = "(?:person|human(?: being)?|agent|representative|rep|operator|manager|supervisor|owner|someone|somebody|staff|employee)";
const PERSON_ES =
  "(?:persona|humano|humana|agente|asesor|asesora|representante|operador|operadora|encargado|encargada|gerente|supervisor|supervisora|dueno|duena|alguien|ejecutivo|ejecutiva)";
/** Only words that can go between "talk to" and "person": "talk to you about the agent" is another thing. */
const BEFORE_EN = "(?:(?:a|an|the|your|my|some|any|one of your|real|live|actual|human|another) )*";
const BEFORE_ES = "(?:(?:una|un|el|la|al|algun|alguna|su|tu|otra|otro|una de sus) )*";
/** "I need a person to clean" asks for a service. */
const NOT_A_JOB = "(?! (?:to|who|that|for|que|para) )";
const ASKS_FOR_PERSON: readonly RegExp[] = [
  new RegExp(`\\b(?:talk|speak|chat) (?:to|with) ${BEFORE_EN}${PERSON_EN}\\b`),
  new RegExp(`\\b(?:connect|transfer|put|pass) me (?:through )?(?:to|with) ${BEFORE_EN}${PERSON_EN}\\b`),
  new RegExp(`\\b(?:want|need|get me|give me|like|prefer) (?:a |an |the )?(?:real |live |actual )?(?:person|human being|human agent|human|representative|operator)\\b${NOT_A_JOB}`),
  new RegExp(`\\b(?:hablar|platicar|chatear|comunicar(?:me)?|contactar(?:me)?|transferir(?:me)?|comuniqueme|comunicame|comuniquenme|transfierame|transfiereme|paseme|pasame|pasenme|me (?:comunicas?|comunican|pasas?|pasan|pasar|transfieren?|transfieres)) (?:con|a) ${BEFORE_ES}${PERSON_ES}\\b`),
  new RegExp(`\\b(?:quiero|necesito|prefiero|quisiera|deme|dame) (?:a )?(?:una |un |al |el |la )?(?:persona|humano|asesor|asesora|representante|operador|operadora|agente humano)\\b${NOT_A_JOB}`),
  /\b(?:que me atienda|me puede atender|me atiende) (?:una |un )?(?:persona|humano|alguien)\b/,
  /\batencion humana\b/,
  // The whole message is just that word.
  /^(?:a |an |una |un )?(?:(?:real|live) )?(?:person|human|agent|representative|operator|persona|humano|agente|asesor|asesora|representante|operador|operadora)(?: please| por favor)?$/,
];
const REFUSES_PERSON = /\b(?:don't|do not|dont|no) (?:want|need|have to|quiero|necesito|hace falta|quisiera)\b/;

/** "Can I talk to someone?" A fixed rule, so asking for a person works even when the model does not. */
export function asksForPerson(text: string): boolean {
  // Clause by clause: "I don't want a robot, I want a person" refuses only the robot.
  const clauses = fold(cleanText(text)).split(/[.,;:!?¡¿]+|\bbut\b|\bpero\b/);
  return clauses.some((clause) => {
    const said = clause.trim();
    return !REFUSES_PERSON.test(said) && ASKS_FOR_PERSON.some((pattern) => pattern.test(said));
  });
}

/** "refund over $500", "reembolso de mas de 500": the subject, and the amount from which it is delicate. */
const TOPIC_WITH_AMOUNT = /^(.+?) (?:over|above|more than|de mas de|mas de|mayor a|superior a) [$€£]? ?([\d.,]+)/;

/** "1,200" and "1.200" are both one thousand two hundred; "1200.50" keeps its decimals. */
const toNumber = (written: string): number => Number(written.replace(/[.,](?=\d{3}(?!\d))/g, "").replace(",", "."));

const mentions = (said: string, subject: string): boolean =>
  // Singular and plural: "refund" is also in "refunds", and "abogado" in "abogados".
  [subject, `${subject}s`, `${subject}es`].some((form) => said.search(phrasePattern(form)) >= 0);

/** The subject of the blueprint that the message touches, if any. */
export function sensitiveTopic(text: string, topics: readonly string[]): string | undefined {
  const said = fold(cleanText(text));
  return topics.find((topic) => {
    const wanted = fold(topic);
    if (wanted === "") return false;
    const [, subject, limit] = TOPIC_WITH_AMOUNT.exec(wanted) ?? [];
    if (subject === undefined || limit === undefined) return mentions(said, wanted);
    const amounts = said.match(/\d+(?:[.,]\d+)*/g) ?? [];
    return mentions(said, subject) && amounts.some((amount) => toNumber(amount) > toNumber(limit));
  });
}

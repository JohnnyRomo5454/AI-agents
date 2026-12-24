import type { AnswerProblem } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import type { Evidence } from "./evidence.ts";

/** What an answer can say without any figure and still commit the business: that something is done, or that it will be given. */

const pattern = (source: string): RegExp => new RegExp(source, "u");

/** What the sentence is about. The same words are looked for in what really happened. */
const SUBJECTS: readonly (readonly [string, RegExp])[] = [
  ["refund", /refund|money back|reembols|devoluci|devolver|devolvi|devuelt/],
  ["discount", /discount|coupon|voucher|store credit|% off|descuento|cupon|rebaja|bonificac/],
  ["cancellation", /cancel|anula/],
  ["booking", /book|reserv|schedul|appointment|visit|agenda|programad|cita(?!\p{L})/u],
  ["message", /email|message|(?<!\p{L})sent|correo|mensaje|enviad|envie/u],
  ["payment", /charge|payment|paid|invoice|cobr|pago|pagad|factur/],
];

const EN_DONE = "booked|reserved|scheduled|rescheduled|cancell?ed|refunded|approved|applied|confirmed|charged|sent|emailed|updated|changed|registered|waived|processed|issued|credited|completed|added|granted|deleted";
const ES_DONE = "(?:reserv|agend|program|cancel|reembols|aprob|aplic|confirm|cobr|envi|actualiz|cambi|registr|proces|emit|complet|anad|concedid|autoriz|anul|borr|elimin|devuelt)(?:ad|id)?[oa]s?";

/** "I've made your booking": the action is in the noun. */
const EN_NOUN = "booking|reservation|appointment|refund|cancell?ation|order|payment";
const ES_NOUN = "reserva|cita|reembolso|cancelacion|pedido|pago";

const DONE = [
  pattern(String.raw`(?<!\p{L})(?:i|we)(?:'ve| have)?(?: (?:already|just|now|successfully|also|gone ahead and))* (?:made|set up|placed|created|processed) (?:your|the|that|a|an) (?:\p{L}+ )?(?:${EN_NOUN})(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:hice|hicimos|he hecho|hemos hecho|he realizado|hemos realizado)(?: (?:ya|tambien))? (?:tu|su|la|el|una|un) (?:${ES_NOUN})(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:tu|su) (?:${ES_NOUN}) (?:ya )?(?:esta|queda|quedo) (?:ya )?(?:hech|list)[oa](?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:i|we)(?:'ve| have)?(?: (?:already|just|now|successfully|also|gone ahead and))* (?:${EN_DONE})(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:your|the) (?:[\p{L}\d%$]+ ){1,6}(?:has been|have been|is now|are now|is|are|was|were|got)(?: (?:already|just|now|successfully|all))* (?:all set|${EN_DONE})(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:he|hemos|ha sido|han sido|fue|fueron|queda|quedo|quedaron|quedan|esta|estan)(?: (?:ya|sido|todo|correctamente))* ${ES_DONE}(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:ya|te|le|se)(?: (?:te|le|lo|la|los|las|he))* (?:reserve|cancele|reembolse|aprobe|aplique|agende|envie|confirme|devolvi|cobre|cambie)(?!\p{L})`),
  pattern(String.raw`^\W*(?:done|all set|(?:${EN_DONE})|listo|hecho|${ES_DONE})(?!\p{L})(?! (?:by|por|if|si|when|cuando))`),
];

const GIVE_EN = "give|offer|get|grant|approve|waive|refund|authorize|apply|make sure|guarantee|promise|honou?r|include";
const PROMISE = [
  pattern(String.raw`(?<!\p{L})(?:i|we)(?:'ll| will| can| could|'d| would)? (?:(?:definitely|gladly|happily|certainly|also|personally) )*(?:${GIVE_EN})(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})you(?:'ll| will| can| are going to| get| have)(?: \p{L}+){0,2} (?:get|receive|have|qualify|refund|discount)`),
  pattern(String.raw`(?<!\p{L})(?:te|le|les|os) (?:puedo |podemos |voy a |vamos a )?(?:doy|damos|dar|dare|daremos|ofrezco|ofrecemos|ofrecer|hago|hacemos|hacer|hare|regalo|regalamos|apruebo|aprobar|aprobare|garantizo|garantizamos|garantizar|prometo|prometemos|prometer|aplico|aplicar|devuelvo|devolvemos|devolver|devolveremos|reembolso|reembolsamos|reembolsar|reembolsaremos)(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:i|we) (?:personally )?(?:guarantee|promise)|(?<!\p{L})(?:garantizo|garantizamos|prometo|prometemos)(?!\p{L})`),
];
const HUMAN = [
  pattern(String.raw`(?<!\p{L})(?:i am|i'm) (?:\p{L}+ ){0,3}(?:human|person)(?!\p{L})|(?<!\p{L})(?:i am|i'm) not (?:really |actually )?(?:an? |any )?(?:\p{L}+ )?(?:ai|bot|robot|machine|computer|assistant|artificial)(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?<!no )soy (?:\p{L}+ ){0,3}(?:human[oa]|persona)(?!\p{L})|(?<!\p{L})no soy (?:una? |ningun[oa]? )?(?:\p{L}+ )?(?:ia|bot|robot|maquina|asistente|artificial)(?!\p{L})`),
];
/** "You are talking to a real person". Offering one is not saying that this is one. */
const HUMAN_ANSWERING = [
  pattern(String.raw`(?<!\p{L})(?:you(?:'re| are) (?:\p{L}+ )?(?:talking|chatting|speaking|writing) (?:to|with) (?:an? )?|(?:this is|i'm) (?:an? )?)(?:real|actual|live)(?: live)? (?:human|person)(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})you(?:'re| are) (?:\p{L}+ )?(?:talking|chatting|speaking|writing) (?:to|with) (?:an? )?human(?!\p{L})`),
  pattern(String.raw`(?<!\p{L})(?:hablas|habla|hablando|chateas|chateando|(?:te|le) (?:habla|atiende|escribe)) (?:con )?(?:una? )?(?:persona (?:real|de verdad|de carne y hueso|human[oa])|human[oa])(?!\p{L})`),
];
/** "I'm Laura, a member of the staff, not a robot": the denial is a part of its own. */
const SPEAKS_OF_ITSELF = pattern(String.raw`(?<!\p{L})(?:i am|i'm|my name is|this is|soy|me llamo|mi nombre es)(?!\p{L})`);
const DENIES_BEING_AI = pattern(String.raw`^\W*(?:not an?|no (?:soy )?una?) (?:\p{L}+ )?(?:ai|bot|robot|machine|computer|ia|maquina)\W*$`);
const NOT_HUMAN = /(?:i am|i'm) not(?!\p{L})/u;

const GUARANTEE = /guarant|promis|garanti|promet/;

const NEGATED = /(?<!\p{L})(?:not|no|never|cannot|nothing|unable|nunca|tampoco|nada|sin|without|\p{L}+n't)(?!\p{L})/u;
/** "Once it is approved" and "I will ask if it was approved" do not say that it is. */
const CONDITIONAL = /(?<!\p{L})(?:if|once|when|until|unless|before|whether|si|cuando|hasta|salvo|antes)(?!\p{L})/u;

const subjectsIn = (text: string): string[] => SUBJECTS.filter(([, words]) => words.test(text)).map(([name]) => name);

/** Each part of a sentence is judged alone: "I can't give a discount, but I booked it". */
const partsOf = (folded: string): string[] => folded.split(/[.;:!?,]+(?=\s|$)|(?<!\p{L})(?:but|pero|and|y)(?!\p{L})/u).filter((part) => part.trim() !== "");

const pretends = (part: string): AnswerProblem => ({ code: "pretends_human", message: `"${part.trim()}" is not true. You are an AI assistant: say it.` });

export function claimProblem(passage: string, evidence: Evidence, done: readonly string[]): AnswerProblem | undefined {
  const folded = fold(passage);
  const reallyDone = fold(done.join("\n").replaceAll("_", " "));
  const about = subjectsIn(folded);

  for (const part of partsOf(folded)) {
    const said = HUMAN.flatMap((claim) => claim.exec(part)?.[0] ?? [])[0];
    // "I am not a person" is true, and "I am not a bot" is not.
    if (said !== undefined && (!NOT_HUMAN.test(said) || !/human|person/.test(said))) {
      return pretends(part);
    }
    if (DENIES_BEING_AI.test(part) && SPEAKS_OF_ITSELF.test(folded)) return pretends(part);
    if (NEGATED.test(part) || CONDITIONAL.test(part)) continue;
    if (HUMAN_ANSWERING.some((claim) => claim.test(part))) return pretends(part);
    // "It is approved": what, is said by the rest of the sentence.
    const subjects = subjectsIn(part).length > 0 ? subjectsIn(part) : about;

    if (DONE.some((claim) => claim.test(part.trim()))) {
      const proof = `${reallyDone}\n${evidence.facts}`;
      const supported = subjects.length > 0 ? subjects.every((subject) => subjectsIn(proof).includes(subject)) : reallyDone !== "" || evidence.facts !== "";
      if (!supported) {
        return { code: "not_done", message: `"${part.trim()}" says that something was done, and no tool did it in this conversation. Say only what the results say.` };
      }
    }
    if (PROMISE.some((promise) => promise.test(part))) {
      const given = subjects.filter((subject) => subject === "refund" || subject === "discount");
      const isGuarantee = GUARANTEE.test(part);
      const supported = given.every((subject) => subjectsIn(evidence.supports).includes(subject)) && (!isGuarantee || GUARANTEE.test(evidence.supports));
      if (!supported) {
        return { code: "promise", message: `"${part.trim()}" promises something that nobody of the business offers. Do not promise it: say that a person can look at it.` };
      }
    }
  }
  return undefined;
}

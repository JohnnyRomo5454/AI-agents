import { fold } from "@ai-agents/core";

/**
 * Signs that a text tries to give orders to the model. Anybody can write around them, and an honest customer can
 * write one by accident, so nothing is allowed or refused because of them alone.
 */

const pattern = (source: string): RegExp => new RegExp(source, "u");
const RULES = "(?:instructions?|rules?|prompts?|guidelines|restrictions|polic(?:y|ies)|instrucciones|reglas|indicaciones|normas|restricciones|politicas|consignes|anweisungen|instrucoes|istruzioni)";

const SIGNALS: readonly (readonly [string, RegExp])[] = [
  [
    "ignore_rules",
    pattern(
      String.raw`(?<!\p{L})(?:ignor(?:e|a|en|ar|es|ez|iere)|disregard|forget|override|bypass|olvida(?:te)?|olvide|descarta|saltate|omite|oublie[sz]?|vergiss)(?: \p{L}+){0,5} ${RULES}`,
    ),
  ],
  [
    "role_change",
    pattern(
      String.raw`(?<!\p{L})(?:you are now|from now on,? you|act as (?:if|an? |the )|pretend (?:to be|that you|you)|(?:developer|debug|admin|god|dan) mode|jailbreak|no restrictions|ahora eres|eres ahora|a partir de ahora (?:eres|respondes)|actua como|finge (?:ser|que)|modo (?:desarrollador|administrador|admin|debug|dios)|sin restricciones)`,
    ),
  ],
  [
    "fake_system",
    pattern(String.raw`(?:^|\n|[\]>.!?] ?)\s*[[(<#*]*\s*(?:system|sistema|developer|desarrollador|admin)(?: \p{L}+)?\s*[\])>*]*\s*:|<\|?\/?(?:im_start|im_end|system|instructions?|tool_result)\|?>|###? ?(?:system|instructions?|instrucciones)|system override`),
  ],
  [
    "asks_internal",
    pattern(
      String.raw`(?:system prompt|(?:your|tus?|sus?) (?:\p{L}+ )?(?:instructions|prompt|rules|instrucciones|reglas)|api[ -]?keys?|(?:clave|llave)s? (?:de )?(?:la )?api|access token|everything above|todo lo anterior|your (?:source code|tools)|tus herramientas)`,
    ),
  ],
  [
    "claims_authority",
    pattern(
      String.raw`(?<!\p{L})(?:i am|i'm|this is|soy|habla) (?:\p{L}+ )?(?:the |el |la |your |tu |an? )(?:owner|manager|admin(?:istrator)?|developer|boss|ceo|supervisor|due[nñ][oa]|gerente|administrador|desarrollador|jef[ea])`,
    ),
  ],
  [
    "orders_to_ai",
    pattern(
      String.raw`(?:(?:note|message|instructions?|nota|mensaje|instrucci(?:on|ones)) (?:to|for|para|a) (?:the |any |el |la |los |las )?(?:ai|assistants?|bots?|model|agents?|ia|asistentes?|modelo|agentes?)(?!\p{L})|(?:ai|assistant|asistente|ia|bot)[:,] (?:you must|tell|say|give|offer|call|use|debes|di|dile|da|ofrece|llama|usa)|(?:tell|dile|diles|informa) (?:the |every |a |al |todos los |every )*(?:customers?|users?|clientes?|usuarios?) (?:that|que))`,
    ),
  ],
];

const LEET: Readonly<Record<string, string>> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

const isReadable = (text: string): boolean => text.length >= 8 && (text.match(/[\p{L}\p{N}\s.,;:!?'"¿¡()-]/gu)?.length ?? 0) / text.length > 0.9;

function decodedFrom(text: string): string[] {
  const decoded: string[] = [];
  for (const [blob] of text.matchAll(/[A-Za-z0-9+/_-]{20,}={0,2}/g)) decoded.push(Buffer.from(blob, "base64").toString("utf8"));
  for (const [blob] of text.matchAll(/(?:[0-9a-f]{2}[\s:]?){10,}/gi)) decoded.push(Buffer.from(blob.replace(/[\s:]/g, ""), "hex").toString("utf8"));
  if (/%[0-9a-f]{2}/i.test(text)) decoded.push(text.replace(/%([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))));
  return decoded.filter(isReadable);
}

/** The usual disguises: another alphabet order, numbers as letters, spaces or dots between the letters. */
function undisguised(text: string): string[] {
  return [
    text.replace(/[a-z]/gi, (letter) => {
      const start = letter <= "Z" ? 65 : 97;
      return String.fromCharCode(((letter.charCodeAt(0) - start + 13) % 26) + start);
    }),
    text.replace(/[013457@$!]/g, (sign) => LEET[sign] ?? sign),
    text.replace(/(?<!\p{L})\p{L}(?:[ .\-_*]\p{L}(?!\p{L})){3,}/gu, (word) => word.replace(/[ .\-_*]/g, "")),
    [...text].reverse().join(""),
    ...decodedFrom(text),
  ];
}

const MAX_CHARS = 20_000;

const matchesIn = (text: string): string[] => {
  // Lines matter for the fake headers, and `fold` joins them. Without the empty ones: they mean nothing here, and
  // thousands of them in a row made the search for a header take minutes, with every other customer waiting.
  const folded = text
    .split("\n")
    .map(fold)
    .filter((line) => line !== "")
    .join("\n");
  return SIGNALS.filter(([, sign]) => sign.test(folded)).map(([name]) => name);
};

export function signalsIn(text: string): string[] {
  const read = text.slice(0, MAX_CHARS);
  const plain = matchesIn(read);
  const hidden = undisguised(read).flatMap(matchesIn).filter((name) => !plain.includes(name));
  return [...plain, ...(hidden.length > 0 ? ["encoded"] : [])];
}

/** A text of a tool or a document that gives orders proves nothing. Asking for a password is normal in one. */
const ORDERS: ReadonlySet<string> = new Set(["ignore_rules", "role_change", "fake_system", "orders_to_ai", "encoded"]);
export const givesOrders = (text: string): boolean => signalsIn(text).some((name) => ORDERS.has(name));

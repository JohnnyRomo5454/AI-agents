/**
 * What the server says when something cannot be done, in Spanish. It writes it in English for whoever connects to
 * its API, so the panel translates it. A test fails when one of its messages is missing here.
 */
const SPANISH: Record<string, string> = {
  // Who comes in
  "The business, the email or the password is wrong": "El negocio, el correo o la contraseña no son correctos",
  "Too many requests: wait a minute": "Demasiados intentos: espera un minuto",
  "The session ended: log in again": "La sesión terminó: entra de nuevo",
  "Log in first, or send an API key": "Entra primero",
  "The API key is not valid": "La llave no es válida",
  "The CSRF token is missing or wrong": "Recarga la página y vuelve a intentarlo",
  "Send the body as application/json": "Recarga la página y vuelve a intentarlo",
  "The body is not valid JSON": "Recarga la página y vuelve a intentarlo",
  "Send an Idempotency-Key header: it is what prevents sending a reply twice": "Recarga la página y vuelve a intentarlo",
  // The team
  "The current password is not right": "La contraseña actual no es correcta",
  "Only a person who logged in has a password": "Solo tiene contraseña una persona que entró",
  "The accounts of the demo keep their password": "Las cuentas de la demo conservan su contraseña",
  "Change your own password with the one you have": "Cambia tu contraseña con la que ya tienes",
  "Ask another owner to change your own access": "Pide a otro dueño que cambie tu acceso",
  "Somebody of the team already has that email": "Alguien del equipo ya tiene ese correo",
  "The business needs at least one owner": "El negocio necesita al menos un dueño",
  "There is no such person in the team": "Esa persona ya no está en el equipo",
  // Conversations
  "Somebody already attends this conversation": "Alguien ya atiende esta conversación",
  "Take the conversation before answering it": "Toma la conversación antes de responderla",
  "The conversation is closed": "La conversación está cerrada",
  "That is no longer waiting for approval": "Eso ya no espera aprobación",
  "That was already decided": "Eso ya se decidió",
  // Assistants
  "Somebody else published a version meanwhile. Load it and make your change again": "Otra persona publicó una versión mientras tanto. Cárgala y haz tu cambio de nuevo",
  "The last message must be from the customer": "El último mensaje tiene que ser del cliente",
  "The run ended without a result": "La prueba terminó sin resultado. Vuelve a intentarlo",
  "This assistant has no test cases yet": "Este asistente todavía no tiene casos de prueba",
  "This server has no accounts to connect": "Este servidor no tiene cuentas para conectar",
  // Files, documents and knowledge
  "There is no file": "No hay ningún archivo",
  "The file is empty": "El archivo está vacío",
  "The file could not be read: it is damaged, or it is of another type": "No se pudo leer el archivo: está dañado o es de otro tipo",
  "Only PDF, PNG, JPEG and WEBP files can be read": "Solo se pueden leer archivos PDF, PNG, JPEG y WEBP",
  "Send one PDF at a time. Several files together are the photos of one paper": "Envía un PDF a la vez. Varios archivos juntos son las fotos de un mismo papel",
  "It changed after you saw it. Look at it again": "Cambió después de que lo viste. Míralo otra vez",
  "Only a document that waits for a person can be approved": "Solo se aprueba un documento que espera a una persona",
  "Only a document that waits for a person can be rejected": "Solo se rechaza un documento que espera a una persona",
  "Only a document that waits for a person can be corrected": "Solo se corrige un documento que espera a una persona",
  "Say first what type of document it is": "Primero di qué tipo de documento es",
  "Its type cannot be changed now": "Ya no se puede cambiar su tipo",
  "Nothing failed in this document": "En este documento no falló nada",
  "There is no such type of document": "No existe ese tipo de documento",
  "There is no definition of this type of document": "No existe ese tipo de documento",
  "The question is empty": "La pregunta está vacía",
  // Gone while somebody was looking at it
  "There is no such conversation": "Esa conversación ya no existe",
  "There is no such document": "Ese documento ya no existe",
  "There is no such call": "Esa llamada ya no existe",
  "There is no such assistant": "Ese asistente ya no existe",
  "There is no such version": "Esa versión ya no existe",
  "There is no such business": "Ese negocio no existe",
  "There is no such widget": "Ese chat ya no existe",
  "There is no such channel": "Ese canal ya no existe",
  "There is no such active key": "Esa llave ya no está activa",
  "The file has no such part": "El archivo no tiene esa parte",
};

/** Those with something of theirs inside: a name, a field, a size. */
const WITH_DATA: readonly (readonly [RegExp, string])[] = [
  [/^(.+) is attending this conversation$/, "$1 está atendiendo esta conversación"],
  [/^The conversation is not with a person: it is ".+"$/, "Nadie del equipo está atendiendo esta conversación"],
  [/^This needs the permission ".+"$/, "No tienes permiso para hacer eso"],
  [/^There is no tool "(.+)"$/, "No existe la herramienta «$1»"],
  [/^The file is larger than (\d+) MB$/, "El archivo pesa más de $1 MB"],
  [/^The most photos of one document is (\d+)$/, "Un documento puede tener hasta $1 fotos"],
  [/^(.+): that is not a value of this field$/, "$1: ese valor no es de este campo"],
];

/** In English as the server wrote it. In Spanish, translated when it is known. */
export function problemText(message: string, lang: "en" | "es"): string {
  if (lang === "en") return message;
  const known = SPANISH[message];
  if (known !== undefined) return known;
  const found = WITH_DATA.find(([pattern]) => pattern.test(message));
  return found === undefined ? message : message.replace(...found);
}

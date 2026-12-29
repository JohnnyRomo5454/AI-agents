/** What is wrong in the file of a business, for whoever writes it in Spanish. What is not here stays in English. */
import type { Context } from "./context.ts";

const SPANISH: readonly (readonly [RegExp, string])[] = [
  [/It is not valid JSON: (.*)\. Often it is a comma that is missing, or one too many before a "}"/, 'No es un JSON válido: $1. Casi siempre falta una coma, o sobra una antes de un "}"'],
  [/there is no such thing\. Look at how it is written/, "eso no existe. Mira cómo está escrito"],
  [/it is missing$/, "falta"],
  [/it is not written as it should\. Look at the example/, "no está escrito como debe. Mira el ejemplo"],
  [/write it with its country, as "(.*)"/, 'escríbelo con su país, como "$1"'],
  [/write it as "12-25", or "2026-11-26" for only that year/, 'escríbelo como "12-25", o "2026-11-26" si es solo ese año'],
  [/it is not a time zone\. Write it as "(.*)"/, 'no es una zona horaria. Escríbela como "$1"'],
  [/write it as "(.*)" or "(.*)"/, 'escríbelo como "$1" o "$2"'],
  [/write it as "(.*)"/, 'escríbelo como "$1"'],
  [/lower case letters, digits and underscores/, "letras minúsculas, números y guiones bajos"],
  [/it is a number: `npm run phone -- chats` finds it/, "es un número entre comillas: lo encuentra `npm run phone -- chats --es`"],
  [/expected string, received number/, 'tiene que ir entre comillas, como "123"'],
  [/a language is repeated/, "hay un idioma repetido"],
  [/an address is repeated/, "hay una dirección repetida"],
  [/it is the number that the assistant answers, so the call would come back\. Write another phone/, "es el número que contesta el asistente, así que la llamada volvería. Escribe otro teléfono"],
  [/only Retell can pass the calls by itself\. With another platform write "keep_answering", and put a limit in its console/, 'solo Retell puede pasar las llamadas por sí solo. Con otra plataforma escribe "keep_answering" y pon un límite en su consola'],
  [/it is needed to pass the calls when the limit is reached/, "hace falta para pasar las llamadas al llegar al límite"],
  [/write at least one: telegram, email or whatsapp\. Otherwise nobody knows who called/, "escribe al menos uno: telegram, email o whatsapp. Si no, nadie sabrá quién llamó"],
  [/two services have the same name, or one that only changes in capitals or accents: nobody could tell them apart/, "dos servicios se llaman igual, o solo cambian en mayúsculas o acentos: no se podrían distinguir"],
  [/Cal\.com needs it/, "Cal.com lo necesita"],
  [/it is before the first one/, "es antes que la primera"],
  [/write at least one: missedCall, reminder or review\. Without any, leave texts out/, "escribe al menos uno: missedCall, reminder o review. Si no quieres ninguno, quita texts"],
  [/a reminder and a review need visits: without a calendar nobody knows when they are/, "el recordatorio y la reseña necesitan visits: sin agenda nadie sabe cuándo son"],
  [/WhatsApp needs the template that Meta approved/, "WhatsApp necesita la plantilla que aprobó Meta"],
  [/it is the part of the address of the sheet between \/d\/ and \/edit/, "es la parte de la dirección de la hoja entre /d/ y /edit"],
  [/"(.*)" is not a day\. Write it as "mon", "sat" or "mon-fri"/, '"$1" no es un día. Escríbelo como "lun", "sab" o "lun-vie"'],
  [/"(.*)" is not a time\. Write it as "8:00-18:00", or "8:00-12:00, 13:00-18:00" with a break/, '"$1" no es un horario. Escríbelo como "8:00-18:00", o "8:00-12:00, 13:00-18:00" si hay una pausa'],
  [/"(.*)" repeats a day that has its hours in another line/, '"$1" repite un día que ya tiene su horario en otra línea'],
  [/There is no (\S+)$/, "No existe $1"],
  [/"(.*)" cannot be the name of a business\. Use lower case letters, digits and dashes, as "(.*)"/, '"$1" no puede ser el nombre de un negocio. Usa letras minúsculas, números y guiones, como "$2"'],
];

export function problemIn({ language }: Pick<Context, "language">, problem: string): string {
  if (language !== "es") return problem;
  const found = SPANISH.find(([pattern]) => pattern.test(problem));
  return found === undefined ? problem : problem.replace(found[0], found[1]);
}

/** Which command it is, and in which language. */
import { parseArgs } from "node:util";
import { businessIds } from "../folder.ts";
import { chats, notice, usage, voices } from "./ask.ts";
import { check } from "./check.ts";
import type { Context } from "./context.ts";
import { create } from "./create.ts";
import { newBusiness } from "./new.ts";
import { talk } from "./talk.ts";
import { tryCall } from "./try.ts";

const usageOf = ({ print, say }: Context): void => {
  print(
    say(
      `npm run phone -- <comando> [negocio]

  new <negocio> [--like limpieza-arce]   crea su carpeta con un ejemplo para cambiar
  check <negocio>                        dice qué falta, y si cada cuenta contesta
  talk [negocio]                         habla con él por el micrófono, gratis y sin instalar un servidor
  try <negocio>                          una llamada de prueba, escribiendo
  create <negocio> [--dry-run]           crea su asistente en Retell, o lo cambia
  voices [negocio]                       las voces que hay
  chats [negocio]                        los chats que le escribieron al bot de Telegram
  notice <negocio>                       envía un aviso de prueba a cada sitio
  usage <negocio>                        cuánto se usó este mes

  --url https://tu-servidor   si no está en PUBLIC_URL
  --folder businesses         dónde están los negocios
  --es, --en                  el idioma de estos textos`,
      `npm run phone -- <command> [business]

  new <business> [--like limpieza-arce]   creates its folder with an example to change
  check <business>                        says what is missing, and whether each account answers
  talk [business]                         talk with it through the microphone, free and without a server
  try <business>                          a trial call, by writing
  create <business> [--dry-run]           creates its assistant in Retell, or changes it
  voices [business]                       the voices that there are
  chats [business]                        the chats that wrote to the Telegram bot
  notice <business>                       sends a test notice to each place
  usage <business>                        how much was used this month

  --url https://your-server   when it is not in PUBLIC_URL
  --folder businesses         where the businesses are
  --es, --en                  the language of these texts`,
    ),
  );
};

/** Returns the code of the process. */
export async function run(args: readonly string[], base: Omit<Context, "folder" | "language" | "say">): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { es: { type: "boolean" }, en: { type: "boolean" }, folder: { type: "string" }, url: { type: "string" }, like: { type: "string" }, "dry-run": { type: "boolean" } },
  });
  const isSpanish = values.en !== true && (values.es === true || /^es(?:[_.-]|$)/i.test(base.env.LC_ALL ?? base.env.LANG ?? "") || Intl.DateTimeFormat().resolvedOptions().locale.startsWith("es"));
  const context: Context = { ...base, language: isSpanish ? "es" : "en", say: (es, en) => (isSpanish ? es : en), folder: values.folder ?? base.env.BUSINESSES_DIR ?? "businesses" };
  const [command = "", id] = positionals;
  if (id === undefined && ["new", "check", "try", "create", "notice", "usage"].includes(command)) {
    const ids = await businessIds(context.folder);
    context.print(context.say(`Falta el negocio. ${ids.length === 0 ? `No hay ninguno en ${context.folder}.` : `Hay: ${ids.join(", ")}.`}`, `The business is missing. ${ids.length === 0 ? `There is none in ${context.folder}.` : `There are: ${ids.join(", ")}.`}`));
    return 2;
  }
  const own = id ?? "";
  const url = values.url === undefined ? {} : { url: values.url };
  switch (command) {
    case "new":
      return newBusiness(context, own, values.like);
    case "check":
      return check(context, own, values.url);
    case "talk":
      return talk(context, id, { ...url, ...(values.like === undefined ? {} : { like: values.like }) });
    case "try":
      return tryCall(context, own);
    case "create":
      return create(context, own, { ...url, isDryRun: values["dry-run"] === true });
    case "voices":
      return voices(context, id);
    case "chats":
      return chats(context, id);
    case "notice":
      return notice(context, own);
    case "usage":
      return usage(context, own);
    default:
      usageOf(context);
      return command === "" ? 0 : 2;
  }
}

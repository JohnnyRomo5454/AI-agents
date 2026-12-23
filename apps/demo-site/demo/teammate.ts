/** Somebody of the team who answers when a person is asked for. It is a script, and it says so. It uses the same API as a real inbox. */
import type { Demo } from "@ai-agents/server";

const LOOK_MS = 2000;
/** Long enough to see in the chat that it is waiting. */
const WAIT_MS = 6000;

const HELLO = {
  en: "Hi, this is Sam from Bright Home. I have read the conversation, so you do not need to repeat it. (In this demo, Sam is a script. The assistant stays silent until Sam gives the conversation back.)",
  es: "Hola, soy Sam de Bright Home. Ya leí la conversación, así que no hace falta que la repitas. (En esta demo, Sam es un programa. El asistente se queda callado hasta que Sam le devuelva la conversación.)",
};

export async function startTeammate(server: string, { owner }: Demo): Promise<() => void> {
  const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`${server}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const login = await post("/v1/panel/login", owner);
  const { csrfToken } = (await login.json()) as { csrfToken: string };
  const headers = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken };
  const seen = new Set<string>();

  const look = async (): Promise<void> => {
    const { items } = (await (await fetch(`${server}/v1/conversations?status=waiting_human`, { headers })).json()) as { items: { id: string; language: "en" | "es" }[] };
    for (const { id, language } of items.filter((one) => !seen.has(one.id))) {
      seen.add(id);
      setTimeout(() => {
        void post(`/v1/conversations/${id}/take`, {}, headers)
          .then(() => post(`/v1/conversations/${id}/reply`, { text: HELLO[language] }, { ...headers, "idempotency-key": "hello" }))
          .then(() => seen.delete(id))
          .catch(() => undefined);
      }, WAIT_MS).unref();
    }
  };
  const timer = setInterval(() => void look().catch(() => undefined), LOOK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

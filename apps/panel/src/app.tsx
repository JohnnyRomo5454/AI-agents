import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { setCsrfToken } from "./api/client.ts";
import { useApi } from "./api/hooks.ts";
import { navigate, useLocation } from "./router.tsx";
import { Connected } from "./screens/accounts.tsx";
import { Agents } from "./screens/agents.tsx";
import { Calls } from "./screens/calls.tsx";
import { Costs } from "./screens/costs.tsx";
import { Documents } from "./screens/documents.tsx";
import { Home } from "./screens/home.tsx";
import { Inbox } from "./screens/inbox.tsx";
import { Knowledge } from "./screens/knowledge.tsx";
import { Login } from "./screens/login.tsx";
import { Settings } from "./screens/settings.tsx";
import { SessionContext } from "./session.tsx";
import { Shell } from "./shell.tsx";
import { ErrorState, Loading } from "./ui/ui.tsx";

function Screen({ name }: { name: string }) {
  switch (name) {
    case "":
      return <Home />;
    case "inbox":
      return <Inbox />;
    case "documents":
      return <Documents />;
    case "knowledge":
      return <Knowledge />;
    case "agents":
      return <Agents />;
    case "calls":
      return <Calls />;
    case "costs":
      return <Costs />;
    case "settings":
      return <Settings />;
    case "connected":
      return <Connected />;
    default:
      return <ErrorState error={new Error()} />;
  }
}

export function App({ onNewSession }: { onNewSession: () => void }) {
  const { parts } = useLocation();
  const client = useQueryClient();
  const me = useApi("GET /v1/panel/me", { every: 60_000 });
  // It asks again after a wrong password and every minute. Until there is an answer, the last one counts: otherwise
  // the login would start over, without what was typed and without saying what was wrong.
  const wasLoggedOut = useRef(false);
  if (me.error?.status === 401) wasLoggedOut.current = true;
  else if (me.error === null && me.data !== undefined) wasLoggedOut.current = false;
  const isLoggedOut = wasLoggedOut.current;
  const data = isLoggedOut ? undefined : me.data;
  setCsrfToken(data?.csrfToken ?? null);

  // Any answer that says the session ended brings the login back.
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const error = event.query.state.error as { status?: number } | null;
        if (event.type === "updated" && error?.status === 401 && (event.query.queryKey as unknown[])[0] !== "GET /v1/panel/me") void client.invalidateQueries({ queryKey: ["GET /v1/panel/me"] });
      }),
    [client],
  );

  const leave = (): void => {
    setCsrfToken(null);
    navigate("/", { replace: true });
    onNewSession();
  };

  if (isLoggedOut) return <Login onEnter={onNewSession} />;
  if (data === undefined) return me.error === null ? <Loading rows={6} /> : <ErrorState error={me.error} retry={() => void me.refetch()} />;
  return (
    <SessionContext.Provider value={data}>
      {/* The business is the key: another one starts from nothing. */}
      <Shell key={data.business} screen={parts[0] ?? ""} onLeave={leave}>
        <Screen name={parts[0] ?? ""} />
      </Shell>
    </SessionContext.Provider>
  );
}

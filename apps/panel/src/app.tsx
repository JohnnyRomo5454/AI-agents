import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { setCsrfToken } from "./api/client.ts";
import { useApi } from "./api/hooks.ts";
import { navigate, useLocation } from "./router.tsx";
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
    default:
      return <ErrorState error={new Error()} />;
  }
}

export function App() {
  const { parts } = useLocation();
  const client = useQueryClient();
  const me = useApi("GET /v1/panel/me", { every: 60_000 });
  const [signedOut, setSignedOut] = useState(false);
  const data = signedOut ? undefined : me.data;
  const isLoggedOut = signedOut || (me.error !== null && me.error.status === 401);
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

  /** Nothing of the business that leaves stays on screen or in memory. */
  const leave = (): void => {
    setSignedOut(true);
    setCsrfToken(null);
    navigate("/", { replace: true });
    client.clear();
  };
  const enter = (): void => {
    client.clear();
    setSignedOut(false);
    void me.refetch();
  };

  if (isLoggedOut) return <Login onEnter={enter} />;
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

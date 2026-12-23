import "@fontsource-variable/figtree";
import "./styles.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { ApiError } from "./api/client.ts";
import { LanguageProvider } from "./i18n/index.tsx";

const newClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 2000,
        // A refusal is an answer: trying again would only make the person wait to read it.
        retry: (failures, error) => failures < 2 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
      },
    },
  });

/**
 * Signing in or out starts a new session of the page: nothing that was read, typed or open for one business
 * can show up in the next one.
 */
function Session() {
  const [session, setSession] = useState(() => ({ number: 0, client: newClient() }));
  return (
    <QueryClientProvider key={session.number} client={session.client}>
      <App onNewSession={() => setSession(({ number }) => ({ number: number + 1, client: newClient() }))} />
    </QueryClientProvider>
  );
}

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <LanguageProvider>
        <Session />
      </LanguageProvider>
    </StrictMode>,
  );
}

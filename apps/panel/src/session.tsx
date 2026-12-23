/** Who is using the panel. Screens ask it what to offer; the server is the one that decides. */
import { createContext, useContext } from "react";
import type { Answer } from "./api/client.ts";

export type Me = Answer<"GET /v1/panel/me">;

export const SessionContext = createContext<Me | null>(null);

export function useMe(): Me {
  const me = useContext(SessionContext);
  if (me === null) throw new Error("There is no session here");
  return me;
}

export function useCan(permission: Me["permissions"][number]): boolean {
  return useMe().permissions.includes(permission);
}

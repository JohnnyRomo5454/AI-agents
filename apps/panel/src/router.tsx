/** Addresses inside /panel/, with the history of the browser: back and forward work, and a link can be shared. */
import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

const BASE = "/panel";
const listeners = new Set<() => void>();
const current = (): string => `${location.pathname}${location.search}`;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

export function navigate(to: string, { replace = false } = {}): void {
  history[replace ? "replaceState" : "pushState"](null, "", `${BASE}${to}`);
  for (const listener of listeners) listener();
}

export interface Location {
  /** The parts after /panel: `["inbox", "conv_1"]`. */
  parts: string[];
  query: URLSearchParams;
}

export function useLocation(): Location {
  const address = useSyncExternalStore(subscribe, current);
  return useMemo(() => {
    const url = new URL(address, location.origin);
    return { parts: url.pathname.slice(BASE.length).split("/").filter(Boolean).map(decodeURIComponent), query: url.searchParams };
  }, [address]);
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    // A new tab stays a new tab.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={`${BASE}${to}`} onClick={follow} />;
}

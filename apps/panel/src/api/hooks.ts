import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { call, type Answer, type ApiError, type Options, type Route } from "./client.ts";

/** `every`: looks again after this many milliseconds, while the page is visible. */
export function useApi<R extends Route>(route: R, options: Options<R> & { every?: number | false; enabled?: boolean } = {}) {
  const { every = false, enabled = true, params, query } = options;
  return useQuery<Answer<R>, ApiError>({
    queryKey: [route, params ?? {}, query ?? {}],
    queryFn: ({ signal }) => call(route, { ...options, signal }),
    refetchInterval: every,
    enabled,
    placeholderData: (previous, previousQuery) =>
      // While a filter changes, what there was stays. Never what belongs to another record.
      JSON.stringify(previousQuery?.queryKey[1]) === JSON.stringify(params ?? {}) ? previous : undefined,
  });
}

/** A change. Whatever it was, what is on screen is read again. */
export function useChange<Input, Output>(change: (input: Input) => Promise<Output>, then?: (output: Output, input: Input) => void) {
  const client = useQueryClient();
  return useMutation<Output, ApiError, Input>({
    mutationFn: change,
    // What was typed or open is let go only when the screen already shows what the change left.
    onSuccess: async (output, input) => {
      await client.invalidateQueries();
      then?.(output, input);
    },
    onError: () => client.invalidateQueries(),
  });
}

interface Paged {
  nextCursor?: string;
}

/**
 * A long list that stays live: the first page is read every few seconds, and the older ones only when the person
 * scrolls to them.
 */
export function useList<R extends "GET /v1/panel/conversations" | "GET /v1/documents" | "GET /v1/panel/calls">(route: R, query: Record<string, string | number | boolean | undefined>, every: number) {
  type Item = Answer<R>["items"][number];
  type Read = Answer<R> & Paged;
  const read = (extra: object, signal: AbortSignal) => call(route, { query: { ...query, ...extra }, signal } as Options<R>) as Promise<Read>;
  const head = useQuery<Read, ApiError>({ queryKey: [route, "head", query], queryFn: ({ signal }) => read({}, signal), refetchInterval: every });
  // Where the older ones begin is kept from the first time: what arrives at the top must not move the rest.
  const filter = JSON.stringify(query);
  const [start, setStart] = useState<{ filter: string; cursor: string }>();
  const from = start?.filter === filter ? start.cursor : undefined;
  const older = useInfiniteQuery({
    queryKey: [route, "older", query, from ?? ""],
    queryFn: ({ signal, pageParam }) => read({ cursor: pageParam }, signal),
    initialPageParam: from ?? "",
    getNextPageParam: (last: Read) => last.nextCursor,
    enabled: from !== undefined,
    staleTime: Infinity,
  });
  const id = (item: Item): string => (item as { id?: string }).id ?? (item as { callId?: string }).callId ?? "";
  const seen = new Set<string>();
  const pages = from === undefined ? [] : (older.data?.pages ?? []);
  const items = [...((head.data?.items ?? []) as Item[]), ...pages.flatMap((page) => page.items as Item[])].filter((item) => {
    if (seen.has(id(item))) return false;
    seen.add(id(item));
    return true;
  });
  const hasMore = from === undefined ? head.data?.nextCursor !== undefined : older.hasNextPage || older.isPending;
  return {
    items,
    isLoading: head.isPending,
    error: head.error,
    retry: () => void head.refetch(),
    hasMore,
    loadMore: (): void => {
      if (from === undefined) {
        const cursor = head.data?.nextCursor;
        if (cursor !== undefined) setStart({ filter, cursor });
      } else if (!older.isFetching && older.hasNextPage) void older.fetchNextPage();
    },
  };
}

/** Every call to the server, typed by the description of the API. */
import type { Api } from "./types.ts";

export type Route = keyof Api;
export type Answer<R extends Route> = Api[R]["answer"];
export type Body<R extends Route> = Api[R]["body"];
export type Query<R extends Route> = Api[R]["query"];

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The token against forged requests. It comes with the session and is only kept in memory. */
let csrfToken = "";
export const setCsrfToken = (value: string | null): void => void (csrfToken = value ?? "");

export interface Options<R extends Route> {
  params?: Record<string, string>;
  query?: Partial<Record<string, string | number | boolean | undefined>> & Partial<[Query<R>] extends [never] ? object : Query<R>>;
  body?: Body<R>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function pathOf(route: Route, params: Record<string, string> = {}, query: object = {}): string {
  const path = route.slice(route.indexOf(" ") + 1).replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(params[name] ?? ""));
  const search = new URLSearchParams(
    Object.entries(query as Record<string, string | number | boolean | undefined>).flatMap(([key, value]) => (value === undefined || value === "" ? [] : [[key, String(value)]])),
  ).toString();
  return search === "" ? path : `${path}?${search}`;
}

export async function call<R extends Route>(route: R, { params, query, body, headers, signal }: Options<R> = {}): Promise<Answer<R>> {
  const method = route.slice(0, route.indexOf(" "));
  let response: Response;
  try {
    response = await fetch(pathOf(route, params, query), {
      method,
      credentials: "same-origin",
      headers: {
        ...(method === "GET" ? {} : { "x-csrf-token": csrfToken }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiError(0, "unavailable", "offline");
  }
  if (response.status === 204) return undefined;
  const data = (await response.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  if (!response.ok || data === null) throw new ApiError(response.status, data?.error?.code ?? "internal", data?.error?.message ?? "");
  return data as Answer<R>;
}

/** A file as the API takes it. */
export async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** Identifies one thing that a person sends, so sending it again does not send it twice. */
export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");

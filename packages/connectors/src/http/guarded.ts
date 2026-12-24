/*
 * For addresses that a business typed, such as a webhook: they must never reach the inside of our network.
 * The name is resolved here and the connection goes to that same address, so a name that changes its answer
 * between the check and the call (DNS rebinding) gets nowhere. Every redirect is checked again.
 */
import { lookup } from "node:dns/promises";
import { request as plainRequest } from "node:http";
import { request as tlsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { AppError } from "@ai-agents/contracts";
import type { Fetch } from "./request.ts";

export interface Address {
  address: string;
  family: 4 | 6;
}
export type Resolve = (host: string) => Promise<readonly Address[]>;
/** Sends to exactly that address, whatever the name in the URL says by now. */
export type Transport = (url: URL, init: Parameters<Fetch>[1], address: Address) => Promise<Response>;

export interface GuardOptions {
  resolve?: Resolve;
  transport?: Transport;
  /**
   * Origins that the operator of the server allows although they are inside, such as a bridge on the same machine.
   * It comes from the configuration of the server, never from something that a business can edit.
   */
  trusted?: readonly string[];
}

const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(network, prefix, "ipv4");
// Only global unicast (2000::/3) is public, and some ranges inside it lead back to IPv4 or nowhere.
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
for (const [network, prefix] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) PRIVATE.addSubnet(network, prefix, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !PRIVATE.check(address, "ipv4");
  if (family !== 6) return false;
  return GLOBAL_V6.check(address, "ipv6") && !PRIVATE.check(address, "ipv6");
}

const INSIDE_NAMES = /(^|\.)(localhost|local|internal|home\.arpa)$/i;
const refused = (reason: string): AppError => new AppError("forbidden", `That address is not allowed: ${reason}`);

const systemResolve: Resolve = async (host) => (await lookup(host, { all: true, verbatim: true })).map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));

const nodeTransport: Transport = (url, { method, headers, body, signal }, { address, family }) =>
  new Promise((resolve, reject) => {
    const pinned: LookupFunction = (_host, options, callback) => {
      if (options.all === true) callback(null, [{ address, family }]);
      else callback(null, address, family);
    };
    const send = url.protocol === "https:" ? tlsRequest : plainRequest;
    const request = send(url, { method, headers, signal, lookup: pinned }, (answer) => {
      const chunks: Buffer[] = [];
      let size = 0;
      answer.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        // The caller refuses an answer this long: there is no reason to keep reading it.
        if (size > 2 * 1024 * 1024) answer.destroy(new AppError("unavailable", "The answer of the other system is too long"));
        else chunks.push(chunk);
      });
      answer.on("error", reject);
      answer.on("end", () => {
        const status = answer.statusCode ?? 502;
        const found = Object.entries(answer.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, [value].flat().join(", ")] as [string, string]]));
        resolve(new Response(status === 204 || status === 304 ? null : Buffer.concat(chunks), { status: Math.max(200, status), headers: found }));
      });
    });
    request.on("error", (error) => {
      reject(signal.aborted && signal.reason instanceof Error ? signal.reason : error);
    });
    request.end(body);
  });

async function addressOf(url: URL, { resolve = systemResolve, trusted = [] }: GuardOptions): Promise<Address> {
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const isTrusted = trusted.includes(url.origin);
  if (url.protocol !== "https:" && !(isTrusted && url.protocol === "http:")) throw refused("it must use https");
  if (url.username !== "" || url.password !== "") throw refused("it cannot carry a password");
  if (!isTrusted && INSIDE_NAMES.test(host)) throw refused("it points inside the network");
  const family = isIP(host);
  const found = family === 0 ? await resolve(host) : [{ address: host, family: family === 6 ? (6 as const) : (4 as const) }];
  // All of them: one public address beside a private one is how the check is fooled.
  if (!isTrusted && !found.every(({ address }) => isPublicAddress(address))) throw refused("it points inside the network");
  const [first] = found;
  if (first === undefined) throw new AppError("unavailable", "That name has no address");
  return first;
}

const MAX_REDIRECTS = 3;

/** A `fetch` that only reaches public addresses, also after following redirects. */
export function guardedFetch(options: GuardOptions = {}): Fetch {
  const { transport = nodeTransport } = options;
  return async (target, init) => {
    let url = URL.parse(target);
    for (let redirects = 0; ; redirects++) {
      if (url === null) throw new AppError("invalid_input", "That is not an address");
      const response: Response = await transport(url, init, await addressOf(url, options));
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) return response;
      const next: URL | null = URL.parse(location, url.href);
      // Checked before anything else, so a redirect to the inside is reported as that.
      if (next !== null) await addressOf(next, options);
      // 301, 302 and 303 would turn the delivery into a read, and it would look done without being done.
      if ((response.status !== 307 && response.status !== 308) || redirects >= MAX_REDIRECTS) throw new AppError("invalid_input", "The address redirects: use the final one");
      url = next;
    }
  };
}

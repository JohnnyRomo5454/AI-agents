/** One definition per route: it checks what comes in and describes the API, so both cannot differ. */
import { AppError, type ErrorCode } from "@ai-agents/contracts";
import type { Context, Hono } from "hono";
import { z } from "zod";

export interface ClientInfo {
  incoming?: { socket?: { remoteAddress?: string } };
}
export interface AppEnv {
  Bindings: ClientInfo;
}
export type AppContext = Context<AppEnv>;

export type Door = "public" | "visitor" | "staff" | "provider";

export interface RouteDef<Body, Query> {
  method: "get" | "post" | "delete" | "put";
  /** With `:name` for the parts that change. */
  path: string;
  summary: string;
  door: Door;
  body?: z.ZodType<Body>;
  query?: z.ZodType<Query>;
  /** What it answers. It is described in the API, and the panel takes its types from there. */
  answer?: z.ZodType;
  status?: 200 | 201 | 202 | 204;
}

export interface Input<Body, Query> {
  body: Body;
  query: Query;
  /** The exact bytes of the body. */
  raw: Uint8Array;
  param: (name: string) => string;
}

type Handler<Body, Query> = (context: AppContext, input: Input<Body, Query>) => Promise<Response | object | void>;

const problems = (error: z.ZodError): string => error.issues.map(({ path, message }) => `${path.join(".") || "body"}: ${message}`).join("; ");

function read<T>(schema: z.ZodType<T> | undefined, value: () => unknown): T {
  if (schema === undefined) return undefined as T;
  const result = schema.safeParse(value());
  if (!result.success) throw new AppError("invalid_input", problems(result.error));
  return result.data;
}

function parseJson(raw: Uint8Array): unknown {
  if (raw.byteLength === 0) return {};
  try {
    return JSON.parse(Buffer.from(raw).toString("utf8")) as unknown;
  } catch {
    throw new AppError("invalid_input", "The body is not valid JSON");
  }
}

export class Routes {
  readonly #app: Hono<AppEnv>;
  readonly #documented: RouteDef<unknown, unknown>[] = [];

  readonly #checkAnswers: boolean;

  /** `checkAnswers`: every answer must be what its route says. For the tests: an extra field can be a leak. */
  constructor(app: Hono<AppEnv>, checkAnswers = false) {
    this.#app = app;
    this.#checkAnswers = checkAnswers;
  }

  add<Body = undefined, Query = undefined>(route: RouteDef<Body, Query>, handler: Handler<Body, Query>): void {
    this.#documented.push(route);
    this.#app.on(route.method.toUpperCase(), route.path, async (context) => {
      const raw = new Uint8Array(await context.req.arrayBuffer());
      const input: Input<Body, Query> = {
        raw,
        body: read(route.body, () => parseJson(raw)),
        query: read(route.query, () => context.req.query()),
        param: (name) => context.req.param(name) ?? "",
      };
      const result = await handler(context, input);
      if (result instanceof Response) return result;
      const status = route.status ?? 200;
      if (this.#checkAnswers && route.answer !== undefined) {
        const checked = route.answer.safeParse(JSON.parse(JSON.stringify(result)));
        if (!checked.success) throw new AppError("internal", `${route.path} does not answer what it says. ${problems(checked.error)}`);
      }
      return status === 204 || result === undefined ? context.body(null, 204) : context.json(result, status);
    });
  }

  openApi(version: string): object {
    const paths: Record<string, Record<string, object>> = {};
    for (const { method, path, summary, door, body, query, answer, status = 200 } of this.#documented) {
      const written = path.replace(/:(\w+)/g, "{$1}");
      const parameters = [
        ...[...path.matchAll(/:(\w+)/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string" } })),
        ...(query === undefined ? [] : Object.entries(propertiesOf(query)).map(([name, schema]) => ({ name, in: "query", required: false, schema }))),
      ];
      (paths[written] ??= {})[method] = {
        summary,
        ...(parameters.length === 0 ? {} : { parameters }),
        ...(body === undefined ? {} : { requestBody: { required: true, content: { "application/json": { schema: toSchema(body) } } } }),
        security: SECURITY[door],
        responses: {
          [status]: { description: "OK", ...(answer === undefined ? {} : { content: { "application/json": { schema: toAnswer(answer) } } }) },
          default: { description: "Error", content: { "application/json": { schema: ERROR_SCHEMA } } },
        },
      };
    }
    return {
      openapi: "3.1.0",
      info: { title: "AI agents for business", version },
      paths,
      components: {
        securitySchemes: {
          visitor: { type: "http", scheme: "bearer", description: "Visitor token of the widget" },
          session: { type: "apiKey", in: "cookie", name: "session", description: "Panel session. Writing also needs the header x-csrf-token" },
          apiKey: { type: "http", scheme: "bearer", description: "API key of an integration" },
        },
      },
    };
  }
}

const toSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
const toAnswer = (schema: z.ZodType) => z.toJSONSchema(schema, { io: "output", unrepresentable: "any" });
const propertiesOf = (schema: z.ZodType): Record<string, unknown> => toSchema(schema).properties ?? {};

const SECURITY: Record<Door, object[]> = { public: [], provider: [], visitor: [{ visitor: [] }], staff: [{ session: [] }, { apiKey: [] }] };
const ERROR_SCHEMA = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } };

export const STATUS: Record<ErrorCode, 400 | 401 | 403 | 404 | 409 | 429 | 500 | 501 | 503 | 504> = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  budget_exceeded: 429,
  not_supported: 501,
  internal: 500,
  unavailable: 503,
  timeout: 504,
};

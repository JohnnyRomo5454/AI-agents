/**
 * Writes the types of the API from its description, so the panel cannot drift from the server. Only the part of
 * JSON Schema that the description uses: anything else stops with an error instead of becoming `unknown`.
 */
import { Alerts, createLogger, randomIds, systemClock } from "@ai-agents/core";
import { assemble, brightHome, createApp } from "@ai-agents/server";
import { MockEmbeddings } from "@ai-agents/models";
import { openPglite } from "@ai-agents/storage";

interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  additionalProperties?: Schema | boolean;
  propertyNames?: Schema;
  $ref?: string;
}

interface Operation {
  parameters?: { name: string; in: "path" | "query"; schema: Schema }[];
  requestBody?: { content: { "application/json": { schema: Schema } } };
  responses: Record<string, { content?: { "application/json": { schema: Schema } } }>;
}

export interface Description {
  paths: Record<string, Record<string, Operation>>;
}

const key = (name: string): string => (/^[A-Za-z_]\w*$/.test(name) ? name : JSON.stringify(name));

export function typeOf(schema: Schema, indent = ""): string {
  if (schema.$ref !== undefined) throw new Error(`A reference cannot be written: ${schema.$ref}`);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum !== undefined) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  const union = schema.anyOf ?? schema.oneOf;
  if (union !== undefined) return [...new Set(union.map((one) => typeOf(one, indent)))].join(" | ");
  const { type } = schema;
  if (Array.isArray(type)) return type.map((one) => typeOf({ ...schema, type: one }, indent)).join(" | ");
  switch (type) {
    case undefined:
      return "unknown";
    case "string":
    case "boolean":
    case "null":
      return type;
    case "number":
    case "integer":
      return "number";
    case "array": {
      const items = schema.items ?? {};
      const item = typeOf(items, indent);
      // Without parentheses, `A | B[]` would be one A or a list of B.
      const isUnion = (items.anyOf ?? items.oneOf ?? items.enum ?? []).length > 1 || Array.isArray(items.type);
      return isUnion ? `(${item})[]` : `${item}[]`;
    }
    case "object": {
      const { properties, additionalProperties, required = [] } = schema;
      if (properties === undefined) {
        return `Record<string, ${typeof additionalProperties === "object" ? typeOf(additionalProperties, indent) : "unknown"}>`;
      }
      const inner = `${indent}  `;
      const lines = Object.entries(properties).map(([name, one]) => `${inner}${key(name)}${required.includes(name) ? "" : "?"}: ${typeOf(one, inner)};`);
      return lines.length === 0 ? "Record<string, never>" : `{\n${lines.join("\n")}\n${indent}}`;
    }
    default:
      throw new Error(`Unknown type in the description: ${String(type)}`);
  }
}

/** One entry per route that the panel can call with a session. */
export function writeTypes({ paths }: Description): string {
  const entries = Object.entries(paths)
    .filter(([path]) => /^\/v1\/(panel|conversations|documents)/.test(path))
    .flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, operation]) => {
        const query = (operation.parameters ?? []).filter((one) => one.in === "query");
        const success = Object.entries(operation.responses).find(([status]) => status.startsWith("2"))?.[1];
        const answer = success?.content?.["application/json"].schema;
        const body = operation.requestBody?.content["application/json"].schema;
        const lines = [
          `    query: ${query.length === 0 ? "never" : typeOf({ type: "object", properties: Object.fromEntries(query.map((one) => [one.name, one.schema])) }, "    ")};`,
          `    body: ${body === undefined ? "never" : typeOf(body, "    ")};`,
          `    answer: ${answer === undefined ? "void" : typeOf(answer, "    ")};`,
        ];
        return `  ${JSON.stringify(`${method.toUpperCase()} ${path}`)}: {\n${lines.join("\n")}\n  };`;
      }),
    );
  return `// Written from /v1/openapi.json by \`npm run api-types --workspace @ai-agents/panel\`. Do not edit by hand.\nexport interface Api {\n${entries.join("\n")}\n}\n`;
}

/** The description of a server with everything on. */
export async function readDescription(): Promise<Description> {
  const db = await openPglite();
  try {
    const { runtime } = assemble({
      db,
      model: brightHome.model(),
      expectedModel: "mock-1",
      prices: brightHome.prices,
      embeddings: new MockEmbeddings(),
      tunings: brightHome.tunings,
      tools: brightHome.tools,
      ...(brightHome.reader === undefined ? {} : { documents: brightHome.reader() }),
      clock: systemClock,
      ids: randomIds,
      logger: createLogger({ level: "error", sink: () => undefined }),
      alerts: new Alerts({ channels: [], clock: systemClock }),
      serverSecret: "only-to-describe-the-routes-of-the-server",
    });
    return (await (await createApp(runtime).request("/v1/openapi.json")).json()) as Description;
  } finally {
    await db.close();
  }
}

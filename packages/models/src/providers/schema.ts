export type Schema = Record<string, unknown>;

/** Keys whose value is a map of names to schemas: the names are not keywords. */
const NAMED = new Set(["properties", "patternProperties", "$defs", "definitions"]);
/** Keys whose value is data, not a schema. */
const DATA = new Set(["enum", "const", "default", "examples", "required"]);

const isObject = (value: unknown): value is Schema => typeof value === "object" && value !== null && !Array.isArray(value);

/** Rewrites every schema of a tree, from the leaves up. */
export function mapSchema(schema: Schema, change: (node: Schema) => Schema): Schema {
  const walk = (value: unknown): unknown => (Array.isArray(value) ? value.map(walk) : isObject(value) ? mapSchema(value, change) : value);
  const children = Object.entries(schema).map(([key, value]): [string, unknown] => {
    if (DATA.has(key)) return [key, value];
    if (NAMED.has(key) && isObject(value)) return [key, Object.fromEntries(Object.entries(value).map(([name, child]) => [name, walk(child)]))];
    return [key, walk(value)];
  });
  return change(Object.fromEntries(children));
}

const isObjectType = ({ type }: Schema): boolean => type === "object" || (Array.isArray(type) && type.includes("object"));

/** For providers that want every object closed. */
export const closedObjects = (schema: Schema): Schema =>
  mapSchema(schema, (node) => (isObjectType(node) ? { ...node, additionalProperties: false } : node));

/**
 * Removes the keywords that a provider refuses, and writes them in the description so the model still reads them.
 * The answer is validated again by whoever asked for it: nothing is enforced only here.
 */
export function withoutKeywords(schema: Schema, refused: (key: string, value: unknown) => boolean): Schema {
  return mapSchema(schema, (node) => {
    const removed = Object.entries(node).filter(([key, value]) => refused(key, value));
    if (removed.length === 0) return node;
    const kept = Object.fromEntries(Object.entries(node).filter(([key, value]) => !refused(key, value)));
    const limits = removed.filter(([key]) => key !== "$schema").map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
    if (limits.length === 0) return kept;
    const description = typeof kept["description"] === "string" ? `${kept["description"]} ` : "";
    return { ...kept, description: `${description}(${limits.join(", ")})` };
  });
}

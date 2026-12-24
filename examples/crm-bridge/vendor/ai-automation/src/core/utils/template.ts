export type TemplateValues = Readonly<Record<string, string | number | undefined>>;

const SECTION = /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
const PLACEHOLDER = /\{\{(\w+)(?:\|([^}]*))?\}\}/g;

/**
 * - `{{name}}` is required
 * - `{{name|text}}` uses the text when there is no value
 * - `{{#name}}...{{/name}}` keeps the block only when there is a value
 *
 * `missing` builds the error thrown for a required value: a customer must never see "{{company}}".
 */
export function fillTemplate(text: string, values: TemplateValues, missing?: (name: string) => Error): string {
  const read = (name: string): string | undefined => {
    const value = Object.hasOwn(values, name) ? values[name] : undefined;
    return value === undefined || String(value).trim() === "" ? undefined : String(value).trim();
  };
  return text
    .replace(SECTION, (_, name: string, block: string) => (read(name) === undefined ? "" : block))
    .replace(PLACEHOLDER, (_, name: string, alternative: string | undefined) => {
      const value = read(name) ?? alternative;
      if (value !== undefined) return value;
      throw missing?.(name) ?? new Error(`The template needs "${name}"`);
    });
}

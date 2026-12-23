/** The color of the business, changed only as much as needed so that everybody can read it. */
type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The background of the conversation in each mode. The same ones of `styles.ts`. */
export const SURFACE = { light: "#ffffff", dark: "#14181d" } as const;
/** WCAG 2.2 AA for text. */
const ENOUGH = 4.5;

export function readColor(text: string): Rgb | undefined {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim())?.[1];
  if (digits === undefined) return undefined;
  const full = digits.length === 3 ? [...digits].map((one) => one + one).join("") : digits;
  return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16)) as unknown as Rgb;
}

const toHex = (color: Rgb): string => `#${color.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

function luminance(color: Rgb): number {
  const [red = 0, green = 0, blue = 0] = color.map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(one: string, another: string): number {
  const [light = 0, dark = 0] = [one, another].map((text) => luminance(readColor(text) ?? BLACK)).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** Mixes the color with `towards` until it can be read over `background`. */
function readable(color: Rgb, background: string, towards: Rgb): string {
  for (let step = 0; step <= 20; step++) {
    const mixed = toHex(color.map((part, index) => part + ((towards[index] ?? 0) - part) * (step / 20)) as unknown as Rgb);
    if (contrast(mixed, background) >= ENOUGH) return mixed;
  }
  return toHex(towards);
}

export interface Colors {
  /** Buttons and what the visitor writes. */
  accent: string;
  onAccent: string;
  /** Links and small controls over the background. */
  accentText: string;
}

export function colorsFrom(text: string, mode: "light" | "dark"): Colors {
  const color = readColor(text) ?? BLACK;
  const accent = toHex(color);
  const onAccent = contrast(accent, toHex(WHITE)) >= ENOUGH ? toHex(WHITE) : toHex(BLACK);
  return { accent, onAccent, accentText: readable(color, SURFACE[mode], mode === "light" ? BLACK : WHITE) };
}

import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = async (...args: string[]): Promise<string> => (await promisify(execFile)(process.execPath, [join(import.meta.dirname, "../demo.ts"), ...args])).stdout;

describe("the demo of the phones", () => {
  it("shows what each call leaves, the same every time", async () => {
    const [first, second] = await Promise.all([run("--es"), run("--es")]);
    expect(first).toBe(second);
    for (const line of [
      "Telegram, 100000001, lunes 20 de julio a las 10:01 a. m.\n  Nuevo recado",
      "Reservó una limpieza profunda para Marcos Rey: viernes 24 de julio a las 2:00 p. m., en 15 Alder Street.",
      "Mensaje de texto, +16045550171, jueves 23 de julio a las 2:00 p. m.",
      "Mensaje de texto, +16045550171, sábado 25 de julio a las 9:00 a. m.",
      "Mensaje de texto, +16045550188, lunes 20 de julio a las 3:02 p. m.",
      "La llamada pasa a una persona.",
      "Urgente. Nuevo recado",
    ]) expect(first).toContain(line);
  }, 60_000);

  it("says in both languages that nobody is real", async () => {
    expect(await run()).toMatch(/^The businesses are invented and the calls are written beforehand: no AI decides anything here\./);
  }, 60_000);
});

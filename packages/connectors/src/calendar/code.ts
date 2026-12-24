import { AppError } from "@ai-agents/contracts";
import type { Random } from "@ai-agents/core";

/** The number of a visit: six digits, easy to say, and hard to guess with the few tries that a caller has. */
export async function newCode(random: Random, isTaken: (code: string) => Promise<boolean>): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(Math.floor(random() * 900_000) + 100_000);
    if (!(await isTaken(code))) return code;
  }
  throw new AppError("internal", "No free visit number was found");
}

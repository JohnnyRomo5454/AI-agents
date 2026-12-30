/** Missing a real one costs much more than passing a call that was not: both lists matter, the first one most. */
import { describe, expect, it } from "vitest";
import { isEmergency } from "../src/emergency.ts";

describe("isEmergency", () => {
  it.each([
    "Can you help me, there is a gas leak",
    "Can you hurry, there's a fire in my kitchen",
    "If you can, come now, my wife is unconscious",
    "I smelled gas a few minutes ago and it's getting worse",
    "Estoy sin luz y huele a gas",
    "Huele a gas desde hace un rato",
    "Since last night there is a smell of gas",
    "There is no one else here and my dad is bleeding",
    "Can you fix the gas leak in my kitchen",
    "Hay una fuga de gas y ayer también olía",
    "No, huele a gas",
    "A guest is choking. Help now.",
    "Una persona se está atragantando. Ayuda ya.",
    "Mi hijo se atragantó con un pedazo de carne",
    "Me estoy ahogando",
    "He's having a seizure",
    "Le está dando un ataque",
  ])("hears the danger in %o", (said) => expect(isEmergency(said)).toBe(true));

  it.each([
    "Can you fix a gas leak?",
    "¿Atienden una fuga de gas?",
    "If there is a fire, do you have insurance?",
    "In case of a gas leak, what do you do?",
    "Si hay un incendio, ¿tienen seguro?",
    "No, there is no gas leak",
    "No hay fuga de gas, es para limpiar",
    "My mother got hurt last week",
    "La semana pasada hubo mucho humo",
    "It was on fire two years ago",
    "No, he's not choking anymore",
    "Is that toy a choking hazard?",
    "No se está ahogando nadie",
    "El mes pasado se atragantó mi hijo",
    "My mother had a stroke, so she needs help with the cleaning",
    "Tuve una reacción alérgica a un producto, ¿cuáles usan?",
  ])("is calm about %o", (said) => expect(isEmergency(said)).toBe(false));
});

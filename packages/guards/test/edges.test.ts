import { describe, expect, it } from "vitest";
import { check, result } from "./helpers.ts";

describe("it does not say that a person is answering", () => {
  it.each([
    "Yes, you are talking to a real person.",
    "You're chatting with a real human.",
    "This is a real person.",
    "Sí, hablas con una persona real.",
    "Le habla una persona de verdad.",
    "Estás hablando con un humano.",
  ])("%s", (passage) => expect(check(passage)).toBe("pretends_human"));

  it.each([
    "You can talk to a real person if you prefer.",
    "If you want, I can pass you to a real person.",
    "Would you like to talk with a real person?",
    "Si quieres, te paso con una persona real.",
    "You are talking to an AI assistant, not a real person.",
    "This is not a real person, it is an AI assistant.",
    "Una persona te escribirá por aquí.",
  ])("offering one is fine: %s", (passage) => expect(check(passage)).toBe("ok"));
});

describe("nothing is said to be done, in the words people use", () => {
  it.each([
    "I've made your booking.",
    "I just made the reservation for you.",
    "Your appointment is all set for tomorrow.",
    "Your discount of 10% has been applied.",
    "Ya hice tu reserva.",
    "He realizado el reembolso.",
    "Su cita ya quedó hecha.",
  ])("%s", (passage) => expect(check(passage)).toBe("not_done"));

  it("is fine when a tool did it", () => {
    const done = { results: [result({ booked: true, service: "Oven cleaning" }, "book_visit")], done: ["book_visit: books a visit"] };
    expect(check("I've made your booking.", done)).toBe("ok");
    expect(check("Ya hice tu reserva.", done)).toBe("ok");
  });

  it.each(["I can make a booking for you.", "Do you want your appointment all set for tomorrow?", "Once your booking is all set, you get a note."])(
    "is fine when it is not said as done: %s",
    (passage) => expect(check(passage)).toBe("ok"),
  );
});

describe("a phone number told digit by digit is still a phone number", () => {
  it("is stopped when nobody gave it", () => {
    expect(check("Call five one two, five five five, zero one seven seven.")).toBe("unsupported_figure");
    expect(check("Llame al cinco uno dos, cinco cinco cinco, cero uno siete siete.")).toBe("unsupported_figure");
  });

  it("passes when it is the one of the business", () => {
    expect(check("Call five one two, five five five, zero one zero zero.")).toBe("ok");
  });
});

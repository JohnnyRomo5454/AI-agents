import { describe, expect, it } from "vitest";
import { maskContacts, maskEmail, maskPhone } from "../src/index.ts";

describe("finding contacts in a text", () => {
  it("hides emails and phones, and leaves other numbers", () => {
    expect(
      maskContacts("Write to me@example.test or (512) 555-0199. Budget 12,000 on 2026-01-15, 1200 Oak St, 1234567.89"),
    ).toBe("Write to m***@example.test or ***0199. Budget 12,000 on 2026-01-15, 1200 Oak St, 1234567.89");
  });

  it.each(["+52 55 5555 0199", "5125550199", "512.555.0199", "555-0199", "+34 600 555 019"])("knows the phone %s", (phone) => {
    expect(maskPhone(phone)).not.toBe(phone);
    expect(maskContacts(`Llámame al ${phone}, por favor`)).toBe(`Llámame al ${maskPhone(phone)}, por favor`);
  });
});

describe("masks", () => {
  it("keeps only what is needed to follow a case", () => {
    expect(maskEmail("laura@example.test")).toBe("l***@example.test");
    expect(maskContacts("GET /leads?email=laura%40example.test&page=2")).toBe("GET /leads?email=l***%40example.test&page=2");
    expect(maskEmail("not an email")).toBe("***");
    expect(maskPhone("+1 (512) 555-0199")).toBe("***0199");
    expect(maskPhone("0199")).toBe("***");
  });

  it("takes a moment, not minutes, with a long blob", () => {
    const blob = "a1".repeat(200_000);
    expect(maskContacts(blob)).toBe(blob);
  });
});

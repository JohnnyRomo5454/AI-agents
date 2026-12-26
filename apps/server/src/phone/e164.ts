/** Phones as the messengers take them, "+16045550142". */

/** The code of its country, as ITU E.164 gives them: https://www.itu.int/pub/T-SP-E.164D */
const COUNTRY = /^\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;
const WHOLE = /^\+[1-9]\d{7,14}$/;
const NORTH_AMERICAN = /^\+1[2-9]\d{2}[2-9]\d{6}$/;
/** The islands that share the code of the United States and Canada, and none of their prices: https://www.nanpa.com/area-codes */
const ISLANDS = /^\+1(?:242|246|264|268|284|345|441|473|649|658|664|721|758|767|784|809|829|849|868|869|876)/;

/**
 * A phone as somebody said it, and only when it is of the country of the business. A text to some places costs many
 * times more, and there are people who earn that money by making others send them.
 */
export function textable(phone: string | undefined, own: string): string | undefined {
  const [country = ""] = COUNTRY.exec(own) ?? [];
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits === "" || country === "") return undefined;
  if (country === "+1") {
    const whole = `+${digits.length === 10 ? "1" : ""}${digits}`;
    return NORTH_AMERICAN.test(whole) && (!ISLANDS.test(whole) || ISLANDS.test(own)) ? whole : undefined;
  }
  const whole = phone?.trim().startsWith("+") === true ? `+${digits}` : `${country}${digits.replace(/^0/, "")}`;
  return WHOLE.test(whole) && whole.startsWith(country) ? whole : undefined;
}

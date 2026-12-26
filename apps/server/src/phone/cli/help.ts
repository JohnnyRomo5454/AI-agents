/** Where each key is found, for whoever has never done it. */
import type { Context } from "./context.ts";
import type { NeededKey } from "../keys.ts";

export function whereIs(name: NeededKey["name"], { say }: Context): string {
  switch (name) {
    case "RETELL_API_KEY":
      return say("En dashboard.retellai.com: Settings, API Keys. Usa la que está marcada para los webhooks.", "In dashboard.retellai.com: Settings, API Keys. Use the one that is marked for the webhooks.");
    case "VAPI_SECRET":
      return say("Una clave larga que inventas tú. La misma va en el asistente de Vapi, como secreto del servidor.", "A long one that you make up. The same one goes in the assistant of Vapi, as the secret of the server.");
    case "TELEGRAM_BOT_TOKEN":
      return say("En Telegram, escríbele a @BotFather: /newbot. Te da la clave al final.", "In Telegram, write to @BotFather: /newbot. It gives you the key at the end.");
    case "RESEND_API_KEY":
      return say("En resend.com: API Keys, Create. Con permiso solo para enviar es suficiente.", "In resend.com: API Keys, Create. Permission only to send is enough.");
    case "WHATSAPP_ACCESS_TOKEN":
      return say("En developers.facebook.com, en tu app de WhatsApp: el token de un usuario del sistema, que no caduca.", "In developers.facebook.com, in your WhatsApp app: the token of a system user, which does not expire.");
    case "WHATSAPP_PHONE_NUMBER_ID":
      return say("En la misma página, junto al número. Es un código, no es el teléfono.", "On the same page, next to the number. It is a code, it is not the phone.");
    case "TWILIO_ACCOUNT_SID":
    case "TWILIO_AUTH_TOKEN":
      return say("En console.twilio.com, en la primera página: Account Info.", "In console.twilio.com, on the first page: Account Info.");
    case "CAL_API_KEY":
      return say("En cal.com: Settings, API keys.", "In cal.com: Settings, API keys.");
    case "CRM_WEBHOOK_SECRET":
      return say("Una clave larga que inventas tú, la misma en los dos lados.", "A long one that you make up, the same on both sides.");
    case "google.json":
      return say("En console.cloud.google.com: IAM, Service Accounts. Crea una, y en Keys baja su archivo JSON. Guárdalo con ese nombre.", "In console.cloud.google.com: IAM, Service Accounts. Create one, and in Keys download its JSON file. Save it with that name.");
  }
}

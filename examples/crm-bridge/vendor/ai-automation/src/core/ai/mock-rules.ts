import type { Draft, Language } from "./types.ts";

/** If the text contains one of the keywords, it is a vote for `label`. Case and accents are ignored. */
export interface KeywordRule {
  label: string;
  keywords: readonly string[];
  /** Default 1. */
  weight?: number;
}

/** Lead temperature, in English and Spanish. */
export const DEFAULT_RULES: readonly KeywordRule[] = [
  {
    label: "hot",
    weight: 2,
    keywords: [
      "urgent", "urgently", "asap", "as soon as possible", "right away", "immediately", "today", "tomorrow",
      "this week", "ready to buy", "ready to start", "ready to sign", "emergency", "book a call", "call me",
      "urgente", "lo antes posible", "cuanto antes", "de inmediato", "hoy", "mañana mismo", "esta semana",
      "listo para empezar", "lista para empezar", "listo para comprar", "lista para comprar", "emergencia",
      "llamenme", "llámame",
    ],
  },
  {
    label: "warm",
    keywords: [
      "price", "prices", "pricing", "quote", "quotes", "estimate", "how much", "cost", "costs", "interested", "more information",
      "more info", "next month", "available", "demo",
      "precio", "precios", "cotización", "presupuesto", "cuánto cuesta", "cuánto cobran", "costo", "me interesa",
      "interesado", "interesada", "más información", "próximo mes", "disponible", "disponibilidad",
    ],
  },
  {
    label: "cold",
    weight: 2,
    keywords: [
      "just looking", "just browsing", "just curious", "no rush", "not urgent", "not interested", "not ready",
      "no budget", "next year", "maybe later", "someday", "unsubscribe",
      "solo estoy mirando", "solo mirando", "solo curiosidad", "por curiosidad", "sin apuro", "sin prisa",
      "no tengo prisa", "no tengo apuro", "no hay prisa",
      "no es urgente", "no me interesa", "no estoy interesado", "no estoy interesada", "sin presupuesto",
      "próximo año", "tal vez después", "más adelante", "algún día",
    ],
  },
];

/** `{{name}}` is required; `{{name|text}}` uses the text when the context does not have it. */
export type DraftTemplate = Record<Language, Draft>;

export const DEFAULT_TEMPLATES: Readonly<Record<string, DraftTemplate>> = {
  lead_reply: {
    en: {
      subject: "Thanks for reaching out{{#firstName}}, {{firstName}}{{/firstName}}",
      body: "Hi {{firstName|there}},\n\nThanks for contacting {{company}} about {{service|your project}}. {{agent|Our team}} will get back to you shortly. If you want to speed things up, reply with the best time to call you.\n\n{{company}}",
    },
    es: {
      subject: "{{company}}: recibimos tu mensaje",
      body: "Hola {{firstName|y gracias por escribir}},\n\nEn {{company}} recibimos tu mensaje sobre {{service|tu proyecto}}. {{agent|Nuestro equipo}} te responderá en breve. Si quieres avanzar más rápido, responde con el mejor horario para llamarte.\n\n{{company}}",
    },
  },
  lead_reply_after_hours: {
    en: {
      subject: "Got your message{{#firstName}}, {{firstName}}{{/firstName}}",
      body: "Hi {{firstName|there}},\n\nThanks for contacting {{company}} about {{service|your project}}. We are closed right now, so {{agent|our team}} will get back to you{{#opensAt}} from {{opensAt}}{{/opensAt}}.\n\n{{company}}",
    },
    es: {
      subject: "{{company}}: recibimos tu mensaje",
      body: "Hola {{firstName|y gracias por escribir}},\n\nRecibimos tu mensaje sobre {{service|tu proyecto}}. Ahora estamos fuera de horario; {{agent|nuestro equipo}} te responderá en cuanto abramos{{#opensAt}} ({{opensAt}}){{/opensAt}}.\n\n{{company}}",
    },
  },
  reactivation: {
    en: {
      subject: "Still thinking about {{service|your project}}?",
      body: "Hi {{firstName|there}},\n\nA while ago you asked us about {{service|your project}}.{{#angle}} {{angle}}{{/angle}} If it is still on your list, reply and we will pick it up from there.\n\n{{agent|The team}} at {{company}}",
    },
    es: {
      subject: "¿Sigues pensando en {{service|tu proyecto}}?",
      body: "Hola {{firstName|de nuevo}},\n\nHace un tiempo nos preguntaste por {{service|tu proyecto}}.{{#angle}} {{angle}}{{/angle}} Si sigue pendiente, responde y lo retomamos desde ahí.\n\n{{agent|El equipo}} de {{company}}",
    },
  },
  review_reply_positive: {
    en: {
      subject: "Reply to a review",
      body: "Thank you {{firstName|so much}} for your kind words!{{#point}} {{point}}{{/point}} We are glad you chose {{company}}.",
    },
    es: {
      subject: "Respuesta a una reseña",
      body: "¡Muchas gracias{{#firstName}}, {{firstName}},{{/firstName}} por tus palabras!{{#point}} {{point}}{{/point}} Nos alegra que hayas elegido a {{company}}.",
    },
  },
  review_reply_negative: {
    en: {
      subject: "Reply to a review",
      body: "{{firstName|Hello}}, we are sorry your experience was not what you expected.{{#point}} {{point}}{{/point}} Please contact us at {{contact}} so we can make it right. {{company}}",
    },
    es: {
      subject: "Respuesta a una reseña",
      body: "{{firstName|Hola}}, lamentamos que tu experiencia no fuera la que esperabas.{{#point}} {{point}}{{/point}} Escríbenos a {{contact}} para resolverlo. {{company}}",
    },
  },
  invoice_email: {
    en: {
      subject: "Invoice {{number}} from {{company}}",
      body: "Hi {{firstName|there}},\n\nThank you for your business. Attached is invoice {{number}} for {{total}}{{#dueDate}}, due on {{dueDate}}{{/dueDate}}.\n\n{{company}}",
    },
    es: {
      subject: "Factura {{number}} de {{company}}",
      body: "Hola {{firstName|de nuevo}},\n\nGracias por tu confianza. Te enviamos la factura {{number}} por {{total}}{{#dueDate}}, con vencimiento el {{dueDate}}{{/dueDate}}.\n\n{{company}}",
    },
  },
  contract_email: {
    en: {
      subject: "Contract {{number}} from {{company}}",
      body: "Hi {{firstName|there}},\n\nGreat to have you on board. Attached is contract {{number}} for {{total}}. Please read it, sign it and send it back to us.\n\n{{company}}",
    },
    es: {
      subject: "Contrato {{number}} de {{company}}",
      body: "Hola {{firstName|de nuevo}},\n\nQué gusto trabajar contigo. Te enviamos el contrato {{number}} por {{total}}. Revísalo, fírmalo y devuélvenoslo.\n\n{{company}}",
    },
  },
  payment_reminder_friendly: {
    en: {
      subject: "Invoice {{number}} is due soon",
      body: "Hi {{firstName|there}},\n\nJust a friendly heads-up: invoice {{number}} for {{balance}} is due on {{dueDate}}.\n\nThank you!\n{{company}}",
    },
    es: {
      subject: "La factura {{number}} vence pronto",
      body: "Hola {{firstName|de nuevo}},\n\nSolo para recordarte que la factura {{number}} por {{balance}} vence el {{dueDate}}.\n\n¡Gracias!\n{{company}}",
    },
  },
  payment_reminder_neutral: {
    en: {
      subject: "Invoice {{number}} is due",
      body: "Hi {{firstName|there}},\n\nInvoice {{number}} for {{balance}} is due on {{dueDate}}. Could you take care of it?\n\nThank you,\n{{company}}",
    },
    es: {
      subject: "Vence la factura {{number}}",
      body: "Hola {{firstName|de nuevo}},\n\nLa factura {{number}} por {{balance}} vence el {{dueDate}}. ¿Nos ayudas con el pago?\n\nGracias,\n{{company}}",
    },
  },
  payment_reminder_firm: {
    en: {
      subject: "Invoice {{number}} is past due",
      body: "Hi {{firstName|there}},\n\nInvoice {{number}} for {{balance}} was due on {{dueDate}} and we have not received the payment yet. Please send it this week, or tell us if something is wrong.\n\n{{company}}",
    },
    es: {
      subject: "La factura {{number}} está vencida",
      body: "Hola {{firstName|de nuevo}},\n\nLa factura {{number}} por {{balance}} venció el {{dueDate}} y aún no vemos el pago. Te pedimos cubrirlo esta semana, o dinos si hay algún problema.\n\n{{company}}",
    },
  },
  payment_reminder_final: {
    en: {
      subject: "Please pay invoice {{number}}",
      body: "Hi {{firstName|there}},\n\nInvoice {{number}} for {{balance}}, due on {{dueDate}}, is still unpaid. This is our last automatic reminder: please pay it or contact us today so we can agree on a date.\n\n{{company}}",
    },
    es: {
      subject: "Pendiente de pago: factura {{number}}",
      body: "Hola {{firstName|de nuevo}},\n\nLa factura {{number}} por {{balance}}, con vencimiento el {{dueDate}}, sigue sin pagarse. Este es nuestro último recordatorio automático: realiza el pago o escríbenos hoy para acordar una fecha.\n\n{{company}}",
    },
  },
  weekly_summary: {
    en: { body: "{{line1}}\n{{line2}}\n{{line3}}\n{{line4}}\n{{line5}}" },
    es: { body: "{{line1}}\n{{line2}}\n{{line3}}\n{{line4}}\n{{line5}}" },
  },
  weekly_recommendations: {
    en: { body: "{{rec1}}\n{{rec2}}\n{{rec3}}" },
    es: { body: "{{rec1}}\n{{rec2}}\n{{rec3}}" },
  },
  follow_up: {
    en: {
      subject: "Following up on {{service|your request}}",
      body: "Hi {{firstName|there}},\n\nJust checking in about {{service|your request}}.{{#recap}} You told us: \"{{recap}}\"{{/recap}} Would a quick call this week help?\n\n{{agent|The team}} at {{company}}",
    },
    es: {
      subject: "Seguimos pendientes de {{service|tu consulta}}",
      body: "Hola {{firstName|de nuevo}},\n\nTe escribimos para saber cómo vas con {{service|tu consulta}}.{{#recap}} Nos contaste: \"{{recap}}\"{{/recap}} ¿Te ayuda una llamada corta esta semana?\n\n{{agent|El equipo}} de {{company}}",
    },
  },
  follow_up_middle: {
    en: {
      subject: "Any questions about {{service|your request}}?",
      body: "Hi {{firstName|there}},\n\nDo you have any questions about {{service|your request}}?{{#recap}} I kept your note: \"{{recap}}\"{{/recap}} Reply with a good time and I will call you.\n\n{{agent|The team}} at {{company}}",
    },
    es: {
      subject: "¿Dudas sobre {{service|tu consulta}}?",
      body: "Hola {{firstName|de nuevo}},\n\n¿Te quedó alguna duda sobre {{service|tu consulta}}?{{#recap}} Tengo presente lo que nos dijiste: \"{{recap}}\"{{/recap}} Responde con un buen horario y te llamo.\n\n{{agent|El equipo}} de {{company}}",
    },
  },
  follow_up_last: {
    en: {
      subject: "Should I close your request?",
      body: "Hi {{firstName|there}},\n\nThis is my last message about {{service|your request}}, so I don't fill your inbox. If you still want help, just reply and we will pick it up right away.\n\n{{agent|The team}} at {{company}}",
    },
    es: {
      subject: "¿Cerramos tu consulta?",
      body: "Hola {{firstName|de nuevo}},\n\nEste es mi último mensaje sobre {{service|tu consulta}}, para no llenarte la bandeja. Si aún quieres ayuda, responde y lo retomamos enseguida.\n\n{{agent|El equipo}} de {{company}}",
    },
  },
};

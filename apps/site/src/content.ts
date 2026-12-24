/** The words of the page. The problems of the client first; how it is made, after. */
import type { Language } from "@ai-agents/contracts";

interface Card {
  title: string;
  text: string;
}

interface Agent extends Card {
  image: { file: string; alt: string };
  does: string[];
  notYet: string;
  readme: string;
}

export interface Content {
  title: string;
  description: string;
  skip: string;
  banner: string;
  other: { label: string; href: string };
  nav: { problems: string; agents: string; system: string; trust: string };
  hero: { title: string; lead: string; try: string; hire: string };
  chat: {
    business: string;
    role: string;
    notice: string;
    label: string;
    send: string;
    suggestions: string[];
    /** Said with no JavaScript, above a conversation that the agent really had. */
    example: string;
    loading: string;
    failed: string;
    source: string;
    waiting: string;
    handoff: string;
    afterHandoff: string;
    you: string;
    assistant: string;
  };
  problems: { title: string; cards: Card[] };
  agents: { title: string; lead: string; doesTitle: string; notYetTitle: string; more: string; list: Agent[] };
  system: { title: string; lead: string; steps: Card[]; demo: string; proof: string };
  trust: { title: string; cards: (Card & { proof: { label: string; path: string } })[]; numbers: { value: string; label: string }[]; note: string };
  video: { title: string; text: string };
  contact: { title: string; text: string; button: string };
  footer: string;
}

export const CONTENT: Record<Language, Content> = {
  en: {
    title: "AI assistants that answer your customers · Johnny Romo",
    description: "A website chat, a phone receptionist and a document reader that answer from your own documents and call a person when they should. Demonstration projects.",
    skip: "Skip to the content",
    banner: "Demonstration projects: invented company, simulated AI",
    other: { label: "Español", href: "es/" },
    nav: { problems: "Problems", agents: "Assistants", system: "One system", trust: "Why trust it" },
    hero: {
      title: "Your customers ask the same things all day. Let an assistant answer them.",
      lead: "It answers from your own documents, books visits over the phone and types in your invoices. When it does not know, it says so and calls you.",
      try: "Try the chat",
      hire: "Hire me on Upwork",
    },
    chat: {
      business: "Bright Home",
      role: "AI assistant · an invented cleaning company",
      notice: "This is a simulation: a fake model that follows rules, inside your browser. Nothing you write is sent anywhere. In it, today is July 20, 2026.",
      label: "Write as a customer",
      send: "Send",
      suggestions: ["How much is a deep cleaning?", "3 bedrooms", "Do you clean swimming pools?", "I want a quote for a deep cleaning on Friday", "Can I talk to a person?"],
      example: "A conversation of this assistant. With JavaScript you can write your own.",
      loading: "Starting the simulation…",
      failed: "The simulation could not start in this browser. The conversation above is what it answers.",
      source: "Source",
      waiting: "Nothing has been sent. It waits for your yes.",
      handoff: "A person of the team is called. They answer in this same chat.",
      afterHandoff: "In the real system a person would answer now. In this simulation nobody is on the other side: reload to start again.",
      you: "You",
      assistant: "Assistant",
    },
    problems: {
      title: "Sound familiar?",
      cards: [
        { title: "The same twenty questions", text: "Prices, hours, “do you come to my town?”. Somebody stops working to answer, or nobody does until tomorrow." },
        { title: "Calls you cannot take", text: "You are on a job. The call goes to voicemail, and that customer calls the next company." },
        { title: "Invoices typed by hand", text: "Hours of typing, and the mistake shows up after the money left." },
        { title: "A bot that makes things up", text: "A wrong price given to a customer is a price you have to argue about." },
      ],
    },
    agents: {
      title: "Three assistants",
      lead: "Each one can work alone. Each one hands over to a person.",
      doesTitle: "What it does",
      notYetTitle: "Not tried yet",
      more: "Everything it does and does not do",
      list: [
        {
          title: "Website chat",
          text: "Answers from your documents and shows where each answer comes from.",
          image: { file: "support-desktop.png", alt: "The chat on a website gives a price and shows the page of the price list where it is" },
          does: ["English and Spanish", "Says when it does not know, and offers a person", "Sends a request only after the customer says yes"],
          notYet: "A real AI model and real customers. Here the model is a fake that follows rules.",
          readme: "agents/support/README.md",
        },
        {
          title: "Phone receptionist",
          text: "Books, moves and cancels visits while the caller is still on the line.",
          image: { file: "receptionist-booking.png", alt: "A simulated call on the left and the calendar with the new visit on the right" },
          does: ["Says first that it is an AI and that the call is recorded", "Reads everything back before booking", "Passes emergencies to the person on duty"],
          notYet: "A real phone line. Calls are simulated: the connection with Retell or Vapi is not finished.",
          readme: "agents/receptionist/README.md",
        },
        {
          title: "Document reader",
          text: "Turns invoices, orders, forms and contracts into data, and holds what is in doubt.",
          image: { file: "panel-review.png", alt: "A contract next to its fields: a date that can be read two ways waits for a person" },
          does: ["Every value shows where it was read", "Flags totals that do not add up and duplicates", "What passes review goes out once"],
          notYet: "A real AI model and real scans. The documents here are invented.",
          readme: "agents/document-reader/README.md",
        },
      ],
    },
    system: {
      title: "One system, two projects",
      lead: "The assistants talk with your customers. AI-automation does what comes after.",
      steps: [
        { title: "A customer writes or calls", text: "At any hour, on your website or your phone." },
        { title: "The assistant answers", text: "From your documents, or it calls a person." },
        { title: "The request reaches your CRM", text: "Once, scored and assigned to somebody." },
        { title: "AI-automation takes it from there", text: "Its modules follow up, remind and collect. The step tested between both is the lead." },
      ],
      demo: "See the AI-automation demo",
      proof: "The step from the chat to the CRM is tested end to end with a fake CRM",
    },
    trust: {
      title: "Why you can trust it",
      cards: [
        { title: "The AI proposes, the code decides", text: "Prices, permissions and bookings are checked by ordinary code. A trick written to the assistant does not change them.", proof: { label: "Attacks it must resist", path: "docs/security.md" } },
        { title: "No invented prices", text: "A figure that your documents or your calendar did not give is stopped before the customer reads it.", proof: { label: "How answers are checked", path: "docs/knowledge.md" } },
        { title: "Nothing happens twice", text: "A message that arrives again, or a server that restarts, books and sends once.", proof: { label: "Failures made on purpose", path: "apps/server/test/failures.postgres.test.ts" } },
        { title: "Your data is only yours", text: "Each business is separated from the others, also by the database itself.", proof: { label: "The isolation test", path: "packages/storage/test/isolation.test.ts" } },
      ],
      numbers: [
        { value: "32", label: "written attacks, in English and Spanish, run on every change" },
        { value: "0", label: "wrong documents approved without review, on 40 invented ones" },
        { value: "500", label: "simulated customers writing at once, none lost" },
      ],
      note: "Measured with the fake model: these numbers are about the system around the AI, not about how well a real model answers.",
    },
    video: { title: "90 seconds of the whole system", text: "Video:" },
    contact: { title: "Tell me what your customers ask", text: "I will tell you honestly what an assistant can take off your hands, and what it cannot.", button: "Hire me on Upwork" },
    footer: "Portfolio of Johnny Romo. Demonstration projects with invented companies and data: no real customers yet.",
  },
  es: {
    title: "Asistentes de IA que atienden a tus clientes · Johnny Romo",
    description: "Un chat para tu web, un recepcionista telefónico y un lector de documentos que contestan con tus documentos y llaman a una persona cuando toca. Proyectos de demostración.",
    skip: "Ir al contenido",
    banner: "Proyectos de demostración: empresa inventada, IA simulada",
    other: { label: "English", href: "../" },
    nav: { problems: "Problemas", agents: "Asistentes", system: "Un sistema", trust: "Por qué fiarte" },
    hero: {
      title: "Tus clientes preguntan lo mismo todo el día. Que les conteste un asistente.",
      lead: "Contesta con tus propios documentos, agenda visitas por teléfono y pasa a datos tus facturas. Cuando no sabe algo, lo dice y te llama.",
      try: "Probar el chat",
      hire: "Contrátame en Upwork",
    },
    chat: {
      business: "Bright Home",
      role: "Asistente de IA · una empresa de limpieza inventada",
      notice: "Esto es una simulación: un modelo falso que sigue reglas, dentro de tu navegador. Nada de lo que escribas se envía. En ella, hoy es 20 de julio de 2026.",
      label: "Escribe como un cliente",
      send: "Enviar",
      suggestions: ["¿Cuánto cuesta una limpieza profunda?", "3 habitaciones", "¿Limpian piscinas?", "Quiero una cotización para una limpieza profunda el viernes", "¿Puedo hablar con una persona?"],
      example: "Una conversación de este asistente. Con JavaScript puedes escribir la tuya.",
      loading: "Arrancando la simulación…",
      failed: "La simulación no pudo arrancar en este navegador. La conversación de arriba es lo que contesta.",
      source: "Fuente",
      waiting: "Todavía no se ha enviado nada. Espera tu sí.",
      handoff: "Se llama a una persona del equipo. Contesta en este mismo chat.",
      afterHandoff: "En el sistema real ahora contestaría una persona. En esta simulación no hay nadie al otro lado: recarga para empezar de nuevo.",
      you: "Tú",
      assistant: "Asistente",
    },
    problems: {
      title: "¿Te suena?",
      cards: [
        { title: "Las mismas veinte preguntas", text: "Precios, horarios, «¿llegan a mi pueblo?». Alguien deja su trabajo para contestar, o nadie contesta hasta mañana." },
        { title: "Llamadas que no puedes atender", text: "Estás en un trabajo. La llamada va al buzón, y ese cliente llama a la siguiente empresa." },
        { title: "Facturas pasadas a mano", text: "Horas tecleando, y el error aparece cuando el dinero ya salió." },
        { title: "Un bot que inventa", text: "Un precio mal dado a un cliente es un precio que hay que discutir." },
      ],
    },
    agents: {
      title: "Tres asistentes",
      lead: "Cada uno puede trabajar solo. Todos pasan a una persona.",
      doesTitle: "Qué hace",
      notYetTitle: "Todavía sin probar",
      more: "Todo lo que hace y lo que no (en inglés y español)",
      list: [
        {
          title: "Chat para tu web",
          text: "Contesta con tus documentos y enseña de dónde sale cada respuesta.",
          image: { file: "support-desktop.png", alt: "El chat de una web da un precio y enseña la página de la lista de precios donde está (captura en inglés)" },
          does: ["En español e inglés", "Dice cuando no sabe, y ofrece una persona", "Envía una solicitud solo después del sí del cliente"],
          notYet: "Un modelo de IA real y clientes reales. Aquí el modelo es uno falso que sigue reglas.",
          readme: "agents/support/README.es.md",
        },
        {
          title: "Recepcionista telefónico",
          text: "Agenda, mueve y cancela visitas con el cliente todavía en la línea.",
          image: { file: "receptionist-booking.png", alt: "A la izquierda una llamada simulada y a la derecha el calendario con la visita nueva (captura en inglés)" },
          does: ["Primero dice que es una IA y que la llamada se graba", "Repite todo antes de agendar", "Pasa las urgencias a quien está de guardia"],
          notYet: "Una línea telefónica real. Las llamadas son simuladas: la conexión con Retell o Vapi no está terminada.",
          readme: "agents/receptionist/README.es.md",
        },
        {
          title: "Lector de documentos",
          text: "Convierte facturas, pedidos, formularios y contratos en datos, y frena lo que tiene dudas.",
          image: { file: "panel-review.png", alt: "Un contrato junto a sus campos: una fecha que se puede leer de dos formas espera a una persona (captura en inglés)" },
          does: ["Cada dato muestra de dónde se leyó", "Avisa de totales que no cuadran y de duplicados", "Lo aprobado sale una sola vez"],
          notYet: "Un modelo de IA real y escaneos reales. Los documentos de aquí son inventados.",
          readme: "agents/document-reader/README.es.md",
        },
      ],
    },
    system: {
      title: "Un sistema, dos proyectos",
      lead: "Los asistentes hablan con tus clientes. AI-automation hace lo que viene después.",
      steps: [
        { title: "Un cliente escribe o llama", text: "A cualquier hora, en tu web o por teléfono." },
        { title: "El asistente contesta", text: "Con tus documentos, o llama a una persona." },
        { title: "La solicitud llega a tu CRM", text: "Una sola vez, puntuada y asignada a alguien." },
        { title: "AI-automation sigue desde ahí", text: "Sus módulos dan seguimiento, recuerdan y cobran. El paso probado entre los dos es el prospecto." },
      ],
      demo: "Ver la demo de AI-automation",
      proof: "El paso del chat al CRM está probado de punta a punta con un CRM falso",
    },
    trust: {
      title: "Por qué puedes fiarte",
      cards: [
        { title: "La IA propone, el código decide", text: "Precios, permisos y reservas los comprueba código normal. Un truco escrito al asistente no los cambia.", proof: { label: "Ataques que debe resistir", path: "docs/security.md" } },
        { title: "Sin precios inventados", text: "Una cifra que no dieron tus documentos ni tu calendario se frena antes de que el cliente la lea.", proof: { label: "Cómo se comprueban las respuestas", path: "docs/knowledge.md" } },
        { title: "Nada pasa dos veces", text: "Un mensaje que llega repetido, o un servidor que se reinicia, agenda y envía una vez.", proof: { label: "Fallos provocados a propósito", path: "apps/server/test/failures.postgres.test.ts" } },
        { title: "Tus datos son solo tuyos", text: "Cada negocio está separado de los demás, también por la propia base de datos.", proof: { label: "El test de aislamiento", path: "packages/storage/test/isolation.test.ts" } },
      ],
      numbers: [
        { value: "32", label: "ataques escritos, en español e inglés, que corren con cada cambio" },
        { value: "0", label: "documentos malos aprobados sin revisión, sobre 40 inventados" },
        { value: "500", label: "clientes simulados escribiendo a la vez, ninguno perdido" },
      ],
      note: "Medido con el modelo falso: estos números hablan del sistema que rodea a la IA, no de lo bien que contesta un modelo real.",
    },
    video: { title: "El sistema completo en 90 segundos", text: "Video:" },
    contact: { title: "Cuéntame qué te preguntan tus clientes", text: "Te diré con franqueza qué puede quitarte de encima un asistente, y qué no.", button: "Contrátame en Upwork" },
    footer: "Portafolio de Johnny Romo. Proyectos de demostración con empresas y datos inventados: todavía sin clientes reales.",
  },
};

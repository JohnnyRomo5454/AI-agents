import { AREAS, HOUSE, PRICES, TAGS, TEXTS, type Language } from "./content.ts";
import { house } from "./house.ts";

export interface Chat {
  /** Where the widget and its server are. */
  server: string;
  key: string;
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const dollars = (usd: number): string => `$${usd}`;

/** The one line that a business adds to its website. */
export const snippet = ({ server, key }: Chat, language: Language): string => {
  const { title, suggestions } = TEXTS[language].chat;
  return `<script src="${server}/widget.js" data-key="${escape(key)}" data-title="${title}" data-color="#17408b" data-logo="/logo.svg" data-suggestions="${escape(suggestions.join("|"))}" defer></script>`;
};

export function page(language: Language, chat: Chat): string {
  const t = TEXTS[language];
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title}</title>
<meta name="description" content="${escape(t.description)}">
<link rel="icon" href="/logo.svg" type="image/svg+xml">
<link rel="preload" href="/figtree.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
<script src="/site.js" defer></script>
${snippet(chat, language)}
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
<header class="top">
  <a class="brand" href="${language === "en" ? "/" : "/es/"}"><img src="/logo.svg" alt="" width="36" height="36">Bright Home</a>
  <nav>
    <a href="#prices">${t.nav.prices}</a>
    <a href="#promises">${t.nav.promises}</a>
    <a href="#areas">${t.nav.areas}</a>
    <a href="#contact">${t.nav.contact}</a>
  </nav>
  <a class="language" href="${t.other.href}" lang="${t.other.language}" hreflang="${t.other.language}">${t.other.label}</a>
</header>

<main id="main">
  <div class="first">
    <div class="pitch">
      <h1>${t.headline}</h1>
      <p>${t.lead}</p>
      <div class="actions">
        <button type="button" class="main" data-ask="">${t.ask}</button>
        <a href="#prices">${t.see}</a>
      </div>
    </div>
    <div class="picture">
      ${house(escape(t.houseLabel))}
      ${TAGS.map((code) => {
        const { usd, label, question } = HOUSE[code];
        return `<button type="button" class="tag ${code.toLowerCase()}" data-ask="${escape(question[language])}">${label[language]} <b>${dollars(usd)}</b></button>`;
      }).join("\n      ")}
      <p class="hint">${t.houseHint}</p>
    </div>
  </div>

  <section id="prices" class="band">
    <h2>${t.pricesTitle}</h2>
    <p class="lead">${t.pricesLead}</p>
    <div class="lists">
      ${PRICES.map(
        ({ title, note, prices }) => `<div>
        <h3>${title[language]}</h3>
        <p>${note[language]}</p>
        <dl>${prices.map(({ name, usd, per }) => `<div><dt>${name[language]}</dt><dd>${dollars(usd)}${per === undefined ? "" : ` <small>${per[language]}</small>`}</dd></div>`).join("")}</dl>
      </div>`,
      ).join("\n      ")}
    </div>
  </section>

  <section id="promises" class="band">
    <h2>${t.promisesTitle}</h2>
    <ul>${t.promises.map(([figure, text]) => `<li><strong>${figure}</strong><p>${text}</p></li>`).join("")}</ul>
  </section>

  <section id="areas" class="band">
    <div>
      <h2>${t.areasTitle}</h2>
      <p class="lead">${t.areasLead}</p>
    </div>
    <ul>${AREAS.map(({ name, fee, days }) => `<li><b>${name}</b><span>${days[language]}</span><strong>${fee === 0 ? t.free : dollars(fee)}</strong></li>`).join("")}</ul>
  </section>
</main>

<footer id="contact" class="band">
  <div>
    <h2>${t.contactTitle}</h2>
    <p class="lead">${t.contactLead}</p>
    <button type="button" class="main" data-ask="">${t.ask}</button>
  </div>
  <dl>
    ${t.hours.map(([day, hours]) => `<div><dt>${day}</dt><dd>${hours}</dd></div>`).join("")}
    <div><dt>${t.office}</dt><dd>555-0100</dd></div>
    <div><dt>${t.leak}</dt><dd>555-0142</dd></div>
  </dl>
  <p class="invented">${t.invented}</p>
</footer>
</body>
</html>`;
}

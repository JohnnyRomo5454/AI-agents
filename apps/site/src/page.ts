/** Writes the HTML of the page in one language. Everything is readable without JavaScript. */
import type { Language } from "@ai-agents/contracts";
import { CONTENT, type Content } from "./content.ts";
import { LINKS } from "./links.ts";

export interface SampleLine {
  from: "customer" | "agent";
  text: string;
  sources: string[];
}

export interface ImageSize {
  width: number;
  height: number;
}

const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const bubble = ({ from, text, sources }: SampleLine, content: Content): string =>
  `<li class="bubble ${from}"><span class="who">${from === "agent" ? content.chat.assistant : content.chat.you}</span><p>${escape(text)}</p>${sources
    .map((source) => `<span class="source">${content.chat.source}: ${escape(source)}</span>`)
    .join("")}</li>`;

/** An address that is still to be filled is shown as it is, and is not a link that leads nowhere. */
const contactButton = (label: string): string => (LINKS.upwork.startsWith("http") ? `<a class="button" href="${LINKS.upwork}">${label}</a>` : `<span class="button pending">${label}: ${LINKS.upwork}</span>`);

const video = (): string => (LINKS.video.startsWith("http") ? `<a href="${LINKS.video}">${LINKS.video}</a>` : `<span class="pending">${LINKS.video}</span>`);

export function renderPage(language: Language, sample: SampleLine[], images: Record<string, ImageSize>): string {
  const content = CONTENT[language];
  const root = language === "en" ? "" : "../";
  const { hero, chat, problems, agents, system, trust, contact } = content;
  const file = (path: string): string => `${LINKS.repo}/blob/main/${path}`;

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(content.title)}</title>
<meta name="description" content="${escape(content.description)}">
<meta property="og:title" content="${escape(content.title)}">
<meta property="og:description" content="${escape(content.description)}">
<meta property="og:type" content="website">
<link rel="canonical" href="${LINKS.site}${language === "es" ? "es/" : ""}">
<link rel="alternate" hreflang="en" href="${LINKS.site}">
<link rel="alternate" hreflang="es" href="${LINKS.site}es/">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%232440F0'/%3E%3Cpath d='M0 16h20' stroke='white' stroke-width='6'/%3E%3Ccircle cx='21' cy='16' r='6' fill='%23FF7A59'/%3E%3C/svg%3E">
<link rel="preload" href="${root}assets/bricolage-grotesque.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${root}assets/hanken-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}assets/style.css">
</head>
<body>
<a class="skip" href="#main">${content.skip}</a>
<header class="top">
  <p class="banner">${content.banner}</p>
  <div class="wrap bar">
    <a class="brand" href="#main">Johnny Romo</a>
    <nav>${(Object.keys(content.nav) as (keyof Content["nav"])[]).map((key) => `<a href="#${key}">${content.nav[key]}</a>`).join("")}</nav>
    <a class="language" href="${content.other.href}" lang="${language === "en" ? "es" : "en"}">${content.other.label}</a>
  </div>
</header>
<main id="main">
<section class="hero">
  <div class="wrap split">
    <div class="pitch">
      <h1>${hero.title}</h1>
      <p class="lead">${hero.lead}</p>
      <p class="actions"><a class="button light" href="#chat">${hero.try}</a> ${contactButton(hero.hire)}</p>
    </div>
    <div class="phone" id="chat">
      <div class="phone-head"><strong>${chat.business}</strong><span>${chat.role}</span></div>
      <p class="notice">${chat.notice}</p>
      <ul class="messages" aria-live="polite" aria-label="${chat.business}" tabindex="0">${sample.map((line) => bubble(line, content)).join("")}</ul>
      <noscript><p class="notice">${chat.example}</p></noscript>
      <div class="suggestions" hidden></div>
      <form class="composer" hidden>
        <label class="visually-hidden" for="say">${chat.label}</label>
        <input id="say" name="say" autocomplete="off" maxlength="500" placeholder="${chat.label}">
        <button type="submit">${chat.send}</button>
      </form>
    </div>
  </div>
</section>
<section id="problems" class="wrap">
  <h2>${problems.title}</h2>
  <ul class="grid four">${problems.cards.map(({ title, text }) => `<li class="card"><h3>${title}</h3><p>${text}</p></li>`).join("")}</ul>
</section>
<section id="agents" class="band">
  <div class="wrap">
    <h2>${agents.title}</h2>
    <p class="intro">${agents.lead}</p>
    ${agents.list
      .map(
        (agent) => `<article class="assistant">
      <img src="${root}assets/${agent.image.file}" alt="${escape(agent.image.alt)}" loading="lazy" decoding="async" width="${images[agent.image.file]?.width ?? 0}" height="${images[agent.image.file]?.height ?? 0}">
      <div>
        <h3>${agent.title}</h3>
        <p>${agent.text}</p>
        <h4>${agents.doesTitle}</h4>
        <ul class="ticks">${agent.does.map((line) => `<li>${line}</li>`).join("")}</ul>
        <p class="not-yet"><strong>${agents.notYetTitle}:</strong> ${agent.notYet}</p>
        <p><a href="${file(agent.readme)}">${agents.more}<span class="visually-hidden">: ${agent.title}</span></a></p>
      </div>
    </article>`,
      )
      .join("")}
  </div>
</section>
<section id="system" class="wrap">
  <h2>${system.title}</h2>
  <p class="intro">${system.lead}</p>
  <ol class="steps">${system.steps.map(({ title, text }) => `<li><h3>${title}</h3><p>${text}</p></li>`).join("")}</ol>
  <p class="actions"><a class="button" href="${LINKS.automationDemo}${language === "es" ? "#es" : ""}">${system.demo}</a> <a class="plain" href="${file("examples/crm-bridge/test/joint.test.ts")}">${system.proof}</a></p>
</section>
<section id="trust" class="band">
  <div class="wrap">
    <h2>${trust.title}</h2>
    <ul class="grid four">${trust.cards.map(({ title, text, proof }) => `<li class="card"><h3>${title}</h3><p>${text}</p><a href="${file(proof.path)}">${proof.label}</a></li>`).join("")}</ul>
    <ul class="numbers">${trust.numbers.map(({ value, label }) => `<li><strong>${value}</strong><span>${label}</span></li>`).join("")}</ul>
    <p class="intro">${trust.note}</p>
  </div>
</section>
<section class="wrap video">
  <h2>${content.video.title}</h2>
  <p>${content.video.text} ${video()}</p>
</section>
<section id="contact" class="cta">
  <div class="wrap">
    <h2>${contact.title}</h2>
    <p>${contact.text}</p>
    <p class="actions">${contactButton(contact.button)}</p>
  </div>
</section>
</main>
<footer class="wrap">
  <p>${content.footer}</p>
  <p><a href="${LINKS.repo}">AI-agents</a> · <a href="${LINKS.automation}">AI-automation</a></p>
</footer>
<script type="module" src="${root}assets/chat.js"></script>
</body>
</html>
`;
}

/** One page with everything inside: it opens without a server, and asks nothing to the network. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { RecordedCall, ShownMoment } from "./calls.ts";
import { explain } from "./explain.ts";

const asset = (name: string): Promise<string> => readFile(new URL(`./public/${name}`, import.meta.url), "utf8");
const FONT = "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2";

/** What each request was, in words. */
const ASKED: Record<string, string> = {
  search_knowledge: "Searches the documents",
  find_times: "Looks at the calendar",
  book_visit: "Asks to book",
  check_visit: "Looks for their visit",
  change_visit: "Asks to move the visit",
  cancel_visit: "Asks to cancel the visit",
  confirm_action: "They said yes",
  take_message: "Leaves a message",
  request_human: "Asks for a person",
  report_emergency: "Reports an emergency",
  end_call: "Ends the call",
};

/** Only what the page shows: the rest stays out of it. */
const shown = (moment: ShownMoment): object =>
  moment.type === "reply" ? { type: "reply", atSeconds: moment.atSeconds, asked: ASKED[moment.tool] ?? moment.tool, explained: explain(moment), ...(moment.calendar === undefined ? {} : { calendar: moment.calendar }) } : moment;

export async function pageOf(calls: readonly RecordedCall[]): Promise<string> {
  const [style, script, font] = await Promise.all([asset("page.css"), asset("page.js"), readFile(fileURLToPath(import.meta.resolve(FONT)), "base64")]);
  // "</script>" in the words of a caller would end the block.
  const data = JSON.stringify(calls.map((call) => ({ ...call, moments: call.moments.map(shown) }))).replaceAll("<", "\\u003c");
  const hash = createHash("sha256").update(script).digest("base64");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; font-src data:; img-src data:">
<link rel="icon" href="data:,">
<title>The receptionist of Bright Home</title>
<style>@font-face { font-family: Figtree; src: url(data:font/woff2;base64,${font}) format("woff2"); font-weight: 300 900; }
${style}</style>
</head>
<body>
<header class="edge">
  <h1>The receptionist of Bright Home</h1>
  <p class="aside">An invented company, scripted callers and a mock model. The tools, the calendar and the records are real code.</p>
</header>
<nav class="calls edge" id="list" aria-label="Calls"></nav>
<main class="edge">
  <section class="panel call" aria-labelledby="title">
    <div class="about"><h2 id="title"></h2><p id="what"></p></div>
    <div class="status"><span class="light"></span><span id="line"></span><output id="clock"></output></div>
    <div class="talk" id="talk" role="log" aria-label="What is said" tabindex="0"></div>
    <div class="controls">
      <button type="button" class="play" id="play"></button>
      <button type="button" id="voice"></button>
      <button type="button" id="speed"></button>
      <button type="button" id="all">Show it all</button>
    </div>
  </section>
  <div class="right">
    <section class="panel calendar" aria-labelledby="calendar-title">
      <div class="head"><h2 id="calendar-title">Calendar</h2><p id="when"></p></div>
      <div class="week" id="week"></div>
    </section>
    <section class="panel code" aria-labelledby="code-title">
      <h2 id="code-title">What the code does</h2>
      <div class="scroll" id="code" tabindex="0" role="group" aria-label="What the code does">
      <p class="empty" id="no-steps">Each request of the model shows here, with what the code allowed.</p>
      <ol class="steps" id="steps"></ol>
      <div class="record" id="record" hidden>
        <h3>What the team finds after the call</h3>
        <p id="outcome"></p><p class="next" id="follow"></p><p id="lead"></p>
      </div>
      </div>
    </section>
  </div>
</main>
<script type="application/json" id="calls">${data}</script>
<script>${script}</script>
</body>
</html>
`;
}

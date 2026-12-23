/* Shows calls that already happened, at the speed at which they happened. Every text enters as text, never as HTML. */
const calls = JSON.parse(document.getElementById("calls").textContent);
const $ = (id) => document.getElementById(id);
const element = (tag, className, ...children) => {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...children);
  return made;
};
const canSpeak = "speechSynthesis" in window;
const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const [FIRST_HOUR, LAST_HOUR] = [8, 20];
const SPEEDS = [1, 2, 4];

const state = { call: calls[0], next: 0, isPlaying: false, speed: 1, voice: false, run: 0, shown: [] };
const clock = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// ---- the calendar

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
function drawCalendar(visits, changed = new Set()) {
  const { week, startedAt, language } = state.call;
  const grid = $("week");
  grid.replaceChildren(element("span"));
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", timeZone: "UTC" });
  for (const day of week) grid.append(element("div", `day${day === startedAt.date ? " today" : ""}`, name.format(new Date(`${day}T12:00:00Z`)).replace(/^(\d+) (\w+)$/, "$2 $1")));
  const hours = element("div", "hours");
  const height = (LAST_HOUR - FIRST_HOUR) * 60;
  for (let hour = FIRST_HOUR + 2; hour < LAST_HOUR; hour += 2) {
    const label = element("span", "", String(hour));
    label.style.top = `${((hour - FIRST_HOUR) * 6000) / height}%`;
    hours.append(label);
  }
  grid.append(hours);
  const known = new Set(state.call.before.map(({ id }) => id));
  for (const day of week) {
    const column = element("div", "column");
    for (const visit of visits.filter(({ date }) => date === day)) {
      const isMine = !known.has(visit.id) || visit.customer.startsWith(state.call.caller);
      const box = element("div", `visit${isMine && !visit.customer.startsWith("Peter") ? " mine" : ""}${visit.isCancelled ? " gone" : ""}${changed.has(visit.id) ? " new" : ""}${minutes(visit.to) - minutes(visit.from) <= 60 ? " short" : ""}`, element("b", "", visit.from), element("span", "", visit.customer), element("span", "", visit.service));
      box.title = `${visit.service}, ${visit.customer}, ${visit.from} to ${visit.to}`;
      box.style.top = `${((minutes(visit.from) - FIRST_HOUR * 60) * 100) / height}%`;
      box.style.height = `${((minutes(visit.to) - minutes(visit.from)) * 100) / height}%`;
      column.append(box);
    }
    grid.append(column);
  }
  grid.lang = language;
}
function changeCalendar(visits) {
  const before = new Map(state.shown.map((visit) => [visit.id, JSON.stringify(visit)]));
  drawCalendar(visits, new Set(visits.filter((visit) => before.get(visit.id) !== JSON.stringify(visit)).map(({ id }) => id)));
  state.shown = visits;
}

// ---- the call

const toEnd = (list) => { list.scrollTop = list.scrollHeight; };
function addStep(moment, kind, title, result) {
  $("no-steps").hidden = true;
  const line = element("div", "", element("strong", "", title), element("span", "result", result));
  $("steps").append(element("li", kind, element("time", "", clock(moment.atSeconds)), line));
  toEnd($("code"));
}
const addEvent = (text) => { $("talk").append(element("p", "event", text)); toEnd($("talk")); };

/** Resolves when it was said, or when somebody pressed something else. */
function wait(ms, run) {
  return new Promise((resolve) => {
    const until = performance.now() + ms / state.speed;
    const look = () => (run !== state.run || performance.now() >= until ? resolve() : setTimeout(look, 40));
    look();
  });
}
function speak(text, isAgent) {
  return new Promise((resolve) => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = state.call.language === "es" ? "es-US" : "en-US";
    const voices = speechSynthesis.getVoices().filter(({ lang }) => lang.startsWith(state.call.language));
    // Two people: two voices when there are, and another tone when there is only one.
    const voice = voices[isAgent ? 0 : 1] ?? voices[0];
    if (voice) words.voice = voice;
    words.pitch = isAgent ? 1.05 : 0.8;
    words.rate = Math.min(2, state.speed);
    words.onend = words.onerror = () => resolve();
    speechSynthesis.speak(words);
    // Some browsers say that they speak and have no voice.
    setTimeout(resolve, 4000 + text.length * 120);
  });
}

async function say(moment, isAgent, run) {
  const words = moment.text.split(" ").map((word) => element("span", isCalm || state.speed === Infinity ? "" : "waiting", `${word} `));
  const bubble = element("div", isAgent ? "agent" : "caller", element("span", "who", isAgent ? "AI receptionist" : state.call.caller), element("span", "words", ...words, ...(moment.wasCut ? ["—"] : [])));
  bubble.lang = state.call.language;
  if (moment.heardAs) bubble.append(element("span", "heard", `Heard as “${moment.heardAs}”`));
  $("talk").append(bubble);
  toEnd($("talk"));
  const spoken = state.voice && state.speed !== Infinity ? speak(moment.text, isAgent) : undefined;
  for (const word of words) {
    if (run === state.run) await wait((moment.seconds * 1000) / words.length, run);
    word.className = "";
    if (run === state.run) $("clock").textContent = clock(moment.atSeconds + (moment.seconds * (words.indexOf(word) + 1)) / words.length);
  }
  if (spoken) await Promise.race([spoken, new Promise((resolve) => { const look = () => (run !== state.run ? resolve() : setTimeout(look, 60)); look(); })]);
}

async function show(moment, run) {
  $("clock").textContent = clock(moment.atSeconds);
  if (moment.type === "started") $("line").textContent = "In a call";
  if (moment.type === "agent") await say(moment, true, run);
  if (moment.type === "caller") await say(moment, false, run);
  if (moment.type === "silence") { addEvent(`Silence, ${moment.seconds} seconds`); await wait(moment.seconds * 1000, run); }
  if (moment.type === "meanwhile") { addEvent(moment.note); await wait(1600, run); }
  if (moment.type === "reply") { addStep(moment, moment.explained.kind, moment.asked, moment.explained.text); await wait(700, run); }
  if (moment.calendar) changeCalendar(moment.calendar);
  if (moment.type === "ended") {
    addEvent(moment.endedBy === "transfer" ? "The call goes to a person" : moment.endedBy === "agent" ? "The receptionist hangs up" : `${state.call.caller} hangs up`);
    finish();
  }
}

function finish() {
  const { report, lead } = state.call;
  document.body.classList.remove("on");
  $("line").textContent = "The call ended";
  $("outcome").textContent = report.done.length > 0 ? report.done.join(" ") : report.result === "emergency" ? "They reported an emergency." : "Nothing was done.";
  $("follow").textContent = report.nextSteps.join(" ");
  $("follow").hidden = report.nextSteps.length === 0;
  $("lead").textContent = lead ? `In the CRM: ${lead.name || "unknown name"}, ${lead.phone}` : "";
  $("record").hidden = false;
  toEnd($("code"));
}

async function play() {
  const run = ++state.run;
  state.isPlaying = true;
  document.body.classList.add("on");
  drawControls();
  while (run === state.run && state.next < state.call.moments.length) {
    const moment = state.call.moments[state.next++];
    await show(moment, run);
    if (run === state.run && (moment.type === "agent" || moment.type === "caller")) await wait(450, run);
  }
  if (run !== state.run) return;
  state.isPlaying = false;
  drawControls();
}
function stop() {
  state.run++;
  state.isPlaying = false;
  if (canSpeak) speechSynthesis.cancel();
  drawControls();
}
function choose(call) {
  stop();
  Object.assign(state, { call, next: 0, shown: call.before });
  document.body.classList.remove("on");
  $("title").textContent = call.title;
  $("title").lang = $("what").lang = call.language;
  $("what").textContent = call.what;
  $("when").textContent = `Today is ${new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${call.startedAt.date}T12:00:00Z`))}, ${call.startedAt.time}`;
  $("line").textContent = "Ready";
  $("clock").textContent = "00:00";
  $("talk").replaceChildren();
  $("steps").replaceChildren();
  $("no-steps").hidden = false;
  $("record").hidden = true;
  drawCalendar(call.before);
  for (const button of $("list").children) {
    const isChosen = button.dataset.id === call.id;
    button.setAttribute("aria-pressed", String(isChosen));
    if (isChosen) $("list").scrollLeft = button.offsetLeft - $("list").offsetLeft - 20;
  }
  drawControls();
}
function drawControls() {
  const isOver = state.next >= state.call.moments.length;
  $("play").textContent = state.isPlaying ? "Pause" : isOver ? "Play again" : state.next === 0 ? "Play" : "Continue";
  $("all").disabled = isOver;
  $("speed").textContent = `Speed ${state.speed}×`;
  $("voice").setAttribute("aria-pressed", String(state.voice));
  $("voice").textContent = state.voice ? "Voice on" : "Voice off";
}

for (const call of calls) {
  const button = element("button", "", call.title);
  button.type = "button";
  button.dataset.id = call.id;
  button.lang = call.language;
  button.addEventListener("click", () => { choose(call); void play(); });
  $("list").append(button);
}
$("play").addEventListener("click", () => {
  if (state.isPlaying) return stop();
  if (state.next >= state.call.moments.length) choose(state.call);
  void play();
});
$("all").addEventListener("click", async () => {
  stop();
  const speed = state.speed;
  state.speed = Infinity;
  for (const run = state.run; run === state.run && state.next < state.call.moments.length; ) await show(state.call.moments[state.next++], run);
  state.speed = speed;
  drawControls();
});
$("speed").addEventListener("click", () => { state.speed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length]; drawControls(); });
$("voice").addEventListener("click", () => {
  state.voice = !state.voice;
  if (!state.voice) speechSynthesis.cancel();
  drawControls();
});
$("voice").hidden = !canSpeak;
// The voices arrive later in some browsers.
if (canSpeak) speechSynthesis.getVoices();
const asked = calls.find(({ id }) => `#${id}` === location.hash);
choose(asked ?? calls[0]);
document.documentElement.dataset.ready = "yes";

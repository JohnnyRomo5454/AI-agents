/**
 * Inside a shadow root, so the page cannot change them and they do not change the page. The host is the only element
 * that the page can reach: that is why everything about it is `!important`, which here wins over the page.
 */
export const STYLES = `
:host {
  all: initial !important;
  position: fixed !important;
  inset: auto !important;
  z-index: 2147483000 !important;
  display: block !important;
  width: 0 !important;
  height: 0 !important;
  overflow: visible !important;
  color-scheme: light dark !important;
}
@media print { :host { display: none !important; } }

*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
button, textarea { font: inherit; color: inherit; background: none; border: 0; border-radius: 0; letter-spacing: inherit; }
button { cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
button:disabled { cursor: default; }
ul, ol { list-style: none; }
svg { display: block; flex: none; }

.root {
  --surface: #ffffff; --raised: #f3f5f6; --line: #dde2e5; --ink: #171d22; --soft: #56626b; --danger: #b3261e;
  --shadow: 0 1px 2px rgb(15 25 35 / .08), 0 12px 40px rgb(15 25 35 / .18);
  font: 400 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif;
  color: var(--ink);
  text-align: start;
  -webkit-text-size-adjust: 100%;
}
.root.dark {
  --surface: #14181d; --raised: #20262d; --line: #333c45; --ink: #eceff1; --soft: #a3afb8; --danger: #ffb4ab;
  --shadow: 0 1px 2px rgb(0 0 0 / .4), 0 12px 40px rgb(0 0 0 / .5);
  color-scheme: dark;
}
:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* ---- the button on the page */
.launcher {
  position: fixed; bottom: calc(20px + env(safe-area-inset-bottom)); inset-inline-end: 20px;
  width: 58px; height: 58px; border-radius: 50%;
  display: grid; place-items: center;
  background: var(--accent); color: var(--on-accent); box-shadow: var(--shadow);
  transition: transform .16s ease;
}
.launcher:hover { transform: translateY(-2px); }
.launcher:focus-visible { outline: 3px solid var(--on-accent); outline-offset: -6px; }
.left .launcher { inset-inline: 20px auto; }
.count {
  position: absolute; top: -3px; inset-inline-end: -3px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px;
  background: #b3261e; color: #fff; font-size: 12px; font-weight: 600; line-height: 22px; text-align: center;
}

/* ---- the panel */
.panel {
  position: fixed; bottom: calc(92px + env(safe-area-inset-bottom)); inset-inline-end: 20px;
  width: min(392px, calc(100vw - 40px)); height: min(640px, calc(100vh - 116px)); height: min(640px, calc(100dvh - 116px));
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--surface); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow);
  animation: rise .2s cubic-bezier(.2, .8, .3, 1);
}
.left .panel { inset-inline: 20px auto; }
@keyframes rise { from { opacity: 0; transform: translateY(12px); } }

.head { display: flex; align-items: center; gap: 12px; padding: 14px 10px 14px 16px; border-bottom: 1px solid var(--line); }
.logo { width: 38px; height: 38px; border-radius: 10px; object-fit: cover; flex: none; }
.initial { display: grid; place-items: center; background: var(--accent); color: var(--on-accent); font-weight: 650; font-size: 17px; }
.who { flex: 1; min-width: 0; }
.name { font-size: 15.5px; font-weight: 650; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sub { display: flex; align-items: center; gap: 6px; font-size: 13px; line-height: 1.35; color: var(--soft); }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #2e9e62; flex: none; }
.dot.away { background: #c98a12; }
.dot.off { background: #8a959d; }
.icon { width: 44px; height: 44px; border-radius: 10px; display: grid; place-items: center; color: var(--soft); flex: none; }
.icon:hover { background: var(--raised); color: var(--ink); }

.banner { padding: 9px 16px; font-size: 13px; line-height: 1.4; background: var(--raised); border-bottom: 1px solid var(--line); }
.banner.person { background: color-mix(in srgb, var(--accent-text) 12%, var(--surface)); }

.scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 18px 16px 10px; }
.scroll:focus-visible { outline-offset: -3px; }
.list, .extra { display: flex; flex-direction: column; gap: 14px; }
.extra:not(:empty) { margin-top: 14px; }
.row { display: flex; flex-direction: column; align-items: flex-start; max-width: 100%; }
.row.mine { align-items: flex-end; }
.author { margin-bottom: 4px; font-size: 12.5px; font-weight: 600; color: var(--soft); }
.text { max-width: 100%; overflow-wrap: anywhere; }
.mine .text { max-width: 86%; padding: 9px 13px; border-radius: 14px 14px 4px 14px; background: var(--accent); color: var(--on-accent); white-space: pre-wrap; }
.staff .text { padding: 10px 13px; border-radius: 4px 14px 14px 14px; background: var(--raised); }
.pending .text { opacity: .72; }
.failed .text { opacity: 1; background: none; color: var(--ink); box-shadow: inset 0 0 0 1.5px var(--danger); }
.problem { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 0 8px; margin-top: 2px; font-size: 13px; color: var(--danger); }
.link { min-height: 32px; padding: 0 2px; font-weight: 600; color: var(--accent-text); text-decoration: underline; text-underline-offset: 3px; }

/* ---- what the agent writes */
.rich > * + * { margin-top: 9px; }
.rich .title { font-weight: 650; }
.rich ul, .rich ol { padding-inline-start: 22px; }
.rich ul { list-style: disc; }
.rich ol { list-style: decimal; }
.rich li + li { margin-top: 4px; }
.rich a { color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; }
.rich code { font: .9em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--raised); padding: 1px 5px; border-radius: 5px; }
.rich pre { max-width: 100%; overflow-x: auto; background: var(--raised); padding: 10px 12px; border-radius: 8px; }
.rich pre code { padding: 0; background: none; overflow-wrap: normal; white-space: pre; }
.cite {
  position: relative; display: inline-grid; place-items: center; min-width: 19px; height: 19px; padding: 0 5px; margin-inline: 1px; vertical-align: 2px;
  border-radius: 6px; background: color-mix(in srgb, var(--accent-text) 14%, var(--surface)); color: var(--accent-text); font-size: 11.5px; font-weight: 650; line-height: 1;
}
/* 24 by 24 to touch, without moving the lines. */
.cite::after { content: ""; position: absolute; inset: -3px; }
.cite:hover, .cite[aria-expanded="true"] { background: var(--accent-text); color: var(--surface); }

.sources { width: 100%; margin-top: 8px; }
.toggle { display: inline-flex; align-items: center; gap: 5px; min-height: 30px; font-size: 13px; font-weight: 600; color: var(--soft); }
.toggle:hover { color: var(--ink); }
.toggle svg { transition: transform .15s ease; }
.toggle[aria-expanded="true"] svg { transform: rotate(90deg); }
.source { scroll-margin-block: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; font-size: 13.5px; line-height: 1.45; overflow-wrap: anywhere; }
.source + .source { margin-top: 6px; }
.source.current { border-color: var(--accent-text); }
.source b { font-weight: 650; }
.place { color: var(--soft); font-size: 12.5px; }
.source blockquote { margin-top: 5px; color: var(--ink); }

.choices { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.choice { min-height: 40px; padding: 8px 15px; border: 1.5px solid var(--accent-text); border-radius: 10px; color: var(--accent-text); font-weight: 600; text-align: start; }
.choice:hover { background: var(--accent-text); color: var(--surface); }
.starters { flex-direction: column; align-items: flex-start; }
.starters .choice { border: 1px solid var(--line); color: var(--ink); font-weight: 500; }
.starters .choice:hover { background: var(--raised); color: var(--ink); }

.thinking { display: flex; align-items: center; gap: 5px; height: 24px; }
.thinking i { width: 7px; height: 7px; border-radius: 50%; background: var(--soft); animation: wait 1.2s infinite ease-in-out; }
.thinking i:nth-child(2) { animation-delay: .15s; }
.thinking i:nth-child(3) { animation-delay: .3s; }
@keyframes wait { 0%, 60%, 100% { opacity: .3; } 30% { opacity: 1; } }
.slow { font-size: 13px; color: var(--soft); }

.latest { position: absolute; inset-inline: 0; bottom: 100%; display: grid; justify-items: center; pointer-events: none; }
.latest button { pointer-events: auto; margin-bottom: 10px; min-height: 34px; padding: 0 14px; border-radius: 17px; background: var(--ink); color: var(--surface); font-size: 13px; font-weight: 600; box-shadow: var(--shadow); }

/* ---- where to write */
.foot { position: relative; padding: 10px 12px calc(8px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); background: var(--surface); }
.write { display: flex; align-items: flex-end; gap: 6px; padding: 4px 4px 4px 13px; border: 1.5px solid color-mix(in srgb, var(--soft) 75%, var(--surface)); border-radius: 13px; }
.write:focus-within { border-color: var(--accent-text); outline: 1px solid var(--accent-text); }
/* 16px: with less, an iPhone zooms the page when it is touched. */
.write textarea { flex: 1; min-width: 0; height: 40px; max-height: 128px; padding: 8px 0; font-size: 16px; line-height: 24px; resize: none; outline: none; }
.write textarea::placeholder { color: var(--soft); opacity: 1; }
.send { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; background: var(--accent); color: var(--on-accent); flex: none; }
.send:disabled { background: var(--raised); color: var(--soft); }
[dir="rtl"] .send svg { transform: scaleX(-1); }
.under { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 12px; margin-top: 5px; padding: 0 3px; font-size: 12px; line-height: 1.35; color: var(--soft); }
.under .link { font-size: 13px; }
.under p { flex: 1 1 170px; padding: 3px 0; }

/* ---- a phone: the whole screen that the keyboard leaves free, which \`main.tsx\` measures */
@media (max-width: 480px), (max-height: 480px) {
  .panel, .left .panel {
    inset: var(--top, 0) 0 auto; width: 100%; height: var(--free, 100dvh);
    border: 0; border-radius: 0; animation-name: appear;
  }
  .open .launcher { display: none; }
  .head { padding-top: calc(10px + env(safe-area-inset-top)); padding-bottom: 10px; }
  .keyboard .foot { padding-bottom: 8px; }
  .keyboard .under { display: none; }
}
@keyframes appear { from { opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  .launcher:hover { transform: none; }
  .thinking i { opacity: .6; }
}
@media (forced-colors: active) {
  .launcher, .send, .choice, .cite, .mine .text, .initial { border: 1px solid; }
}
`;

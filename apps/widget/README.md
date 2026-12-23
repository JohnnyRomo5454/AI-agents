# The widget

A chat for any website, with one line. Preact inside a Shadow DOM, less than 40 KB compressed: [the build fails](build.ts) if it grows more.

```html
<script src="https://chat.your-business.test/widget.js" data-key="wk...." defer></script>
```

| Attribute | What it changes | Default |
|---|---|---|
| `data-key` | Which agent answers. The only one that is needed | |
| `data-title` | The name at the top. Below it always says that it is an AI assistant | "Assistant" |
| `data-color` | `#rrggbb`. If text could not be read over it, or with it, the widget changes what is needed | `#0f5c4d` |
| `data-logo` | Address of an image | The first letter of the title |
| `data-position` | `right` or `left` | `right` |
| `data-language` | `en` or `es` | The one of the page, and then the one of the browser |
| `data-greeting` | The first message | The one of the agent |
| `data-theme` | `auto`, `light` or `dark` | `auto` |
| `data-suggestions` | Up to 4 questions to begin with, separated by `\|` | None |
| `data-server` | Where the server is | Where the script comes from |

A value that is not valid is not used, and the console says it. The chat is shown anyway.

A button of your page can open it: `aiAgentsWidget.open()`, `aiAgentsWidget.close()`, or `aiAgentsWidget.ask("How much is oven cleaning?")`.

## In your website

- **Your styles do not change it, and it does not change yours.** Tried with `* { all: unset !important }` and worse.
- **It works with a strict Content Security Policy.** Add the address of the chat to `script-src` and `connect-src`, and the one of the logo to `img-src`. It needs nothing `unsafe`, and works with Trusted Types.
- **It asks nothing to the server until somebody opens it.**
- It stores the visit in `localStorage` and `sessionStorage`. There are no cookies.

## What happens when something goes wrong

| When | The visitor sees |
|---|---|
| The server is down | "No connection". What they write stays, and is sent when it comes back |
| The server falls in the middle of an answer | What had arrived, and then the whole answer, once |
| A message arrived but its confirmation did not | One message. It is sent again with the same id |
| Two tabs | The same conversation in both |
| A person takes the conversation | "A person is attending you", and the agent is silent |
| The site is not in the list of the key | "This chat is not available right now" |

What the AI or a person writes is shown as text. Bold, lists, code and links are drawn; HTML is not, and a link goes only to `http`, `https`, `mailto` or `tel`.

## For everybody

Keyboard, screen readers, less motion, light and dark. [The tests](../demo-site/test/hard.browser.test.ts) run the rules of WCAG 2.2 AA that a program can check. Nobody has tried it yet with a real screen reader, nor with a real iPhone: the keyboard of the phone is simulated.

## Work on it

```bash
npm run build:widget     # dist/widget.js, and its size
npm run test:browser     # in a real Chromium. The first time: npx playwright install chromium
npm run demo:support     # the website of the demo
```

The parts: [`state.ts`](src/state.ts) is what is shown and how each event changes it, [`chat.ts`](src/chat.ts) talks to the server, [`markdown.ts`](src/markdown.ts) reads the answers, and [`view/`](src/view) draws.

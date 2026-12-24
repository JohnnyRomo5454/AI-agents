# How fast and accessible the page is

Measured with [Lighthouse](https://developer.chrome.com/docs/lighthouse/) 13.9.1 on December 24, 2026, on the built page, served on the same computer by `apps/site/serve.ts`, which compresses text as GitHub Pages does. Scores go from 0 to 100.

| Page | As | Performance | Accessibility | Best practices | SEO | Largest paint | Blocking time | Layout shift |
|---|---|---|---|---|---|---|---|---|
| `/` | mobile | 100 | 100 | 100 | 100 | 0.8 s | 70 ms | 0 |
| `/` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 10 ms | 0 |
| `/es/` | mobile | 100 | 100 | 100 | 100 | 0.8 s | 90 ms | 0 |
| `/es/` | desktop | 100 | 100 | 100 | 100 | 0.2 s | 10 ms | 0 |

A measure on one computer is not the one of a visitor: GitHub Pages and a real network add their own time. To measure again, after `npm run demo:site` in another terminal:

```bash
npx lighthouse http://localhost:3004/ --view
```

What does not depend on the network is checked by a test on every change: the page [without JavaScript, on small phones and for faults of accessibility](../apps/site/test/page.browser.test.ts).

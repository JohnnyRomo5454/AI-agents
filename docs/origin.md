# Code that comes from AI-automation

Small utilities are copied, not imported, so each repository can be cloned and sold alone ([decision 11](decisions/README.md)). A bug fixed here must be checked there too, and the other way around.

**Source:** [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) at commit [`cc8c012`](https://github.com/JohnnyRomo5454/AI-automation/commit/cc8c012138cfd1be5cf032a4d50e6c2e9a1ae222).

| Here, in `packages/core/src` | There, in `src/core` | What changed |
|---|---|---|
| `logger.ts` | `utils/logger.ts` | Masks emails and phones. Also hides secrets inside JSON text, never fails because of its data, prints bytes as a size. Takes a `Clock`; the level comes from the configuration, not from `process.env` |
| `retry.ts` | `utils/retry.ts` | Always throws `AppError`, decides with `AppError.retryable`, and can be cancelled |
| `errors.ts` | `utils/retry.ts` | `HttpError`, `parseRetryAfter` and the network codes, now translated to `AppError` |
| `time.ts` | `utils/timeout.ts` | `withTimeout` cancels the work through a signal, instead of only leaving it behind |
| `alerts.ts` | `utils/alerts.ts` | Takes a `Clock` and carries the `tenantId`. Failures are `AppError` |
| `text.ts` | `ai/text.ts`, `messaging/guard.ts` | `fold` and `phrasePattern` as they were. `detectLanguage` knows more words: "Buenos días" was read as English and "Call me tomorrow" as Spanish. `safeName` alone, without the rules about promises |
| `opt-out.ts` | `messaging/guard.ts` | `newText` and `isOptOut`. "Dar de baja mi cita" cancels a visit and is no longer an opt-out |
| `contacts.ts` | `messaging/guard.ts` | Grew from `withoutContactData`: also masks, knows local phones, and skips UUIDs and dates |

In other packages:

| Here | There | What changed |
|---|---|---|
| `packages/core/src/figures.ts` and `packages/guards/src/output.ts` | `hasUnknownNumber`, in `src/core/messaging/guard.ts` | The idea, written again. It compared numbers; here a figure has a kind and a value, so "3 PM" is "15:00", and it must belong to what the sentence says |
| `packages/guards/src/claims.ts` | `draftProblem`, in the same file | The idea, written again. There it reviewed a draft for one lead; here it compares with what the tools really did |

Their tests came along, adapted to the new behavior.

## Left there on purpose

- `safeValue`: it cleans values for a template, and nothing here has templates.
- `yesOrNo`: approvals here need to tell "yes" from "yes, but at 5". It belongs to `packages/agent-engine`.
- `queue.ts` and `schedule.ts`: here jobs live in Postgres.
- `csv.ts`, `money.ts` and `template.ts`: nothing uses them yet.

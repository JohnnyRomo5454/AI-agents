# n8n: receive what the assistants send

`receive-signed-webhook.json` is a workflow that takes the signed webhook of this project, such as an approved
document (`document.approved`), answers it, and lets each delivery through once. Put your own steps after
**Your steps go here**.

1. In n8n, import the file.
2. Set these environment variables of n8n:
   - `AI_AGENTS_WEBHOOK_SECRET`: the same secret that the sender signs with.
   - `NODE_FUNCTION_ALLOW_BUILTIN=crypto`: lets the Code node check the signature.
3. Activate the workflow and give its production URL, which must be `https`, to the sender.

The same headers work with Make and Zapier:

| Header | Meaning |
|---|---|
| `x-webhook-id` | The same for every try of one delivery |
| `x-webhook-timestamp` | Seconds since 1970 |
| `x-webhook-signature` | `sha256=` and the HMAC-SHA256, in hex, of `<timestamp>.<body>` |

## What was checked

The test runs the code of the Code node against deliveries signed by this project: a good one, a repeat, a wrong
secret, a changed body and an old one. **The workflow has not been imported into a running n8n**, and the settings
of its nodes follow n8n's format without having been checked there.

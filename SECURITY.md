# Security

## Reporting a problem

Please report it in private: in this repository, open **Security → Report a vulnerability**. If that button is not there, contact me through [Hire me](README.md#hire-me) without the details, and we will find a private way to share them.

Tell me what you did, what happened and what you expected. Please do not open a public issue before there is a fix.

## What this repository holds

Everything here is a demonstration. Companies, people, prices and documents are invented, domains end in `.test`, and phones are `555-01XX`. There are no real keys: if you find something that looks like one, please report it.

## Rules of the code

- The model proposes, the code decides: permissions, money, identity and limits never depend on a prompt.
- Every row belongs to one client, and the database refuses to show it or change it for another. See [how](docs/data-model.md#how-each-client-is-isolated).
- Signatures are checked over the exact bytes received, in constant time, and an empty secret is an error.
- What an agent says is checked before the customer reads it. What that covers, and what it does not, is in [Security of the agents](docs/security.md).
- Logs hide secrets, and mask emails and phones. It is a safety net, not a permission to log them.
- Configuration is checked when a program starts, and its errors name the variable, never its value.

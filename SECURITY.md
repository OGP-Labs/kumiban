# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for security problems.

Report it privately through GitHub's **"Report a vulnerability"** button ([Security tab → Advisories](https://github.com/OGP-Labs/kumiban/security/advisories/new)), or email **support@kumiban.com**. Include what you found, how to reproduce it, and the impact you expect.

We aim to:

- acknowledge your report within 3 working days,
- confirm the issue and share a plan within 10 working days,
- fix it and publish an advisory, crediting you if you want.

Please give us a reasonable time to fix the issue before you disclose it, and don't access other people's data, degrade the service or run automated scanners against hosted instances.

## Supported versions

Kumiban is pre-alpha. Until the first release, only the `main` branch receives security fixes.

## Areas we care about most

- Workspace isolation and board visibility (`canSee`, SPEC §3)
- Agent tokens, MCP OAuth and agent permissions (SPEC §3.3, §6)
- Authentication, sessions and password reset (SPEC §11)
- Rendering of user and agent content (no HTML injection)
- File uploads and attachment links

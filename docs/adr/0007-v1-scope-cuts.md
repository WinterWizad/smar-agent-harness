# ADR-0007: No coding workstation, Playwright, GUI desktop, or daemons in v1

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0002, ADR-0003, ADR-0006

## Context

A Linux userland can grow into a full developer workstation: compilers, Node,
Playwright/Chromium, a GUI desktop over VNC, databases, dashboards, cron, and
long-running services. Each of those costs storage, RAM, battery, process slots,
and security surface on a phone that also runs the SMAR app and its agent loop.

The product purpose of the environment is narrower: personal document and data
work, an authenticated browser the agent can operate, and a long-tail scripting
escape hatch. The plan defines five acceptance jobs:

1. portal statement download → totals → summary + chart;
2. lecture PDFs/images → text notes/flashcards;
3. batch convert/resize/rename/zip Workspace files;
4. categorise a bank CSV and flag subscriptions;
5. Node pack + a small Node script on a supplied CSV.

Scope decisions must be justified by those jobs, not by "it would be cool".

## Decision

For v1 the environment does **not** include:

- Playwright, headless Chromium, or any bundled browser engine (the WebView
  browser covers agent web tasks; see ADR-0003);
- a Linux GUI desktop, VNC, office suites, or GUI apps;
- preinstalled compilers or a preconfigured developer workstation (a user may
  still `apt install build-essential` at their own storage/support risk);
- background daemons, cron, boot startup, or unattended agent reasoning;
- full environment snapshots.

It **does** include: the shared Debian shell, the WebView browser, the explicit
inbox/outbox bridge, on-demand packs, background execution while a job runs, and
up to four concurrent sessions.

## Consequences

Positive:

- Base footprint stays in the hundreds of MB instead of multiple GB.
- Fewer processes and less thermal/battery pressure.
- Smaller security and QA surface; the acceptance jobs drive the tests.

Negative / costs:

- The environment cannot replace a laptop for app development.
- Some users will expect Playwright or a desktop and be disappointed; the UI and
  docs must state the limits plainly.
- If a future need appears, adding a capability requires reopening the storage
  and scope budget, not just a checkbox.

Mitigations: an explicit "Developer pack" can be revisited in a new ADR;
`apt` remains available for the user to self-install tools; the stop conditions
in the plan say to cut automation depth rather than weaken the boundary.

## Alternatives considered

- **Full workstation v1:** rejected. It contradicts the storage budget and has
  no acceptance job that requires it.
- **Playwright instead of WebView:** rejected in ADR-0003 (storage, takeover,
  ARM64 support uncertainty).
- **GUI desktop:** rejected; no SMAR story justified the cost, and the visible
  WebView already covers the "watch and take over" need.

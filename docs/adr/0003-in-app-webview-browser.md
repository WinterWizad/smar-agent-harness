# ADR-0003: In-app WebView browser instead of Playwright or Chrome control

- Status: Accepted
- Date: 2026-12-17
- Related: ADR-0007

## Context

Several SMAR jobs need a real browser: logging into a portal, downloading a
statement, filling a form, watching a page the agent drives. Requirements:

- The user must see the browser and be able to take over (OTP, CAPTCHA, payment).
- No host-control APIs (accessibility automation of other apps, ADB, root).
- Storage on the phone is constrained; bundling a browser engine is expensive.
- The agent needs structured observations (text, links, inputs) and actions.

Options:

- **A. In-app Android System WebView** with a native automation runtime.
- **B. Playwright + headless Chromium** inside Linux.
- **C. Drive the installed Chrome app** (profile, cookies, automation).
- **D. No browser**; text-only `fetch_url`.

Chrome cannot be driven without ADB/root or an accessibility service, and its
profile/cookies cannot be read by another app. Playwright cannot control Android
WebView in a supported way. Playwright's Linux Chromium builds target desktop
Ubuntu and would need a custom path under PRoot, plus hundreds of MB.

## Decision

Use **A**: an in-app WebView browser in the Power app (Android System WebView),
with a document-start automation runtime, bounded snapshots, serialized actions,
element refs scoped to a page generation, user-takeover fencing, and fail-closed
guards for password/card/checkout fields. Agent browser tools operate it only
while Power is alive and visible. No bundled browser engine in v1.

## Consequences

Positive:

- Zero engine download; one browser the user can watch and take over.
- Downloads/uploads can be bridged to the terminal and Workspace.
- Sensitive actions stay in Power, where approvals and audit already live.

Negative / risks:

- Separate cookies/logins from the user's Chrome; some sites and identity
  providers block embedded WebViews.
- Main-world injected JavaScript shares the page's JS environment; a hostile page
  can interfere with observations, and synthetic events may not satisfy
  frameworks or user-activation checks. M0 must prove native input dispatch or
  real-site viability, and the sensitive-action guard is best-effort, not a
  security boundary.
- Browser automation is not a background job: it ends when Power is killed.
- Cross-origin iframes cannot be inspected; snapshots must disclose the gap.

Mitigations: M0 browser spike as a stop gate; native-side URL/field checks as the
primary guard; explicit limitations in the UI and docs; no `addJavascriptInterface`
for page content.

## Alternatives considered

- **B. Playwright/Chromium:** rejected for v1 (storage, ARM64-on-Debian support
  uncertainty, no user takeover experience, and the WebView covers the agent web
  tasks). Revisit only with an explicit budget decision.
- **C. Chrome app automation:** rejected as infeasible without excluded
  host-control APIs, and impossible to share the existing Chrome profile.
- **D. Text-only fetch:** kept as an existing tool, but insufficient for
  authenticated portals and interactive pages.

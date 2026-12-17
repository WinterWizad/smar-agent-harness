# SMAR — Small Harness

**A local-first mobile harness for agents that remember.** Every conversation is an agent. A general agent, **Senku**, turns a plain-language request into a reviewable spec. Every agent shares one workspace of markdown-like memory files. Chats, files, and settings stay on the phone; API keys live in the device secure store; model calls go straight from the phone to the provider you choose.

[![verify](https://github.com/WinterWizad/smar-agent-harness/actions/workflows/verify.yml/badge.svg)](https://github.com/WinterWizad/smar-agent-harness/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![SMAR social preview](docs/social-preview.png)

Built with Expo, React Native, and TypeScript. No backend, no accounts, no analytics.

## Why this exists

Most mobile “AI” apps are a chat box pointed at an API. SMAR is an attempt at a real agent harness on a phone:

- **Agents have identity and memory.** Each agent has a role, a tone, a folder, and a set of readable files.
- **Tools are real and bounded.** Agents can read/write workspace files, move and delete them, fetch public URLs, download media, and (vision models) look at stored images. Writes can be disabled or require approval.
- **The phone is the trust boundary.** Keys are stored in the OS keychain, never in the app snapshot. There is no SMAR server.
- **The demo is honest.** Without a provider key, the app stays in a clearly labelled scripted demo mode.

## What works

| Area | Capability |
| --- | --- |
| **Chats** | agent list, search, unread counts, demo/live banner, per-agent sessions |
| **Senku** | general agent that drafts, edits, and creates agents through tools; deterministic offline fallback |
| **Workspace** | path-addressed files, key/value rows, notes, images, rename/move/delete, size stats |
| **Folders** | each agent is confined to its own folder; shared root docs stay readable; Senku can operate anywhere |
| **Tools** | workspace read/write/move/copy/search/delete/download/view-image, guarded `fetch_url`, agent management |
| **Agent loop** | up to 12 tool rounds per turn with live activity cards |
| **Memory** | workspace / ask-first / off modes, approval cards, automatic extraction |
| **Sessions** | per-agent history, new session, manual and automatic compaction |
| **Providers** | NVIDIA NIM, OpenAI, Anthropic, Gemini, Ollama, and custom OpenAI-compatible endpoints |
| **Security** | SecureStore key vault, SSRF guard, no shell execution, write permissions |
| **Experience** | light/dark/system themes, synthesized sound and haptics, optional vision input |

## Screens

Captured by the web harness at 390 × 844; native rendering differs slightly.

![Demo: opening Senku and asking for a research agent, which drafts a spec](docs/screenshots/07-demo.gif)

| Chats | Dark mode | Live chat |
| --- | --- | --- |
| ![Chats](docs/screenshots/chats-light.png) | ![Dark mode](docs/screenshots/chats-dark.png) | ![Live chat](docs/screenshots/chat-live.png) |

| Agent builder | Workspace | Saved memory |
| --- | --- | --- |
| ![Builder draft](docs/screenshots/builder-draft.png) | ![Workspace](docs/screenshots/workspace.png) | ![Saved memory](docs/screenshots/memory-saved.png) |

## Run it

Requirements: Node 20+, the Expo Go app on your phone (SDK 58).

```bash
cd mobile
npm install
npm run start        # Expo Go (default)
```

Scan the QR code with Expo Go on Android, or the Camera app on iOS. Both devices must be on the same network. If the network blocks it, use `npx expo start --tunnel`.

For a development build (`expo-dev-client`, Track A in `docs/HARNESS-PARITY-PLAN.md`): build one with `eas build --profile development` (after `eas login` and `eas init` once) and run `npm run start:dev`.

### Checks

```bash
cd mobile
npm run typecheck                   # tsc --noEmit
npm run smoke                       # agent, memory, compaction checks
npm run compaction:test             # pure-logic compaction checks
npx expo export --platform android  # production bundle smoke test
```

With the web dev server running (`npx expo start --web --port 8081`):

```bash
npm run ui:test     # headless Chromium click-through + screenshots
npm run live:test   # real NVIDIA NIM calls through the app UI
```

## Connect a model

The app ships in **demo mode** until a provider is configured: scripted replies, heuristic spec drafts, no network calls.

1. Get a key at <https://build.nvidia.com>.
2. Open **Settings → API keys → NVIDIA NIM**, paste the key, tap **Test connection**.
3. Open **Settings → Model** and pick a model. The default is a vision-capable Nemotron model.
4. For any other model, choose **Add a custom model id** and paste the exact id.

Endpoint: `https://integrate.api.nvidia.com/v1` (OpenAI-compatible `/chat/completions`).

Other providers work through the same interface: OpenAI, Anthropic (OpenAI compatibility endpoint), Google Gemini (OpenAI compatibility endpoint), local Ollama, and any custom OpenAI-compatible endpoint. Endpoints and models are editable in Settings.

### Vision

Attach a photo from the camera or library. If the selected model accepts image content parts, the photo is included in the request. Pick a vision-capable model id.

## Architecture

```mermaid
flowchart TD
  UI[React Native screens] --> S[AppStore snapshot]
  S --> P[AsyncStorage persistence]
  S --> K[SecureStore key vault]
  UI --> L[LLM service]
  L -->|streaming SSE| API[User-selected provider]
  L --> T[Tool loop]
  T --> W[Workspace files]
  T --> F[Guarded fetch / download]
  T --> A[Agent management]
```

The deeper write-up lives in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): state model, tool contracts, folder permissions, streaming, persistence, and the SSRF guard.

## Privacy and security

- No SMAR server. Requests go directly to the endpoint configured in Settings.
- Keys are stored in `expo-secure-store` and sent only as `Authorization: Bearer` headers to that endpoint.
- The workspace is an app-managed store, not the device filesystem. Agents cannot read arbitrary files.
- Writes can be disabled globally or require an approval card per save. Manual saves are always allowed.
- `fetch_url` blocks loopback, link-local, and RFC 1918 addresses, enforces HTTP/HTTPS, caps time and response size, and only accepts text-like content.
- There is no shell or code-execution tool.

## Limitations

- Native only; no maintained web target.
- PDF/text extraction is not implemented; only photos are truly readable by a vision model.
- Voice recording is not implemented.
- Demo replies are scripted and clearly labelled.
- Auto-compaction and memory extraction are model calls, so metered providers see extra requests.
- Tool support depends on the provider/model; if tool definitions are rejected, the app retries once without them.
- No push notifications or background tasks.
- The UI has been exercised through the web harness and on a physical Android device, but native gestures still need a broader device pass.

## Roadmap

1. Web search tool and document text extraction.
2. Per-agent tool permissions UI and a write audit log.
3. Session export/import and encrypted workspace backup.
4. Streaming tool-call rendering with cancellable individual calls.
5. Provider presets for new NVIDIA model families.
6. App icon and splash identity from `design/assets/logo`.

## Project structure

```text
mobile/                  Expo (React Native) app — the product
design/                  Original HTML/CSS prototype (visual reference only)
docs/ARCHITECTURE.md     State model, module map, flows, security
docs/SOUND-EFFECTS.md    Sound/haptic map
PLAN.md                  Scope and build status
```

## License

[MIT](LICENSE) © 2026 Prajwal Kunwar

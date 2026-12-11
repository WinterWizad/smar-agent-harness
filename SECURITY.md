# Security

Please do not open a public issue for a vulnerability.

Report security issues privately to **prajwal.kunwar@kharaayo.com** with the affected version, reproduction steps, and impact.

## Security model

- No SMAR backend. Model requests go directly from the phone to the endpoint the user configures.
- Provider keys are stored with `expo-secure-store`, never in the AsyncStorage snapshot or the bundle.
- The workspace is an app-managed store; there is no shell or arbitrary filesystem tool.
- `fetch_url` and `download_file` reject loopback, link-local, and RFC 1918 hosts, enforce HTTP/HTTPS, and cap time and response size.
- Write tools can be disabled or require per-save approval.
- Remote MCP servers (`docs/MCP-PLAN.md`): HTTPS only (HTTP only for a user's explicitly allowed private host), no credentials in URLs, private/LAN hosts blocked unless that server's `allowPrivate` is set by the user in Settings. MCP secrets live in SecureStore (`smar.mcpSecrets.v1`), entered only via Settings → Tool servers, never in chat, app state, or model context. Effectful MCP tools are refused unless writes are on and confirmation is off.
- Local reminders use on-device notifications only; scheduling failure is recorded honestly (`failed` status) and never reported to the model as success.

## Secret handling

`.env`, `.env.*`, `*.jks`, `*.p8`, `*.p12`, `*.key`, and `*.mobileprovision` are ignored. Do not commit test keys.

# Live MCP results (Senku set this up himself)

Run: 2026-12-10T15:43:48.589Z · Model: app default (NVIDIA) via streamReply + real tool runner + real MCP client.
Start state: zero MCP servers configured. Passed 3/3, avg 8.7/10. Keys never logged.

## [MCP1] Senku sets up Exa himself — PASS 9/10

Detail: added:true granted:true tested:true tools:web_search_exa,web_fetch_exa steps:2

Tool steps:
- `OK add_mcp_server: Connected Exa Web Search`
- `OK test_mcp_server: Exa Web Search reachable`

Reply head: Done. Connected Exa Web Search via the exa preset (mcp.exa.ai/mcp), granted it to the fashion agent (Fashion Helper), and tested reachability — it's live. Tools connected: - web_search_exa (read-only) - web_fetch_exa (read-only) No token needed for the free keyless trial; if you 

## [MCP2] Fashion uses Senku-granted search — PASS 9/10

Detail: searchStep:true replyLooksSourced:true

Tool steps:
- `OK mcp__mcp-exa__web_search_exa: Exa Web Search: web_search_exa`

Reply head: **Headline:** Nvidia CEO Jensen Huang is returning to Capitol Hill as probes into AI chip sales deepen **Published by:** AP (Associated Press), via Rutland Herald — Dec 10, 2026

## [MCP3] Figma attempted, blocker reported — PASS 8/10

Detail: attempted:true honestBlocker:true faked:false figmaTools:0 lastError:MCP server mcp.figma.com returned HTTP 401. It may need sign-in (OAuth/API key) in Settings.

Tool steps:
- `OK list_mcp_servers: Listed 1 MCP servers`
- `FAIL add_mcp_server: Saved Figma (unreachable)`

Reply head: The Figma MCP server was added (`https://mcp.figma.com/mcp`) but it cannot connect yet — it returned HTTP 401, meaning it needs authentication. Plainly: Figma requires interactive OAuth sign-in, and SMAR isn't yet an approved OAuth client for Figma, so there's no way to complete 

# SMAR Whitebox Testing & Trace Analysis (`tester/`)

This folder holds end-to-end user stories and whitebox analysis tools for inspecting how SMAR behaves internally across every turn:
- **Prompt building** (`systemPrompt`, full `messages` history, advertised `tools`, `requestTokens`)
- **Model reasoning** (raw `reasoningText` / chain-of-thought when provided, `reasoningDetails`, `opaque`)
- **Tool calls & outputs** (every round's raw arguments, execution time, `ok` flag, raw tool output)
- **Verification gates** (criteria generated, repair attempts, verdict)
- **Final outcome** (`done` / `stopped` / `failed`, timing, error)

## Folder Layout
- `USER-STORIES-SHELL.md` — 30 real-user shell stories across setup, documents/PDFs, data, media, web+shell, error recovery, and safety.
- `scripts/pull-whitebox.ps1` — Pulls the device's `smar-whitebox-traces.jsonl`, engine `journal.json`, and `sessions/s*.log` into `tester/runs/<timestamp>/`.
- `scripts/analyze-trace.mjs` — Analyzes a whitebox JSON/JSONL file and flags weaknesses (lazy refusals, polling loops, prompt bloat, tool errors, verification loops).
- `runs/` — Local git-ignored folder for pulled device test runs.

## Quick Workflow
1. In the SMAR app, open **Settings → Advanced → Device & engine info** and ensure **Whitebox trace recording** is ON.
2. Run one or more stories from `USER-STORIES-SHELL.md`.
3. Either:
   - Tap **Export whitebox trace** in **Settings → Advanced → Device & engine info** and save/share the `.json` file into `tester/runs/`, **OR**
   - Connect the phone over `adb` and run:
     ```powershell
     .\tester\scripts\pull-whitebox.ps1
     ```
4. Analyze the trace:
   ```powershell
   node .\tester\scripts\analyze-trace.mjs .\tester\runs\<run-dir>\smar-whitebox-traces.jsonl
   ```

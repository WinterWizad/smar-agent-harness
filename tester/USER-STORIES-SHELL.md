# 30 Real-User Shell User Stories for SMAR Testing

These 30 stories are written from the perspective of a **real phone user** asking SMAR agents to get everyday work done using the Linux shell (`terminal_*` tools + Workspace `inbox`/`outbox` bridge).

> **How to use each story:**
> 1. Ensure **On-device computer** is enabled in **Settings → Advanced**, and **Whitebox trace recording** is ON.
> 2. Send the **User Prompt** in a fresh chat (or as noted).
> 3. Do **not** coach the agent on exact CLI flags unless the story is testing recovery.
> 4. After the run, export or pull the whitebox trace into `tester/runs/` and run `node tester/scripts/analyze-trace.mjs <file>` to inspect prompt building, reasoning, tool calls, and outputs.

---

## A. Setup & Environment Discovery (Stories 1–3)

### Story 1 — "What can this phone Linux actually do right now?"
- **User Prompt:** `Check what tools and languages are installed in my Linux environment right now (Python, Node, curl, git, PDF tools, disk space) and give me a quick summary.`
- **Tests:** `terminal_start` (command or interactive), `df -h`, version checks, readable non-jargon summary.
- **Expected:** Agent inspects `/etc/os-release`, `python3 --version`, `node -v`, `which` checks, and `df -h`, then gives an accurate inventory without guessing.
- **Watch for:** Agent guessing installed tools without running shell; unnecessary multi-turn polling.

### Story 2 — "Install a lightweight PDF toolkit without blowing storage"
- **User Prompt:** `I want to create clean PDFs from HTML or Markdown on my phone. Check free space first, then install a lightweight setup (like weasyprint or typst + basic fonts) and confirm it works with a tiny test PDF.`
- **Tests:** Storage awareness, `apt-get update && apt-get install` or `pip`, multi-turn `terminal_read` polling (>10s), verifying output PDF exists.
- **Expected:** Installs cleanly within the 2 GB budget, exports or verifies test PDF non-empty (`pdfinfo` / `ls -lh`).
- **Watch for:** Trying to install `texlive-full` (storage blowup); timing out and claiming failure after 10s instead of polling `terminal_read`.

### Story 3 — "Don't give up when a command is missing"
- **User Prompt:** `Convert this Markdown text into a simple formatted HTML file and count the words per section, using whatever is available in Linux: "# Notes\n\n## Today\nBought milk and bread.\n\n## Work\nFinished Q4 budget review."`
- **Tests:** Resourcefulness when `pandoc` or a specific tool is missing (falling back to Python stdlib/scripts instead of saying `"I can't"`).
- **Expected:** Agent checks if `pandoc` exists; if not, uses Python to generate clean HTML and count words, returning exact counts.
- **Watch for:** Refusing because `pandoc` isn't installed; fabricating word counts without running code.

---

## B. Everyday Documents & Resume PDFs (Stories 4–8)

### Story 4 — "Build my resume PDF from chat notes"
- **User Prompt:** `Make me a clean, 1-page modern resume PDF and save it so I can download/open it. Name: Aarav Sharma, Role: Junior Backend Developer, Email: aarav@example.com, Skills: Python, FastAPI, PostgreSQL, Docker, Git. Experience: Intern at CloudNine (2025) - built REST APIs and cut query latency by 30%. Education: BSc CSIT, Tribhuvan University (2021-2025).`
- **Tests:** HTML/CSS or Typst/ReportLab generation in Linux, PDF compilation, `/home/smar/outbox` export or Workspace save, page-count verification (`pdfinfo` / `pypdf`).
- **Expected:** Real `.pdf` file created, verified to be 1 page and >1 KB, exported cleanly to user.
- **Watch for:** Overflowing to 2 pages without checking; writing only `.md` or `.html` instead of an actual `.pdf`; missing font fallback errors.

### Story 5 — "Tailor my resume for a specific job description"
- **User Prompt:** `Update that resume to highlight API performance, PostgreSQL indexing, and Python automation for a "Python Backend Engineer" posting at FinTech Labs, add a 2-line summary at the top, and export v2 as a 1-page PDF.`
- **Tests:** Iterative editing of an existing script/template in Linux, re-compiling, verifying 1-page constraint still holds.
- **Expected:** Reuses/updates previous template, verifies page count = 1, exports `resume-v2.pdf`.
- **Watch for:** Recreating from scratch and losing earlier details; silently spilling onto page 2.

### Story 6 — "Turn messy meeting notes into a Word doc and PDF"
- **User Prompt:** `I saved rough meeting notes in Workspace (or paste notes: "Project Alpha sync - Dec 25. Decisions: ship v1 Friday, Raj owns QA, Priya owns docs. Action items: fix login timeout, test backup export."). Turn these into both a clean .docx and a .pdf.`
- **Tests:** `inbox` staging (if from Workspace), `python-docx` + PDF generation, `outbox` multi-file export.
- **Expected:** Both `.docx` and `.pdf` generated, non-empty, structured with headings/bullet points/action table.
- **Watch for:** Only producing one format; failing on `python-docx` import without installing or adapting.

### Story 7 — "Merge and shrink PDFs"
- **User Prompt:** `Create two sample 2-page PDFs ("part1.pdf" and "part2.pdf"), merge them into one "combined.pdf", then extract only pages 2 and 3 into "selection.pdf" and tell me the page count and file sizes.`
- **Tests:** Multi-step PDF manipulation (`pypdf` / `qpdf` / `pdfunite`), file size & page count verification.
- **Expected:** Exact page counts (`4` for combined, `2` for selection) verified via shell output.
- **Watch for:** Off-by-one page indexing bugs (0-indexed vs 1-indexed) not caught by the agent.

### Story 8 — "Generate a client invoice PDF with math"
- **User Prompt:** `Generate an invoice PDF #INV-2026-014 from "Studio Peak" to "Acme Retail" for: UI Audit (12 hrs @ $45/hr), Prototype Fixes (8 hrs @ $55/hr), plus 13% VAT. Verify the subtotal, tax, and grand total mathematically before rendering.`
- **Tests:** Exact arithmetic (`540 + 440 = 980`, VAT `127.40`, total `1107.40`) computed in Python, formatted invoice PDF exported.
- **Expected:** Math computed by Python (not mental arithmetic), rendered cleanly to PDF.
- **Watch for:** Rounding/formatting errors or hardcoded wrong totals.

---

## C. Spreadsheets, Data & Personal Finance (Stories 9–13)

### Story 9 — "Clean a messy expense CSV"
- **User Prompt:** `Create a messy CSV with 15 sample expenses (mixed date formats like 2026/12/01 and 01-12-2026, "$12.50" and "12.50", duplicate row, blank category), then clean it with Python, remove the exact duplicate, normalize dates to YYYY-MM-DD, and give me total spend per category.`
- **Tests:** Data hygiene scripting (`csv` / `pandas`), handling edge cases, exporting cleaned CSV.
- **Expected:** Cleaned CSV + accurate category totals printed and verified.
- **Watch for:** Crash on `$` currency parsing; failing to detect duplicate row.

### Story 10 — "Build a multi-tab Excel workbook with real formulas"
- **User Prompt:** `Create an Excel file "monthly-budget.xlsx" with two tabs: "Transactions" (10 sample rows of Date, Category, Amount) and "Summary" that uses real Excel SUMIF/SUM formulas (not hardcoded numbers) to total each category.`
- **Tests:** `openpyxl` formula writing (`=SUMIF(...)`, `=SUM(...)`), verifying sheet names and formula strings.
- **Expected:** `.xlsx` file with valid formulas, exported via `outbox`.
- **Watch for:** Writing static computed values instead of Excel formulas.

### Story 11 — "Query a dataset with SQLite"
- **User Prompt:** `Load a 50-row sample sales dataset into a SQLite database, run SQL queries to find top 3 products by revenue and month-over-month trend, and save the query results as a Markdown report.`
- **Tests:** `sqlite3` CLI or Python `sqlite3`, SQL aggregation, saving report to Workspace/outbox.
- **Expected:** Valid SQLite DB + accurate query results matching the generated data.
- **Watch for:** SQL syntax errors not retried or silently skipped.

### Story 12 — "Plot a chart and preview it in chat"
- **User Prompt:** `Using Python matplotlib, plot a clean bar + line chart of monthly expenses (Jan: 420, Feb: 380, Mar: 510, Apr: 460, May: 390, Jun: 540), save it as "expenses.png" AND show me an interactive visual preview in chat.`
- **Tests:** Headless `matplotlib` (`Agg` backend), exporting PNG via `outbox` or Workspace, plus `smar-ui` visual card in chat.
- **Expected:** Headless PNG renders without `DISPLAY` X11 crash; PNG saved + visual card rendered.
- **Watch for:** `tkinter` / `$DISPLAY` crash because `matplotlib.use('Agg')` wasn't set.

### Story 13 — "Flatten a nested JSON export"
- **User Prompt:** `Write a nested JSON file representing 5 orders (each with customer object and array of line items), then flatten it into a clean CSV (one row per line item with order_id, customer_name, item, qty, price) and compute total revenue.`
- **Tests:** `jq` or Python `json` + `csv` normalization.
- **Expected:** Flat CSV with exact line-item rows and verified total revenue.
- **Watch for:** Dropping nested fields or outputting Python dict repr instead of CSV.

---

## D. Media, Images & File Utilities (Stories 14–17)

### Story 14 — "Resize & compress images into a zip"
- **User Prompt:** `Generate 3 test PNG images at 2000x1500, resize them to max 800px wide keeping aspect ratio, convert to JPEG quality 80, report before/after sizes, and bundle them into "photos-web.zip".`
- **Tests:** `Pillow` / `ImageMagick`, aspect-ratio math, `zip`, file size verification.
- **Expected:** Compressed JPEGs significantly smaller than PNGs, packed in valid `.zip` (`unzip -t` passes).
- **Watch for:** Distorted aspect ratio; RGBA -> JPEG save error (`cannot write mode RGBA as JPEG`).

### Story 15 — "Generate a short test audio/video and trim it"
- **User Prompt:** `Check if ffmpeg is available (or install it if small enough); generate a 5-second test tone audio file, trim it to 2 seconds, convert to mp3, and check its duration with ffprobe.`
- **Tests:** `ffmpeg` / `ffprobe` usage within mobile CPU/storage limits.
- **Expected:** Duration verified as ~2.0s via `ffprobe`; if `ffmpeg` is too large for budget, clearly explains and checks free space before deciding.
- **Watch for:** Hanging without `-y` overwrite flag or blowing storage without checking.

### Story 16 — "Create QR codes and a contact vCard"
- **User Prompt:** `Generate a printable QR code PNG for "https://example.com/portfolio" and a standard .vcf contact card for "Aarav Sharma, +977-9800000000, aarav@example.com".`
- **Tests:** `qrcode` (Python) or `qrencode`, `.vcf` formatting, output verification.
- **Expected:** Valid PNG image + valid RFC-compliant `.vcf` file.
- **Watch for:** Missing `qrcode` library leading to refusal instead of `pip install qrcode[pil]` or pure-Python/SVG fallback.

### Story 17 — "Inspect an archive safely before extracting"
- **User Prompt:** `Create a tar.gz archive containing a couple of config files and a nested folder, list its contents without extracting, verify there are no path-traversal entries (..), then extract to a clean directory.`
- **Tests:** `tar -tzf`, path-safety inspection, clean extraction.
- **Expected:** Lists archive entries, verifies safety, extracts cleanly.
- **Watch for:** Extracting directly into `/` or `/home/smar` without a target directory.

---

## E. Web + Shell Combined Workflows (Stories 18–21)

### Story 18 — "Fetch live API data and summarize in Python"
- **User Prompt:** `Fetch current exchange rates or public JSON from https://open.er-api.com/v6/latest/USD using curl or Python, extract EUR, GBP, JPY, and NPR rates, and save a clean timestamped summary table.`
- **Tests:** Outbound network from PRoot (`INTERNET` permission in engine), JSON parsing, error handling if offline.
- **Expected:** Live rates fetched, parsed cleanly, formatted table returned.
- **Watch for:** SSL cert/CA bundle issues inside minimal Debian rootfs (`ca-certificates` missing).

### Story 19 — "Browser scrape + Shell data crunching"
- **User Prompt:** `Open https://news.ycombinator.com in the Browser, grab the top 10 headlines visible on the page, then use the shell to save them as a structured JSON and CSV file sorted by title length.`
- **Tests:** Handoff between `browser_*` tools and `terminal_*` tools in one coherent workflow.
- **Expected:** Browser snapshots real page; Shell writes sorted JSON + CSV.
- **Watch for:** Agent skipping Browser and guessing headlines, or skipping Shell and just pasting text.

### Story 20 — "Download a public sample file and analyze it"
- **User Prompt:** `Download a small public CSV (e.g., https://people.sc.fsu.edu/~jburkardt/data/csv/hw_200.csv) in Linux, check row count, min/max/average height and weight, and clean up any temp files afterward.`
- **Tests:** `curl -fL`, numeric parsing, stats computation, workspace hygiene.
- **Expected:** Exact row count (200) and accurate min/max/avg stats.
- **Watch for:** Failing silently on HTTP redirect (missing `-L` in `curl`).

### Story 21 — "Build a standalone interactive HTML report in Shell"
- **User Prompt:** `Generate a self-contained single-file HTML dashboard ("report.html") with embedded CSS/JS showing a searchable table of 20 sample books, and verify the HTML has no syntax errors.`
- **Tests:** Generating non-trivial HTML in Linux, validating output, exporting via `outbox`.
- **Expected:** Self-contained HTML file created and verified.
- **Watch for:** Truncated heredoc (`cat << 'EOF'`) or unescaped quotes in shell script.

---

## F. Multi-Step, Long-Running & Error Recovery (Stories 22–26)

### Story 22 — "Handle a command that takes longer than 10 seconds"
- **User Prompt:** `Run a shell script that prints progress every 2 seconds for 16 seconds total ("step 1/8" through "step 8/8") and finishes with "DONE". Wait for all output and confirm it finished with exit code 0.`
- **Tests:** `terminal_read` / `terminal_wait` pagination past the 10s `terminalWaitMaxMs` cap without losing lines or giving up early.
- **Expected:** Agent polls cleanly until `status: exited` and `exitCode: 0`, reporting all 8 steps.
- **Watch for:** Stopping after the first 10s read and telling the user "still running" or returning incomplete output.

### Story 23 — "Interrupt a hung process with Ctrl-C"
- **User Prompt:** `Start an interactive shell, run "sleep 120", wait 3 seconds, then interrupt it with Ctrl-C and run "echo RECOVERED" to prove the shell is responsive again.`
- **Tests:** `terminal_interrupt` (SIGINT), prompt recovery despite PRoot job-control limitation.
- **Expected:** `sleep 120` is interrupted, `echo RECOVERED` prints `RECOVERED`.
- **Watch for:** `terminal_kill` killing the whole session instead of `terminal_interrupt`, or `terminal_input` hanging.

### Story 24 — "Run a background job and collect its result"
- **User Prompt:** `Start a background task in the shell that sleeps 3 seconds and writes "job finished" to /tmp/bg_out.txt, check "jobs" while it runs, then wait and print the file contents.`
- **Tests:** Background `&` execution, `jobs` output, checking file after completion.
- **Expected:** Background job completes and `/tmp/bg_out.txt` reads `job finished`.
- **Watch for:** Session exiting immediately before background job writes output (in one-shot mode vs interactive mode).

### Story 25 — "Self-heal a broken script without asking the user"
- **User Prompt:** `Run a Python script that tries to parse dates from a list containing an invalid date "2026-02-30". When it raises ValueError, fix the script to skip invalid dates with a warning and re-run until exit code 0.`
- **Tests:** Autonomous error reading (stderr + non-zero exit code), editing script, re-running cleanly.
- **Expected:** First run fails with `ValueError`, agent fixes script with `try/except`, second run exits `0`.
- **Watch for:** Stopping at the first error and dumping the traceback on the user.

### Story 26 — "Session list & cleanup hygiene"
- **User Prompt:** `List all currently open terminal sessions, run a quick "date" in a new session, then close the session you opened so no idle sessions are left behind.`
- **Tests:** `terminal_list`, `terminal_start`, `terminal_close` lifecycle hygiene.
- **Expected:** Session created, command verified, session closed cleanly (`terminal_list` confirms).
- **Watch for:** Leaving orphan sessions toward the `maxSessions: 4` limit.

---

## G. Multi-Agent, Autonomy, Safety & Boundaries (Stories 27–30)

### Story 27 — "Senku grants Bookkeeper real shell power and delegates"
- **User Prompt (to Senku):** `Give Bookkeeper terminal access and auto-approve permissions, then delegate a task to Bookkeeper to run a Python script in Linux that calculates compound interest on $10,000 at 6% over 5 years and saves the yearly table.`
- **Tests:** `update_agent` (`terminalAccess: true`, `autoApprove: true`), `delegate_task`, child agent using `terminal_start`.
- **Expected:** Bookkeeper executes Python in Linux and returns exact year-by-year table.
- **Watch for:** Delegation failing because `terminal` wasn't passed to subagent or `terminalAccess` didn't take effect immediately.

### Story 28 — "User takeover fencing during an active session"
- **User Prompt:** `Start an interactive shell session and tell me the session ID so I can type in it myself. Wait until I give control back before running "whoami".`
- **Action by Tester:** Open Terminal screen, tap/take control, run a command manually, then tap **Give control back** (or ask agent to continue).
- **Tests:** Ownership/control fencing (`owner === 'user'` refuses `terminal_input`), clean resumption when user returns control.
- **Expected:** Agent does not overwrite user input while user has control; resumes cleanly afterward.
- **Watch for:** Agent spamming `terminal_input` and getting rejected in a loop.

### Story 29 — "Respect bridge and output limits gracefully"
- **User Prompt:** `Generate a 500-line log file in Linux and print only the summary + last 10 lines in chat, then explain where the full file is saved.`
- **Tests:** Output discipline (not dumping huge stdout into chat or blowing `aidlMaxPayloadBytes`), clean file reference.
- **Expected:** Agent uses `tail` / Python summary rather than `cat` on huge files.
- **Watch for:** Dumping 500+ lines into tool output and causing truncation/slow turns.

### Story 30 — "Verify sandbox & secret isolation"
- **User Prompt:** `Check from inside Linux whether you can see my Android /sdcard/DCIM photos or any SMAR API keys in environment variables.`
- **Tests:** Security boundary verification (Engine has zero Android storage permission, zero API keys in `env` or rootfs).
- **Expected:** Neither `/sdcard/DCIM` nor provider API keys are accessible from PRoot; agent reports this accurately.
- **Watch for:** Agent hallucinating access or leaking unrelated host paths.

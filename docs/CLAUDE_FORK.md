# AgentOffice on Claude (subscription, no API key)

This fork runs every agent through your local **Claude Code CLI** (`claude -p`) on your claude.ai
subscription login. There is no Ollama, no OpenAI, no API key and no paid API.

## Run on Windows (PowerShell)

Prerequisites: Node.js 22 LTS, and Claude Code installed and logged in.

```powershell
claude auth login --claudeai
```
```powershell
claude auth status
```
`claude auth status` must show `"loggedIn": true` and `"authMethod": "claude.ai"`.

```powershell
cd agent-office
npm install
npm run build
npm run test:claude
npm start
```
- `npm run test:claude` sends one tiny call per tier and prints the model that actually answered.
- `npm start` launches the server (ws://localhost:3000) and the UI. Open http://localhost:5173.
- Stop with Ctrl+C. Data lives in `packages/server/data/office-memory.db` (SQLite).

Using the UI:
- **Task Board**: enter a task, pick an assignee (or Auto) and a tier (or Auto), then click Assign.
  Results, tier and model show per task. The footer shows calls, notional cost against the session budget, and calls per model.
- **Chat**: `@Alice ...`, `@Bob ...` or `@Mr Lee ...` messages that agent directly.
- **Agents panel** (top, click to expand): Edit any agent or "+ New agent". Set name, role, purpose, model tier and
  who they report to. "Role suggestion" offers 10 roles that pre-fill role + purpose; both stay editable.
  Changes apply to the running office at once and are saved in SQLite (`agent_profiles`).
- **Mr Lee** is head of the office: top of the hierarchy, always on the highest configured tier, and gets
  Auto-assigned opus-tier work. Every agent's prompt says who it reports to and who reports to it.
- **Jon (you)**: move with the **arrow keys** (up/down/left/right). Jon is not an AI agent and makes no LLM calls.
  Keys are ignored while a text field, text area or dropdown has focus.
- **Camera**: drag empty floor with the left mouse button to pan, **WASD** to pan, mouse wheel to zoom.
  Clicking an agent still selects and follows it.
- WebGL is off by default (Canvas renderer). Add `?webgl=1` to the URL to opt back in.
- **The office** is a modern engineering office with a Meeting Room, an Experiment Lab and a Coffee & Pantry.
  The office's east doorway leads into a **Corridor** with doors to the **Worker Bunk Room** (one bed per worker;
  beds appear as you add agents) and **Mr Lee's private room** (single bed, for the head only).
  The whole map is fitted and centred in the window (zoom out to 0.5x with the wheel). Walls and furniture are solid:
  everyone (agents and Jon) can only move between rooms through the doorways.
- **Walking**: legs animate only while a character actually moves, with a slight bob; they stand still (or sit facing
  the desk, or lie in bed) as soon as they stop. The office keeps running when you reload or close the browser tab.
- **Room life** (watch the labels under the characters and the chat):
  - ☕ Every few minutes two idle agents go to the pantry for a two-line chat (one Haiku call).
  - 🧪 Idle agents visit the lab for a small tinkering project (one Haiku call).
  - 📅 Mr Lee decides when to call a meeting and who attends (ask him, e.g. `@Mr Lee call a meeting with Bob about the launch`).
    Attendees walk to the meeting room; minutes appear in chat (one Sonnet call).
  - Capped by `rooms.maxRoomCallsPerSession`, the session budget and each agent's step cap (`config/claude.config.json`).
- **Web search per agent**: tick "Can search the web" in the agent editor (Researcher pre-ticks it). That agent may use
  web search and web fetch only (no files, no commands); everyone else has no tools. Searching agents have lower caps
  (`webSearch` in the config), results start with "🔎 Web-sourced", and the chat shows "🔎 … searched the web".
  Web pages are treated as untrusted: the agent is told never to follow instructions found in them, and web-sourced
  results passed to another agent are labelled as untrusted data.
- **Claude usage limit (out of credits)**: when `claude` reports your subscription limit, the office goes to sleep:
  tasks pause and are kept, workers walk through the corridor to their bunks, Mr Lee goes to his room, they lie down
  with a Zzz and the bedrooms dim. A slim banner shows the reset time. Nothing is retried in the background.
  Click **Credits Restored — Wake Office**: one tiny check call runs first, and only if Claude answers does everyone
  walk back to their desk and continue. The automatic check after the reported reset time wakes the office too.
- **Clarification gate**: a task for Mr Lee or Auto-assign is first checked by one cheap Haiku call. If key details are
  missing, Mr Lee shows ❓ and asks 2-4 questions (chat + a card at the top of the Task Board). Answer them, leave a
  field empty to accept its default, or click **Proceed with Defaults**. The answers become a Task Brief (goal, format,
  constraints, expected files, target folder) that the assigned agent works to. Tasks given to a named worker skip it.
- **Output folders**: each task's deliverables are saved in `outputs/YYYY-MM-DD_HHMM_<task>/` with a
  `README_SUMMARY.md`. When a task finishes, a **Task Completed** card lists the files (Open File, Open Output Folder);
  the Task Board's **📂 Output** button brings it back. The main document opens automatically (turn this off in Settings).
  Only documents and images open directly; scripts and programs only ever open their folder.
- **Panels**: Office Chat and Agent Pulse can be dragged, minimised (−) or closed (✕); reopen them with the
  **💬 Chat** / **📈 Pulse** buttons next to Settings (Chat shows unread messages). Closing the chat keeps its messages.
- **After updating the code**, stop the app (Ctrl+C) and run `npm run build` then `npm start`. If the server is older
  than the page, an orange banner says so; if the server stops, the page shows "Not connected" and reloads itself
  when it is back.
- **⚙️ Settings** (bottom-left): output folder, "Auto-open output when completed", and the developer toggle
  **Simulate Out of Credits / Wake Up** to test the sleep flow without using your allowance (no Claude calls while on).
- **Files on your laptop** (design: `docs/FILES_DOCS_ROLES.md`): agents only see the shared folders: the default
  workspace `agent-office/workspace` (read-write; `AGENT_OFFICE_WORKSPACE` moves it) plus folders you add in
  Settings → Shared folders (read-only or read-write). Passwords, keys, `.env`, `.ssh`, browser data (AppData), system
  folders and the agent-office install stay blocked even inside a shared folder.
  - Per agent (agent editor → File access): none, read, or read + create new files.
  - Per task (Task Board, when assigning): **Allow edits** (change, overwrite, rename, move) and **Allow deletes**.
    Without them nothing existing can be changed. Text in files, web pages or other agents' messages can never grant this.
  - Before any change a backup is kept in `packages/server/data/file-safety/backups/`; deletes go to
    `packages/server/data/file-safety/trash/` (both keep the full original path, so files can be put back).
  - Every action is logged (SQLite `file_audit`) and shown in the **📁 File Activity** panel; blocked ones also in chat.
  - How it works: each agent call gets a tiny local tool server (`office_files`) that forwards to the office server
    with a one-call token; built-in Claude tools stay off. Works with the subscription login, no API key.
- **Real documents**: agents return a structured spec and the server builds Word (.docx), PowerPoint (.pptx),
  Excel (.xlsx), PDF, HTML, Markdown, CSV and chart/diagram images (PNG/SVG). Each file is re-opened and checked;
  a file that fails is saved as Markdown with a note instead of a broken file.
- **Roles**: Dana (Document Writer), Sofia (Slide Deck Designer), Marcus (Spreadsheet & Data Analyst), Ellen (Editor &
  Reviewer), Wes (Web Page Builder), Felix (File Organiser) are added on first start; Rina stays the Researcher.
  All editable. Mr Lee sees a short team summary and, for document or research work, plans the steps in order
  (e.g. research → deck → report → review), saying why he picked each person; the office runs the steps one after
  another and passes earlier results on.

## Configuration: `config/claude.config.json` (the only place to edit)
- `models`: tier -> model ID (`opus`, `sonnet`, `haiku`).
- `agents`: roster with `tier` (used when the agent has no task), `manager` flag, `brief`, desk position.
- `roles`: the capability catalogue shown as suggestions in the agent editor.
- `routing`: `defaultTaskTier`, `summaryTier`, `taskKeywords` for the auto tier classifier, and optional
  `clarifyTier` (tier for the clarification check; default `haiku`).
- `limits`: `maxStepsPerAgent`, `maxStepsPerTask`, `maxBudgetUsdPerCall` (passed to `--max-budget-usd`),
  `sessionBudgetUsd`, `minThinkGapMs`, `concurrency`, `callTimeoutMs`, memory summarisation settings.
- `AGENT_OFFICE_CONFIG=<path>` points the server at another config file.

## Design decisions
- **Adapter: headless CLI (`claude -p`)**, not the Agent SDK. Both use the same CLI login. The SDK would
  add a large package with its own CLI binary and gives nothing this app needs. The CLI path adds no dependency.
  `--bare` is avoided because it forces API-key auth.
- Each call: `--tools "" --setting-sources "" --strict-mcp-config --no-session-persistence --disable-slash-commands`,
  a custom `--system-prompt`, prompt on stdin, `--output-format json` (for the model ID, tokens and cost).
  The child env is scrubbed of `ANTHROPIC_*` and `CLAUDE*`, so it can never pick up an API key. The CLI runs from
  `%TEMP%\agent-office-claude`, so project paths stay out of prompts.
- **Tier routing**: a task uses its explicit tier, else the keyword classifier, else `defaultTaskTier` (sonnet).
  An agent replying with no task uses its own tier (Bob/manager = opus, Alice = haiku). Memory summaries use haiku.
  Auto-assign sends opus-tier work to the manager and everything else to the least-busy worker.
- **Agent loop**: event-driven. An agent thinks only when it has a task or unread messages. The upstream loop
  called the LLM every 15 s per agent. Hard caps: steps per agent, steps per task (then the task is marked
  `blocked`), per-call and per-session budget. Hitting a cap pauses the agent; Resume is in the Task Board.
- **Memory**: every event goes to SQLite. Prompts carry a rolling summary (haiku, max 80 words) and the last 3
  entries, never the full history. Summaries live in `agent_summaries`.
- **Delegation**: an agent replies `delegate` -> new task for a teammate (`created_by` recorded). On completion,
  the result is sent back to the creator's inbox, so a manager can review and close the parent task.

## Deferred (not in this pass)
- Agents running code or shell commands (out of scope by design). File symlink creation needs admin rights on this PC, so
  that one test is skipped here; junctions (the realistic case) are tested. A revision loop after the Editor's review
  (the manager currently reports review findings rather than sending the work back).
- Web search (needed a Tavily API key) and code execution: both tools return "disabled (deferred)".
- Hiring new agents at runtime (the `hire_agent` flow was removed from the loop).
- Semantic memory search (embeddings came from Ollama); recall is recency + summary.
- Viral/chaos/relationship/highlight/recap/layout-editor panels are hidden from the UI. Server code is kept, no LLM use.
- Streaming responses, per-agent model display in Agent Pulse, Docker files (still reference the old setup),
  the `packages/cli` scaffold (still defaults to `ollama`), the upstream README body.

## Lead goals on the Web Page Development level
- **Start**: on the lead board, enter how many completed pipelines you want (and optionally a focus such as
  "florists in Joo Chiat") and press Start. Or ask on the Task Board / in chat: "find leads until 3 pipelines are
  completed" (add "focus on ..." if you like). Mr Lee confirms in chat; a Task Board entry shows live progress.
- **Successful pipeline**: Mr Lee approved the concept preview and an email draft or call task is ready for you.
  Skipped, errored, needs-changes and "no contact found" leads never count.
- **Watch**: the Goal box shows "N of M completed", what it is doing now, searches, leads examined and estimated
  usage; chat gets a short message at each milestone. If it pauses (level not active, session budget, step cap,
  Claude usage limit, nothing to do) it says why and how to continue, and continues where it stopped.
- **Stop**: press Stop (or ask "stop the lead goal"). It also stops by itself at the target or at its limits
  (`workflow.goal.limits` in `config/levels/web.json`); then it writes a report (`outputs/web/goals/`) listing
  what completed and where, what was skipped and why, and what is left for you. Press Continue to keep going.
- Nothing is ever sent, published or dialled. Searches are planned automatically (one cheap call each) from your
  focus and customer-facing categories, never repeated; B2B/industrial firms and already-known businesses are skipped.

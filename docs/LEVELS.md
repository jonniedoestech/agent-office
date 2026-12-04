# Design note: a multi-level building, and the Web Page Development level

## What already existed (reused, not rebuilt)
Office with rooms, sleep/usage-limit pause, clarification gate + Task Brief, Mr Lee as head with a role catalogue and
planned sequences, per-agent web search (WebSearch/WebFetch only), server-enforced file access, document rendering,
per-task output folders, SQLite memory. Missing: any notion of levels, a lead pipeline, rubrics, site building/QA,
a headless browser, image editing, outreach drafts and call tasks.

## Level framework
- **One file per level**: `config/levels/<id>.json` = one entry: `id, name, goal, roster, roles (catalogue), map
  (room names, floor tint), stages, tiers, workflow` (+ workflow-specific config such as rubrics). The main office is
  the built-in default level `office` and keeps using `config/claude.config.json` unchanged.
- **Adding a level** = adding a JSON file. Levels that use the normal task flow (Task Board, Mr Lee, roster) need no
  code. A level that needs special machinery names a **workflow plugin** (`"workflow": {"type": "web-leads"}`); plugins
  live in `packages/server/src/levels/workflows/` and are reused by any level that names them.
- **Isolation**: each level is its own Colyseus room (`filterBy level`) with its own SQLite file
  (`data/levels/<id>.db`; the office keeps `office-memory.db`), so agents, tasks, leads, memory and settings never mix.
  Output folders: `outputs/<id>/` (office: `outputs/`). Workspace: `workspace/<id>/` (office: `workspace/`).
- **Only the active level runs**: one active level, persisted in `data/active-level.json`. Rooms of other levels make no
  Claude calls (no thinking, gate, activities or pipeline); characters may still walk. Switching in the UI changes the
  active level and reloads into it.
- **Mr Lee across levels (decision)**: one Mr Lee definition (from the main config) heads every level; each level keeps
  its own memory of him. Because only the active level runs, there is never a second head spending tokens in parallel,
  and you keep one familiar reviewer. A level may still override `head` in its file if it ever needs its own.

## Web Page Development level (`config/levels/web.json`, workflow `web-leads`)
Server-run state machine over a `leads` table (per level DB). Each stage is one narrow agent call (JSON in, JSON out) or a
deterministic server tool, so stages are cheap, testable and cannot skip guardrails. Runs only when you press **Run**.

| Stage | Who | How |
|---|---|---|
| Find | Scout (web) | Web search/fetch only; leads need source URLs; only publicly listed contacts kept |
| Worth it? | Qualifier (web) | Scores the config rubric with reasons + evidence; hard skips (chain/franchise, closed); threshold in config |
| Audit | server + Site Auditor | Headless Edge/Chrome loads the site (desktop + mobile): HTTPS, viewport, overflow, speed, page weight, stale ©, old tech, broken links, contact/CTA, alt text, lang; weighted rubric in config; modern sites are skipped with the reason |
| Priority | server | No website (passed worth-it) first by score, then outdated sites by audit score; never "no site" alone |
| Design brief | Design Researcher (web) | Once per level; stored in level memory + `design-brief.md`; the standard for build and review |
| Build + personalise | Web Builder, Content Personaliser | Static HTML/CSS/JS, no external resources; only sourced facts; unknowns as visible `[[PLACEHOLDER: …]]`; concept-preview banner + `noindex` |
| Images | server (sharp) | Business's own images (with provenance) resized/cropped/optimised locally; otherwise generated labelled placeholders |
| QA | server + QA Reviewer | Headless checks: mobile/desktop layout, placeholders, invented contact/price/claim scan vs facts, links, contrast, console errors, rAF smoothness, reduced-motion, images, banner; one fix round |
| Mr Lee | head | Reviews QA report + facts; approves or sends one fix round |
| Preview | server | Desktop + mobile screenshots (full page) |
| Outreach | Outreach Writer | Email draft (`.md`, `.html`, Outlook-openable `.eml` with screenshots) or a call task; honesty/opt-out checks; PDPA / Spam Control Act / DNC notes (not legal advice) |
| You | you | Open preview and drafts, mark Sent or Needs changes (notes go back to build) |

## Guardrails (enforced in code, not left to the model)
Facts only from recorded sources; QA fails on contact details/prices/claims not in the facts; every image and fact has
provenance; previews carry a concept banner and `noindex` and are never uploaded; nothing is ever sent or dialled (no
mail/telephony code exists); web content is untrusted data; pipeline writes only inside the level's output folder; no
agent file tools in pipeline calls; no API key (subscription `claude -p`, headless browser is your local Edge/Chrome).

## Threats tested
Prompt injection in scraped pages/leads, invented details in a build, missing banner, outreach without opt-out or with
fake urgency, inactive level making calls, level data leaking between levels, paths outside the output folder.

## Goal runs on the web level (design note)

**Problem.** The pipeline only moved while Run was on and a search was typed; with an empty queue it idled silently.
Asking an agent to "find leads until 3 pipelines are completed" got BLOCKED, because agents are text-only.

**Goal** (one at a time, persisted in the level DB setting `web.goal`, survives restarts): target N, optional focus,
limits, baseline (leads already successful before the goal), completed lead ids, leads examined, searches run,
estimated usage, current activity, pause reason, final report. Limits default from `workflow.goal.limits` in
`config/levels/web.json`: max searches, max leads examined, max fix rounds per lead, max estimated USD per goal.

**Successful pipeline** (config `workflow.goal.success`): the lead reached `awaiting_review` (or later `sent` by you)
with Mr Lee's approval recorded and a finished outreach email draft or call task. Skipped, errored, rejected,
needs-changes and "no contact route" leads never count.

**Loop** (inside the existing one-step-per-tick scheduler, so still one lead in production at a time):
1. If the level cannot run, record why (inactive level, session budget, step cap, Claude usage limit, office asleep)
   and say it once in chat and on the board, with how to resume. The room now ticks the plugin even when it cannot
   run, so it can report this; the plugin still makes no calls then.
2. Count completions; stop at the target. Stop at the usage limit. When search/examined limits are used up, finish the
   leads already in the pipeline, then stop and report honestly ("2 of 3: here is why") with a Continue option.
3. Otherwise run the next pipeline step (unchanged stages and guardrails). When nothing is queued, nothing is in
   production and fewer candidates are in progress than still needed, plan the next search with one cheap call
   (haiku) from your focus and a list of customer-facing categories, never repeating an earlier search (deterministic
   fallback if the call fails or repeats). B2B/industrial categories are filtered out at intake; dedupe stays by name,
   phone and website domain.

**Starting.** (a) Goal control on the lead board (target, focus, Start/Stop/Continue). (b) A Task Board request or
chat message such as "find leads until 3 pipelines are completed". Only the room's handlers for YOUR messages call
the plugin's `startGoalFromUser`; agents, web pages and leads cannot reach it. The request is parsed by code (number +
optional "focus on ..."), never by a model, so injected instructions in the request change nothing (limits come from
config). Mr Lee announces the goal; a Task Board task stays open with live progress and completes with the report. If
the web level is not active, the request is answered with how to switch instead of becoming an agent task. Agents on
the level get a capability note (`workflow.agentNote`) so they never claim to be blocked.

**Token care.** Cheapest tiers for finding, qualifying, planning and checking; candidates gathered only as needed;
per-goal usage shown; at start, if the estimate exceeds the remaining session budget you are told (it is never raised
automatically).

**Retry fix.** Retrying a lead whose site could not be loaded clears the failed audit and re-runs it; a guard gives any
qualified/audited lead without a priority a priority or a skip reason, so no lead can sit without a next step.

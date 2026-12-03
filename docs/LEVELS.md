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

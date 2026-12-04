# Design note: pace controller, Live mode and cheaper memory

## What already existed (kept)
Event-driven thinking (only with a task or unread message), `minThinkGapMs`, per-agent step caps, a notional
`sessionBudgetUsd`, room-activity call caps, the usage-limit sleep (backstop after the real limit is hit), lead goals,
rolling memory summaries + the latest few entries.

## Finding: the CLI reports the real allowance
With `--output-format stream-json --verbose`, every `claude -p` call emits a `rate_limit_event` with
`unifiedWindows.five_hour` and `seven_day`: utilization (0..1, whole account incl. Jon's own chats) and `resetsAt`.
So calibration is automatic; a manual entry (type the % from Claude's usage settings) remains as a fallback.

## A. Pace controller (`packages/server/src/usage/`)
- **Ledger** (`data/usage.db`, shared by all levels): every call's tokens in/out, model, tier, notional cost
  (`total_cost_usd`, which already weights Opus > Sonnet > Haiku and cache reads), and kind:
  work | memory | initiative | chat | system.
- **Allowance unit**: notional USD per 1% of each window. Calibration pairs successive CLI readings with office
  spend between them: `usd per %` = office spend / utilization rise (needs a rise of 2+ points; window resets
  re-anchor). Jon's own use in between makes the rise bigger, so the estimate errs on the safe (smaller) side.
  Median of recent samples. Uncalibrated: conservative fixed hourly cap, Live mode unavailable, and the panel says so.
- **Budgets**: weekly office budget = weekly share (60%) x usd/%week; session budget = session share (80%) x usd/%5h;
  hourly budget = min(session / 5 h, weekly / 168 h), x peak factor during optional weekday peak hours
  (21:00-03:00 Singapore). Room chat and initiative calls get small fixed shares of the hourly budget.
- **Decisions** (pure function, simulated-clock tests): hold all calls when the account total in either window is
  within the safety margin of 100%, or the office reached its weekly or 5-hour share, or its spend in the last hour
  reached the hourly budget. Each hold has a reason and a resume time. Headroom in the current hour sets the pace:
  more headroom, shorter gaps between thoughts; less headroom, longer gaps. The usage-limit sleep stays as backstop.
- **Tiers**: background thinking (no task: replies, initiative, room chat, memory upkeep) never uses Opus.
- **UI**: usage panel (office use this session/week vs targets, account totals, pace, time left at this pace, next
  resets, calibration status, settings, why the office is slowed or resting).
- When calibrated, the old notional `sessionBudgetUsd` no longer stops the office (the real-allowance budget replaces
  it); uncalibrated it still applies.

## B. Live mode
Setting: Eco (default, today's behaviour) or Live. Live = a beat per agent (15 s, per-agent override). A beat is
plain code: if something changed (message, task, goal/pipeline, a due duty) the normal think runs; otherwise, rarely
(per-agent minimum interval) and only with budget headroom, a tiny Haiku "initiative" call (very small prompt, output
capped) that can say one short line or write a note. Live needs calibration and drops back to Eco when the pace is
tight. Pantry/lab chat has its own small share and is stored as chatter, never as work memory.

## C. Memory
- Kept: short rolling summary + latest few entries. Fixed: new messages were saved to memory before "recent" was
  loaded, so they appeared twice in every request.
- **Notes file per agent** (`data/notes/<level>/<agent>.md`, plain text): decisions, Jon's preferences, results,
  lessons. Written by code at clear moments (task finished, meeting decision, Jon's stated preference, a rejected
  review's reason, an initiative note), never chatter. Near-duplicates are skipped; over the size limit the file is
  merged and shortened by one Haiku call when the budget allows (oldest low-value lines trimmed if it cannot).
- **Keyword search**: SQLite full-text index over notes and past memories; only the top 3 relevant items go into a
  request. Semantic search is added only if keyword search misses things on a test set.
- Tokens per request are measured before and after.

## Measured (real run, 5 Dec 2026)
- Calibration from Claude's own readings: 1% of the 5-hour window ≈ $0.0196 notional (one sample, from 87%→89%
  while the office spent $0.039). The week stayed at 54%, so the week size is still the cautious assumption.
- Same task, same agent, Haiku, old vs new memory: 1,216 vs 1,372 input tokens (+13%). The new request carried the
  earlier bakery tips and Jon's "short answers" preference and the answer used them; the old one could not see them.
  Fixed during the run: a note that was already in "Recent" was being sent twice (1,438 → 1,372).
- Real work calls in the run: Sonnet tasks 1,790–2,747 input tokens (5,960 with a web search), Haiku reply 1,684.
  About 1,000 of each is the fixed instructions; memory is 150–350.

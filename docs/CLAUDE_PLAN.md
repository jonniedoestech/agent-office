# Claude fork: plan (first pass)

## Existing LLM layer (what we found)
- `core/src/agent/InferenceAdapter.ts`: interface `complete(CompletionRequest) -> CompletionResponse`
  (`content`, optional `toolCalls`, `usage {prompt, completion}`, `latency`). `stream/embed/listModels` optional.
- `adapters/src/OllamaAdapter.ts` + `OpenAICompatibleAdapter.ts`: HTTP adapters. `PromptBuilder.ts` is unused by the server.
- `core/src/agent/Agent.ts` `think()`: builds one large user prompt, calls `adapter.complete`, regex-parses a JSON decision.
- `server/src/rooms/OfficeRoom.ts`: hardcodes `new OllamaAdapter(...)`, model `llama3.2:latest`; a 100 ms loop
  re-runs `think()` for every agent 15 s after the last one, whether or not there is anything to do (no step or budget cap).
- `server/src/memory/MemoryStore.ts`: SQLite memories/tasks; embeddings via Ollama `/api/embeddings`.
- `server/src/tools/ToolExecutor.ts`: `web_search` needs a Tavily API key; `code_execute` runs `new Function` code.

## Adapter choice
Headless CLI: `claude -p` spawned per call. It works with the claude.ai subscription login, and real calls on Haiku,
Sonnet and Opus succeeded. It adds no npm dependency. The Agent SDK runs the same CLI binary and uses the same auth,
so it would add a large package and no capability we need here.
Flags: `--model <id> --output-format json --system-prompt <s> --tools "" --setting-sources "" --strict-mcp-config
--no-session-persistence --disable-slash-commands --max-budget-usd <cap>`. Prompt via stdin (avoids Windows quoting).
`--bare` is NOT usable: it forces API-key auth. The child env is scrubbed of `ANTHROPIC_API_KEY`, `ANTHROPIC_*`
and `CLAUDE_CODE_*` so it can never fall back to a paid key or inherit host-app settings.

## Interface the Claude adapter satisfies
`ClaudeCliAdapter implements InferenceAdapter`:
- `provider = 'claude-cli'`, `isLocal = false`
- `complete({model, messages, maxTokens?}) -> {content, usage:{prompt, completion}, latency, model, costUsd}`
  - `system` messages -> `--system-prompt`; other messages -> stdin transcript.
  - `model` = full model ID from config; response `model` = actual ID reported by the CLI (`modelUsage`).
- Concurrency semaphore, per-call timeout, per-call `--max-budget-usd`, error when `is_error` is true.
- `CompletionResponse` gains optional `model?` and `costUsd?` (non-breaking).

## Files
| File | Change |
|---|---|
| `config/claude.config.json` | NEW. The only place for tier -> model ID, agent roster + tiers, routing keywords, limits |
| `adapters/src/ClaudeCliAdapter.ts` | NEW adapter. Delete Ollama/OpenAI adapters + examples |
| `core/src/agent/InferenceAdapter.ts`, `AgentConfig.ts` | optional `model/costUsd`; provider `claude-cli`; `tier` |
| `core/src/agent/Agent.ts` | short static system prompt + small dynamic user prompt; memory = rolling summary + last 3; `complete` action |
| `server/src/config.ts` | NEW. Load + validate config; `pickTier()` router |
| `server/src/rooms/OfficeRoom.ts` | use adapter; event-driven thinking (only with task/unread message); step + budget caps; task lifecycle |
| `server/src/memory/MemoryStore.ts` | drop Ollama embeddings; tasks get `tier/model/result/created_by`; `agent_summaries` table |
| `server/src/tools/ToolExecutor.ts` | drop Tavily; `web_search`/`code_execute` disabled (deferred) |
| `server/src/schema/OfficeState.ts` + `ui/src/game/schema.ts` | AgentState gets `model` + `steps` |
| `ui/src/components/TaskBoard.tsx` | tier picker, result + model per task, usage line |
| `ui/src/App.tsx` | keep core panels only |
| `scripts/start.mjs`, `scripts/claude-smoke.mjs` | NEW. Windows-safe start; tier smoke test |

## Routing rule
- Agent with a task: tier = task tier (explicit from the UI, else keyword classifier, else `defaultTaskTier`).
- Agent with no task but unread messages: agent's own `tier` (manager = opus, others = haiku).
- Memory summarisation: `summaryTier` (haiku).

## Limits (all in config)
`maxStepsPerAgent`, `maxStepsPerTask`, `maxBudgetUsdPerCall`, `sessionBudgetUsd`, `minThinkGapMs`, `concurrency`,
`callTimeoutMs`. Costs are the CLI's notional `total_cost_usd`. On a subscription they count against usage
limits rather than being billed, so we use them as a budget proxy.

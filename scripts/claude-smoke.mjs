// Smoke test: one tiny billed call per model tier via the logged-in Claude Code CLI.
// Plain Node ESM, no dependencies.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const config = JSON.parse(
    readFileSync(new URL('../config/claude.config.json', import.meta.url), 'utf-8'),
);

// Only the subscription login may be used: strip API keys and related overrides.
const env = {};
for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase();
    if (upper.startsWith('ANTHROPIC_') || upper.startsWith('CLAUDE')) continue;
    if (upper === 'USE_LOCAL_OAUTH' || upper === 'USE_STAGING_OAUTH') continue;
    env[key] = value;
}

function runTier(tier, modelId) {
    const args = [
        '-p',
        '--model', modelId,
        '--output-format', 'json',
        '--system-prompt', 'Reply with exactly the word: pong',
        '--tools', '',
        '--setting-sources', '',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--disable-slash-commands',
        '--max-budget-usd', '0.05',
    ];

    return new Promise((resolve) => {
        const child = spawn(config.claudeBin, args, { env, shell: false });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('error', (err) => resolve({ tier, modelId, error: err.message }));
        child.on('close', (code) => {
            let json;
            try {
                json = JSON.parse(stdout);
            } catch {
                resolve({
                    tier, modelId,
                    error: `non-JSON output (exit ${code}): ${(stderr || stdout).trim().slice(0, 300)}`,
                });
                return;
            }
            resolve({ tier, modelId, json });
        });
        child.stdin.end('ping');
    });
}

const results = [];
for (const [tier, modelId] of Object.entries(config.models)) {
    results.push(await runTier(tier, modelId));
}

let anyError = false;
for (const r of results) {
    if (r.error) {
        anyError = true;
        console.log(`${r.tier}\t${r.modelId}\tERROR\t${r.error}`);
        continue;
    }
    const j = r.json;
    if (j.is_error) anyError = true;
    const usage = j.usage ?? {};
    const inputTokens = (usage.input_tokens ?? 0)
        + (usage.cache_creation_input_tokens ?? 0)
        + (usage.cache_read_input_tokens ?? 0);
    const outputTokens = usage.output_tokens ?? 0;
    console.log([
        r.tier,
        r.modelId,
        Object.keys(j.modelUsage ?? {}).join(','),
        j.is_error,
        String(j.result ?? '').trim(),
        inputTokens,
        outputTokens,
        j.duration_ms,
    ].join('\t'));
}

process.exit(anyError ? 1 : 0);

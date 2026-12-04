import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { InferenceAdapter, CompletionRequest, CompletionResponse, UsageLimitError, RateLimitReading } from '@agent-office/core';

/** Claude's window readings from a rate_limit_event line (stream-json). */
export function parseRateLimit(ev: any, at: number): RateLimitReading | null {
    const w = ev?.rate_limit_info?.unifiedWindows;
    if (!w) return null;
    const win = (x: any) => (x && Number.isFinite(Number(x.utilization))
        ? { util: Number(x.utilization), resetsAt: Number.isFinite(Number(x.resetsAt)) ? Number(x.resetsAt) * 1000 : null } : undefined);
    const r: RateLimitReading = { at, fiveHour: win(w.five_hour), sevenDay: win(w.seven_day) };
    return r.fiveHour || r.sevenDay ? r : null;
}

/** stream-json output: the final result line, plus the last usage-window reading. Plain JSON output still works. */
export function parseCliOutput(raw: string, at: number): { result: any | null; rateLimit: RateLimitReading | null } {
    let result: any = null, rateLimit: RateLimitReading | null = null;
    for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t.startsWith('{')) continue;
        let ev: any;
        try { ev = JSON.parse(t); } catch { continue; }
        if (ev?.type === 'rate_limit_event') rateLimit = parseRateLimit(ev, at) || rateLimit;
        else if (ev?.type === 'result' || ('result' in (ev || {}) && 'is_error' in (ev || {}))) result = ev;
    }
    if (!result) { try { const whole = JSON.parse(raw); if (whole && typeof whole === 'object' && !Array.isArray(whole)) result = whole; } catch { /* not JSON */ } }
    return { result, rateLimit };
}

/** Patterns the CLI uses when the claude.ai subscription limit is hit (not the per-call --max-budget-usd cap). */
const USAGE_LIMIT_RE = /usage limit|hit your limit|limit reached|limit will reset|rate[_ ]?limit|too many requests|\b429\b/i;

export function classifyCliError(json: any): UsageLimitError | null {
    const text = [json?.result, json?.terminal_reason, json?.error, json?.api_error_status].filter(Boolean).join(' ');
    if (/budget/i.test(text) && !/usage limit|hit your limit/i.test(text)) return null;
    if (!(USAGE_LIMIT_RE.test(text) || Number(json?.api_error_status) === 429)) return null;
    // Older CLIs: "Claude AI usage limit reached|<epoch seconds>"; newer: "... resets 5pm (Asia/Singapore)".
    const raw = String(json?.result || '');
    const epoch = raw.match(/\|(\d{10})\b/);
    const resets = raw.match(/resets?\s+([^.\n]+)/i);
    const resetAt = epoch ? new Date(Number(epoch[1]) * 1000).toISOString() : resets ? resets[1].trim() : null;
    return new UsageLimitError(raw.split('|')[0].trim() || 'Claude usage limit reached', resetAt);
}

export interface ClaudeCliOptions {
    /** CLI binary name or absolute path. Default: 'claude' (resolved via PATH; claude.exe on Windows). */
    bin?: string;
    /** Max simultaneous CLI processes. */
    concurrency?: number;
    /** Kill a call after this many ms. */
    timeoutMs?: number;
    /** Passed to --max-budget-usd on every call (hard per-call cap). */
    maxBudgetUsdPerCall?: number;
    /** Called with Claude's usage-window reading after each call that reports one (for the pace controller). */
    onRateLimit?: (r: RateLimitReading) => void;
    /** Extra args placed before the CLI flags (e.g. a script path when bin is node). Default none. */
    binArgs?: string[];
}

/**
 * InferenceAdapter backed by the headless Claude Code CLI (`claude -p`).
 * Auth is whatever the local CLI is logged in with (claude.ai subscription via `claude auth login`).
 * The child env is scrubbed so it can never fall back to an API key or inherit a host app's settings.
 */
export class ClaudeCliAdapter implements InferenceAdapter {
    public readonly provider = 'claude-cli';
    public readonly isLocal = false;

    private active = 0;
    private queue: Array<() => void> = [];
    private readonly bin: string;
    private readonly concurrency: number;
    private readonly timeoutMs: number;
    private readonly maxBudget: number;
    private readonly binArgs: string[];
    private readonly onRateLimit?: (r: RateLimitReading) => void;
    /**
     * Dev toggle "Simulate Out of Credits": every call fails exactly like a real subscription limit,
     * but no claude process is started, so testing the sleep flow costs nothing.
     */
    public simulateUsageLimit = false;

    constructor(opts: ClaudeCliOptions = {}) {
        this.bin = opts.bin || 'claude';
        this.concurrency = Math.max(1, opts.concurrency ?? 2);
        this.timeoutMs = opts.timeoutMs ?? 120_000;
        this.maxBudget = opts.maxBudgetUsdPerCall ?? 0.5;
        this.binArgs = opts.binArgs || [];
        this.onRateLimit = opts.onRateLimit;
    }

    static cleanEnv(src: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
        const env: NodeJS.ProcessEnv = {};
        for (const [k, v] of Object.entries(src)) {
            const u = k.toUpperCase();
            if (u.startsWith('ANTHROPIC_') || u.startsWith('CLAUDE') || u === 'USE_LOCAL_OAUTH' || u === 'USE_STAGING_OAUTH') continue;
            env[k] = v;
        }
        // Keep a custom config dir if the user deliberately set one.
        if (src.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = src.CLAUDE_CONFIG_DIR;
        return env;
    }

    private static dir?: string;
    static neutralDir(): string {
        if (!ClaudeCliAdapter.dir) {
            ClaudeCliAdapter.dir = path.join(os.tmpdir(), 'agent-office-claude');
            fs.mkdirSync(ClaudeCliAdapter.dir, { recursive: true });
        }
        return ClaudeCliAdapter.dir;
    }

    private async acquire(): Promise<void> {
        if (this.active < this.concurrency) { this.active++; return; }
        await new Promise<void>(resolve => this.queue.push(resolve));
        this.active++;
    }

    private release() {
        this.active--;
        const next = this.queue.shift();
        if (next) next();
    }

    async complete(request: CompletionRequest): Promise<CompletionResponse> {
        if (this.simulateUsageLimit) throw new UsageLimitError('Simulated usage limit (dev toggle): no Claude call was made', null);
        const system = request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        const convo = request.messages.filter(m => m.role !== 'system');
        const stdin = convo.length === 1
            ? convo[0].content
            : convo.map(m => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n\n');

        // Tools are off unless the caller opts into web-only tools for this call.
        const tools = request.webTools ? 'WebSearch,WebFetch' : '';
        // Built-in tools: web only when asked. MCP tools: only the servers given for this call, only the named tools.
        const allowed = [...(request.webTools ? ['WebSearch', 'WebFetch'] : []), ...(request.allowedMcpTools || [])];
        const mcp = request.mcpServers && Object.keys(request.mcpServers).length ? ['--mcp-config', JSON.stringify({ mcpServers: request.mcpServers })] : [];
        const args = [
            ...this.binArgs,
            '-p',
            '--model', request.model,
            '--output-format', 'stream-json', '--verbose',
            '--system-prompt', system || 'You are a helpful assistant.',
            '--tools', tools,
            ...(allowed.length ? ['--allowedTools', allowed.join(',')] : []),
            ...mcp,
            '--setting-sources', '',
            '--strict-mcp-config',
            '--no-session-persistence',
            '--disable-slash-commands',
            '--max-budget-usd', String(request.maxBudgetUsd ?? this.maxBudget),
        ];

        await this.acquire();
        const start = Date.now();
        try {
            const raw = await this.run(args, stdin, request.timeoutMs);
            const parsed = parseCliOutput(raw, Date.now());
            if (parsed.rateLimit && this.onRateLimit) { try { this.onRateLimit(parsed.rateLimit); } catch { /* never break a call */ } }
            const json: any = parsed.result;
            if (!json) {
                const limit = classifyCliError({ result: raw });
                if (limit) throw limit;
                throw new Error(`claude CLI returned no result: ${raw.slice(0, 200)}`);
            }
            if (json.is_error) {
                const limit = classifyCliError(json);
                if (limit) throw limit;
                throw new Error(`claude CLI error: ${json.result || json.terminal_reason || 'unknown'}`);
            }
            const u = json.usage || {};
            const models = Object.keys(json.modelUsage || {});
            return {
                content: String(json.result ?? ''),
                usage: {
                    prompt: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
                    completion: u.output_tokens || 0,
                },
                latency: Date.now() - start,
                model: models[0] || request.model,
                costUsd: Number(json.total_cost_usd || 0),
                toolTurns: Math.max(0, Number(json.num_turns || 1) - 1),
            };
        } finally {
            this.release();
        }
    }

    private run(args: string[], stdin: string, timeoutOverride?: number): Promise<string> {
        const timeoutMs = Math.max(1000, timeoutOverride ?? this.timeoutMs);
        return new Promise((resolve, reject) => {
            // shell:false — claude is a native .exe on Windows, and avoiding the shell avoids quoting bugs.
            const child = spawn(this.bin, args, {
                // Neutral cwd: the CLI always adds cwd/OS/git info to the prompt; keep project paths out of it.
                cwd: ClaudeCliAdapter.neutralDir(),
                // Pages of file text (~15k tokens) must fit in one MCP result.
                env: { ...ClaudeCliAdapter.cleanEnv(), MAX_MCP_OUTPUT_TOKENS: '50000' },
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
            let out = '';
            let err = '';
            const timer = setTimeout(() => {
                child.kill();
                reject(new Error(`claude CLI timed out after ${timeoutMs} ms`));
            }, timeoutMs);
            child.stdout.setEncoding('utf8').on('data', d => { out += d; });
            child.stderr.setEncoding('utf8').on('data', d => { err += d; });
            child.on('error', e => {
                clearTimeout(timer);
                reject(new Error(`Could not start '${this.bin}': ${e.message}. Is Claude Code installed and on PATH?`));
            });
            child.on('close', () => {
                clearTimeout(timer);
                // The CLI prints a JSON result even on auth/API errors (exit code 1), so prefer stdout.
                if (out.trim()) resolve(out.trim());
                else reject(classifyCliError({ result: err }) || new Error(`claude CLI produced no output. stderr: ${err.slice(0, 300)}`));
            });
            child.stdin.end(stdin, 'utf8');
        });
    }
}

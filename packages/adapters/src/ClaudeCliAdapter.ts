import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { InferenceAdapter, CompletionRequest, CompletionResponse } from '@agent-office/core';

export interface ClaudeCliOptions {
    /** CLI binary name or absolute path. Default: 'claude' (resolved via PATH; claude.exe on Windows). */
    bin?: string;
    /** Max simultaneous CLI processes. */
    concurrency?: number;
    /** Kill a call after this many ms. */
    timeoutMs?: number;
    /** Passed to --max-budget-usd on every call (hard per-call cap). */
    maxBudgetUsdPerCall?: number;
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

    constructor(opts: ClaudeCliOptions = {}) {
        this.bin = opts.bin || 'claude';
        this.concurrency = Math.max(1, opts.concurrency ?? 2);
        this.timeoutMs = opts.timeoutMs ?? 120_000;
        this.maxBudget = opts.maxBudgetUsdPerCall ?? 0.5;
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
        const system = request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        const convo = request.messages.filter(m => m.role !== 'system');
        const stdin = convo.length === 1
            ? convo[0].content
            : convo.map(m => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`).join('\n\n');

        const args = [
            '-p',
            '--model', request.model,
            '--output-format', 'json',
            '--system-prompt', system || 'You are a helpful assistant.',
            '--tools', '',
            '--setting-sources', '',
            '--strict-mcp-config',
            '--no-session-persistence',
            '--disable-slash-commands',
            '--max-budget-usd', String(this.maxBudget),
        ];

        await this.acquire();
        const start = Date.now();
        try {
            const raw = await this.run(args, stdin);
            let json: any;
            try {
                json = JSON.parse(raw);
            } catch {
                throw new Error(`claude CLI returned non-JSON output: ${raw.slice(0, 200)}`);
            }
            if (json.is_error) {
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
            };
        } finally {
            this.release();
        }
    }

    private run(args: string[], stdin: string): Promise<string> {
        return new Promise((resolve, reject) => {
            // shell:false — claude is a native .exe on Windows, and avoiding the shell avoids quoting bugs.
            const child = spawn(this.bin, args, {
                // Neutral cwd: the CLI always adds cwd/OS/git info to the prompt; keep project paths out of it.
                cwd: ClaudeCliAdapter.neutralDir(),
                env: ClaudeCliAdapter.cleanEnv(),
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
            let out = '';
            let err = '';
            const timer = setTimeout(() => {
                child.kill();
                reject(new Error(`claude CLI timed out after ${this.timeoutMs} ms`));
            }, this.timeoutMs);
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
                else reject(new Error(`claude CLI produced no output. stderr: ${err.slice(0, 300)}`));
            });
            child.stdin.end(stdin, 'utf8');
        });
    }
}

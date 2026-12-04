import { ToolDefinition } from './AgentConfig';

export interface LLMMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

export interface ToolCall {
    name: string;
    params: any;
}

export interface CompletionRequest {
    model: string;
    messages: LLMMessage[];
    tools?: ToolDefinition[];
    temperature?: number;
    maxTokens?: number;
    /** Allow ONLY web search + web fetch for this call (no files, no commands). Default: no tools. */
    webTools?: boolean;
    /** Per-call budget cap override (USD, notional). */
    maxBudgetUsd?: number;
    /** Per-call time limit override (ms), e.g. for web research that legitimately takes longer. */
    timeoutMs?: number;
    /** Local MCP servers for this call only (e.g. the office file tools), and the exact tool names allowed. */
    mcpServers?: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
    allowedMcpTools?: string[];
}

/** Claude's usage windows as reported with a call (utilization 0..1 of the whole account, reset as epoch ms). */
export interface RateLimitReading {
    at: number;
    fiveHour?: { util: number; resetsAt: number | null };
    sevenDay?: { util: number; resetsAt: number | null };
}

/** Thrown when the provider reports the subscription/usage limit is reached. Never retry automatically. */
export class UsageLimitError extends Error {
    readonly kind = 'usage_limit';
    constructor(message: string, public readonly resetAt: string | null = null) {
        super(message);
        this.name = 'UsageLimitError';
    }
}

export interface CompletionResponse {
    content: string;
    toolCalls?: ToolCall[];
    usage: { prompt: number; completion: number };
    latency: number;
    /** Actual model ID that served the call (as reported by the provider). */
    model?: string;
    /** Notional cost reported by the provider, used as a budget proxy. */
    costUsd?: number;
    /** Tool round-trips used (web search/fetch), 0 when no tools ran. */
    toolTurns?: number;
}

export interface InferenceAdapter {
    readonly provider: string;
    readonly isLocal: boolean;

    complete(request: CompletionRequest): Promise<CompletionResponse>;
    stream?(request: CompletionRequest): AsyncIterable<string>;
    embed?(text: string): Promise<number[]>;
    listModels?(): Promise<string[]>;
}

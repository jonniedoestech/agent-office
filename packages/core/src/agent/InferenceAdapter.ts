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
}

export interface InferenceAdapter {
    readonly provider: string;
    readonly isLocal: boolean;

    complete(request: CompletionRequest): Promise<CompletionResponse>;
    stream?(request: CompletionRequest): AsyncIterable<string>;
    embed?(text: string): Promise<number[]>;
    listModels?(): Promise<string[]>;
}

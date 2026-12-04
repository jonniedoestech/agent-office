import type { Database } from 'sqlite';
import type { Client } from 'colyseus';
import type { LevelDef } from '../registry';
import type { AgentSpec, Tier } from '../../config';

/** What a level's room offers a workflow plugin. Plugins never touch Claude, files or the network except through this. */
export interface LevelServices {
    level: LevelDef;
    /** The level's own SQLite database (plugins create their own tables). */
    db(): Database;
    /** The level's output folder root (inside it, plugins may write). */
    outputRoot(): string;
    /** True only when this level is the active one and the office is not paused or asleep. */
    canRun(): boolean;
    agents(): AgentSpec[];
    head(): AgentSpec | undefined;
    /** One narrow agent call: persona + instructions, JSON-shaped text back. Never retries; pauses the office on a usage limit. */
    callAgent(agentId: string, req: { system: string; prompt: string; tier?: Tier; web?: boolean; purpose: string; maxBudgetUsd?: number; timeoutMs?: number }):
        Promise<{ ok: true; text: string; costUsd?: number } | { ok: false; error: string; usageLimit?: boolean }>;
    /** Why the level can or cannot run right now (so a plugin can say why it is idle instead of going quiet). */
    status(): {
        active: boolean; paused: boolean; asleep: boolean;
        pauseReason: string | null; pauseMessage: string; resetAt: string | null;
        budgetUsd: number; usedUsd: number;
    };
    /** A Task Board task owned by the workflow (never queued to an agent, so no agent thinks about it). */
    createUserTask(title: string): Promise<number>;
    updateUserTask(id: number, update: { status?: 'in_progress' | 'completed' | 'blocked'; result?: string }): Promise<void>;
    setActivity(agentId: string, label: string): void;
    say(agentId: string, text: string): void;
    chat(sender: string, text: string): void;
    broadcast(type: string, payload: unknown): void;
    getSetting(key: string): Promise<string | undefined>;
    setSetting(key: string, value: string): Promise<void>;
    /** Who outreach is from (Settings); missing values are returned empty and must be shown as placeholders. */
    sender(): Promise<{ name: string; email: string; phone: string; business: string }>;
    openPath(target: string): void;
}

export interface WorkflowPlugin {
    init(): Promise<void>;
    /** Called about every 2 s while the level is active; must return quickly and never run two steps at once. */
    tick(): Promise<void>;
    /** UI actions for this workflow ({ action, ... }). */
    onMessage(client: Client, message: any): Promise<void>;
    /** State for the UI (board). */
    snapshot(): Promise<unknown>;
    /**
     * Jon's own Task Board request or chat message, offered to the workflow before any agent sees it.
     * Only the room's handlers for user messages call this; agent output and web content can never reach it.
     * Returns true when the workflow handled the request (then no agent task is created).
     */
    handleUserRequest?(text: string, ctx: { source: 'task' | 'chat' }): Promise<boolean>;
}

export type WorkflowFactory = (svc: LevelServices) => WorkflowPlugin;

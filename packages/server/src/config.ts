import fs from 'fs';
import path from 'path';

export type Tier = 'opus' | 'sonnet' | 'haiku';
export const TIERS: Tier[] = ['haiku', 'sonnet', 'opus']; // cheapest first

export interface AgentSpec {
    id: string;
    name: string;
    role: string;
    tier: Tier;
    manager?: boolean;
    /** Head of the office: top of the hierarchy, always runs on the highest tier. */
    head?: boolean;
    /** id of the agent this one reports to. */
    reportsTo?: string;
    /** May use web search/fetch (and nothing else). */
    webSearch?: boolean;
    fileAccess?: 'none' | 'read' | 'create';
    docTypes?: string[];
    whenToUse?: string;
    brief: string;
    x: number;
    y: number;
}

/** Most capable tier in the configured tier order. */
export const HIGHEST_TIER: Tier = TIERS[TIERS.length - 1];

export interface PlayerSpec {
    id: string;
    name: string;
    x: number;
    y: number;
}

export interface ClaudeConfig {
    claudeBin: string;
    models: Record<Tier, string>;
    /** Extra args before the CLI flags (e.g. a script path when claudeBin is node). Optional. */
    claudeBinArgs?: string[];
    agents: AgentSpec[];
    /** Capability catalogue: pre-built roles offered as suggestions in the agent editor. */
    roles?: Array<{ role: string; tier: Tier; webSearch?: boolean; fileAccess?: 'none' | 'read' | 'create'; docTypes?: string[]; whenToUse: string; brief: string }>;
    player?: PlayerSpec;
    rooms: {
        firstActivityDelayMs: number;
        gossipEveryMs: number;
        tinkerEveryMs: number;
        gatherTimeoutMs: number;
        activityHoldMs: number;
        /** Hard cap on extra Claude calls from gossip/tinkering/meetings per session. */
        maxRoomCallsPerSession: number;
        casualTier: Tier;
        meetingTier: Tier;
    };
    /** Tighter limits for agents allowed to search the web. */
    webSearch: {
        maxStepsPerAgent: number;
        maxStepsPerTask: number;
        maxBudgetUsdPerCall: number;
    };
    routing: {
        defaultTaskTier: Tier;
        summaryTier: Tier;
        /** Tier for the manager's clarification check (cheapest that does it reliably). Default haiku. */
        clarifyTier?: Tier;
        taskKeywords: Partial<Record<Tier, string[]>>;
    };
    limits: {
        maxStepsPerAgent: number;
        maxStepsPerTask: number;
        maxBudgetUsdPerCall: number;
        sessionBudgetUsd: number;
        minThinkGapMs: number;
        concurrency: number;
        callTimeoutMs: number;
        summariseAfterMemories: number;
        keepRecentMemories: number;
        maxResultChars: number;
    };
}

function findConfig(): string {
    const candidates = [
        process.env.AGENT_OFFICE_CONFIG,
        path.resolve(__dirname, '../../../config/claude.config.json'), // packages/server/dist -> repo root
        path.resolve(process.cwd(), 'config/claude.config.json'),
        path.resolve(process.cwd(), '../../config/claude.config.json'),
    ].filter(Boolean) as string[];
    const found = candidates.find(p => fs.existsSync(p));
    if (!found) throw new Error(`config/claude.config.json not found. Tried:\n${candidates.join('\n')}`);
    return found;
}

export function loadConfig(): ClaudeConfig & { path: string } {
    const file = findConfig();
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as ClaudeConfig;
    for (const t of TIERS) {
        if (!cfg.models?.[t]) throw new Error(`claude.config.json: models.${t} is missing`);
    }
    for (const a of cfg.agents) {
        if (!TIERS.includes(a.tier)) throw new Error(`claude.config.json: agent ${a.id} has unknown tier '${a.tier}'`);
    }
    return { ...cfg, path: file };
}

export function isTier(x: unknown): x is Tier {
    return typeof x === 'string' && (TIERS as string[]).includes(x);
}

/** Cheapest tier that can do the task well, from keyword hints; explicit tier wins. */
export function classifyTaskTier(cfg: ClaudeConfig, title: string, explicit?: unknown): Tier {
    if (isTier(explicit)) return explicit;
    const t = title.toLowerCase();
    // Check the expensive tier first so "plan a list" still goes to opus.
    for (const tier of ['opus', 'haiku'] as Tier[]) {
        if ((cfg.routing.taskKeywords[tier] || []).some(k => t.includes(k.toLowerCase()))) return tier;
    }
    return cfg.routing.defaultTaskTier;
}

import fs from 'fs';
import path from 'path';
import { ClaudeConfig, AgentSpec, Tier, isTier } from '../config';

/**
 * Levels of the building. Each level is ONE file: config/levels/<id>.json. Adding a level needs no code unless it
 * names a workflow plugin that does not exist yet. The main office is the built-in default level "office", which keeps
 * using config/claude.config.json exactly as before.
 */
export interface LevelDef {
    id: string;
    name: string;
    goal: string;
    /** Agents of this level (the head, Mr Lee, is added from the main config unless `head` is given here). */
    roster: AgentSpec[];
    /** Capability catalogue for this level (agent-editor suggestions, Mr Lee's choices). */
    roles: NonNullable<ClaudeConfig['roles']>;
    /** Map: room names and a floor tint. The floor plan itself is shared. */
    map?: { roomNames?: Record<string, string>; tint?: string; label?: string };
    /** Workflow stages shown on the level's board, in order. */
    stages?: Array<{ id: string; label: string }>;
    /** Tier per workflow step (configurable). */
    tiers?: Record<string, Tier>;
    /** Optional workflow plugin and its settings (rubrics, checklists, limits...). */
    workflow?: { type: string; [k: string]: unknown };
    /** Optional own head instead of the shared Mr Lee. */
    head?: AgentSpec;
}

export const DEFAULT_LEVEL_ID = 'office';

export function levelsDir(cfgPath: string): string {
    return path.join(path.dirname(cfgPath), 'levels');
}

/** Validate one level file; throws with a clear message on mistakes (so a bad file never half-loads). */
export function parseLevel(raw: any, file = 'level'): LevelDef {
    const fail = (m: string) => { throw new Error(`${file}: ${m}`); };
    if (!raw || typeof raw !== 'object') fail('not a JSON object');
    const id = String(raw.id || '');
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(id)) fail('id must be lowercase letters, digits or dashes (2-31 chars)');
    if (id === DEFAULT_LEVEL_ID) fail(`"${DEFAULT_LEVEL_ID}" is the built-in main office`);
    if (!raw.name) fail('name is required');
    const roster: AgentSpec[] = Array.isArray(raw.roster) ? raw.roster : [];
    const ids = new Set<string>();
    for (const a of roster) {
        if (!a?.id || !a?.name || !a?.role) fail('every roster agent needs id, name and role');
        if (!isTier(a.tier)) fail(`agent ${a.id}: tier must be haiku, sonnet or opus`);
        if (ids.has(a.id)) fail(`duplicate agent id ${a.id}`);
        ids.add(a.id);
        a.x = Number(a.x) || 10; a.y = Number(a.y) || 16; a.brief = String(a.brief || '');
    }
    if (raw.tiers) for (const [k, t] of Object.entries(raw.tiers)) if (!isTier(t)) fail(`tiers.${k} must be haiku, sonnet or opus`);
    return {
        id, name: String(raw.name), goal: String(raw.goal || ''), roster,
        roles: Array.isArray(raw.roles) ? raw.roles : [],
        map: raw.map, stages: Array.isArray(raw.stages) ? raw.stages : undefined, tiers: raw.tiers,
        workflow: raw.workflow && typeof raw.workflow === 'object' ? raw.workflow : undefined, head: raw.head,
    };
}

/** All levels: the built-in office first, then every valid config/levels/*.json (bad files are reported, not loaded). */
export function loadLevels(cfg: ClaudeConfig & { path: string }): { levels: LevelDef[]; errors: string[] } {
    const office: LevelDef = {
        id: DEFAULT_LEVEL_ID, name: 'Main Office', goal: 'General office work: tasks, research, documents and files.',
        roster: cfg.agents, roles: cfg.roles || [],
    };
    const levels: LevelDef[] = [office];
    const errors: string[] = [];
    const dir = levelsDir(cfg.path);
    if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
            try {
                const lvl = parseLevel(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f);
                if (levels.some(l => l.id === lvl.id)) throw new Error(`${f}: duplicate level id ${lvl.id}`);
                levels.push(lvl);
            } catch (e: any) { errors.push(e?.message || String(e)); }
        }
    }
    return { levels, errors };
}

/** The config a level's room runs with: same models/limits, the level's roster (+ the shared head) and catalogue. */
export function applyLevel(cfg: ClaudeConfig & { path: string }, level: LevelDef): ClaudeConfig & { path: string } {
    if (level.id === DEFAULT_LEVEL_ID) return cfg;
    const head = level.head || cfg.agents.find(a => a.head);
    const agents = [...(head ? [{ ...head, head: true, manager: true }] : []), ...level.roster.filter(a => a.id !== head?.id)];
    return { ...cfg, agents, roles: level.roles.length ? level.roles : cfg.roles };
}

// ─── Active level (only its agents run) ───

let activeFile = '';
let active = DEFAULT_LEVEL_ID;

export function initActiveLevel(dataDir: string, known: string[]) {
    activeFile = path.join(dataDir, 'active-level.json');
    try {
        const saved = JSON.parse(fs.readFileSync(activeFile, 'utf8')).active;
        if (known.includes(saved)) active = saved;
    } catch { /* first run */ }
}

export function getActiveLevelId(): string { return active; }

export function setActiveLevelId(id: string) {
    active = id;
    if (activeFile) {
        fs.mkdirSync(path.dirname(activeFile), { recursive: true });
        fs.writeFileSync(activeFile, JSON.stringify({ active: id, changedAt: new Date().toISOString() }));
    }
}

/** Per-level storage: the office keeps its existing database; other levels get data/levels/<id>.db. */
export function levelDbPath(levelId: string): string {
    const base = path.resolve(process.env.MEMORY_DB_PATH || './data/office-memory.db');
    return levelId === DEFAULT_LEVEL_ID ? base : path.join(path.dirname(base), 'levels', `${levelId}.db`);
}

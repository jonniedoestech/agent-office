import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import { MemoryEntry } from '@agent-office/core';

export interface TaskRow {
    id: number;
    title: string;
    assigned_to: string | null;
    status: 'pending' | 'in_progress' | 'paused' | 'completed' | 'blocked' | 'clarifying' | 'awaiting_clarification';
    tier: string | null;
    model: string | null;
    result: string | null;
    created_by: string | null;
    steps: number;
    created_at: string;
    completed_at: string | null;
    /** JSON TaskBrief (goal, constraints, expected output files, target folder). */
    brief: string | null;
    /** JSON clarification-gate state: { questions, draft, requestedAgent, requestedTier, pendingCheck }. */
    clarify: string | null;
    /** Root task this one was delegated from (children share the root's brief and output folder). */
    parent_id: number | null;
    /** Absolute output folder for a root task, and the output root it was created under. */
    output_dir: string | null;
    output_root: string | null;
    /** JSON list of files written for this task. */
    files: string | null;
    /** The user's per-task file permissions (set in the Task Board only). */
    allow_edits: number;
    allow_deletes: number;
    /** JSON plan of a manager's step sequence: { managerId, steps, next, done }. */
    plan: string | null;
}

/** Columns updateTask may write (whitelist: never interpolate caller-supplied column names). */
const TASK_UPDATABLE = ['title', 'assigned_to', 'status', 'tier', 'brief', 'clarify', 'parent_id', 'output_dir', 'output_root', 'files', 'result', 'allow_edits', 'allow_deletes', 'plan'] as const;
export type TaskUpdate = Partial<Pick<TaskRow, typeof TASK_UPDATABLE[number]>>;

export interface AgentProfile {
    id: string;
    name: string;
    role: string;
    brief: string;
    tier: string;
    manager?: boolean;
    head?: boolean;
    reportsTo?: string;
    webSearch?: boolean;
    /** none | read | create (read + create new files). Edits/deletes additionally need the user's per-task grant. */
    fileAccess?: string;
    /** Document types this agent produces, e.g. ["docx","pdf"]. */
    docTypes?: string[];
    /** One line for the manager: when to use this agent. */
    whenToUse?: string;
    x: number;
    y: number;
}

/**
 * Persistent agent memory + tasks in SQLite.
 * Memory is kept small for prompts: a rolling per-agent summary (agent_summaries) plus the latest few raw entries.
 * Embeddings (previously via Ollama) were removed; recall is recency + importance.
 */
export class MemoryStore {
    private db?: Database;

    async initialize(dbPath: string = process.env.MEMORY_DB_PATH || './data/office-memory.db') {
        const { mkdir } = await import('fs/promises');
        const path = await import('path');
        await mkdir(path.dirname(dbPath), { recursive: true });

        this.db = await open({ filename: dbPath, driver: sqlite3.Database });

        await this.db.exec(`
            CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                agent_id TEXT NOT NULL,
                content TEXT NOT NULL,
                type TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                importance REAL NOT NULL DEFAULT 0.5,
                embedding TEXT,
                session_id TEXT,
                created_at TEXT DEFAULT (datetime('now'))
            );
            CREATE INDEX IF NOT EXISTS idx_memories_agent ON memories(agent_id);

            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                assigned_to TEXT,
                status TEXT DEFAULT 'pending',
                created_at TEXT DEFAULT (datetime('now')),
                completed_at TEXT
            );

            CREATE TABLE IF NOT EXISTS agent_summaries (
                agent_id TEXT PRIMARY KEY,
                summary TEXT NOT NULL,
                last_memory_id INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS agent_profiles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                role TEXT NOT NULL,
                brief TEXT NOT NULL DEFAULT '',
                tier TEXT NOT NULL,
                manager INTEGER NOT NULL DEFAULT 0,
                head INTEGER NOT NULL DEFAULT 0,
                reports_to TEXT,
                x INTEGER NOT NULL,
                y INTEGER NOT NULL,
                created_at TEXT DEFAULT (datetime('now')),
                updated_at TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS file_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at TEXT DEFAULT (datetime('now')),
                agent_id TEXT, agent_name TEXT, task_id INTEGER,
                action TEXT NOT NULL, path TEXT NOT NULL, result TEXT NOT NULL, detail TEXT
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS office_layout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                layout_json TEXT NOT NULL,
                name TEXT NOT NULL DEFAULT 'default',
                updated_at TEXT DEFAULT (datetime('now'))
            );
        `);

        // Migrations for databases created by the upstream version.
        for (const col of ['tier TEXT', 'model TEXT', 'result TEXT', 'created_by TEXT', 'steps INTEGER NOT NULL DEFAULT 0',
            'brief TEXT', 'clarify TEXT', 'parent_id INTEGER', 'output_dir TEXT', 'output_root TEXT', 'files TEXT',
            'allow_edits INTEGER NOT NULL DEFAULT 0', 'allow_deletes INTEGER NOT NULL DEFAULT 0', 'plan TEXT']) {
            try { await this.db.exec(`ALTER TABLE tasks ADD COLUMN ${col}`); } catch { /* exists */ }
        }
        try { await this.db.exec('ALTER TABLE memories ADD COLUMN embedding TEXT'); } catch { /* exists */ }
        try { await this.db.exec('ALTER TABLE agent_profiles ADD COLUMN web_search INTEGER NOT NULL DEFAULT 0'); } catch { /* exists */ }
        for (const col of ["file_access TEXT NOT NULL DEFAULT 'none'", 'doc_types TEXT', 'when_to_use TEXT']) {
            try { await this.db.exec(`ALTER TABLE agent_profiles ADD COLUMN ${col}`); } catch { /* exists */ }
        }

        // Keyword index over past work memories (chatter excluded), rebuilt if empty.
        await this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(content, agent_id UNINDEXED, mem_id UNINDEXED, tokenize = 'porter unicode61')`);
        if (!(await this.db.get('SELECT 1 AS x FROM memories_fts LIMIT 1')))
            await this.db.run("INSERT INTO memories_fts (content, agent_id, mem_id) SELECT content, agent_id, id FROM memories WHERE type != 'chatter'");
        console.log('[MemoryStore] SQLite initialized at', dbPath);
    }

    // --- Memories ---

    async saveMemory(agentId: string, entry: MemoryEntry, sessionId?: string): Promise<void> {
        if (!this.db) return;
        const r = await this.db.run(
            'INSERT INTO memories (agent_id, content, type, timestamp, importance, session_id) VALUES (?, ?, ?, ?, ?, ?)',
            [agentId, entry.content, entry.type, entry.timestamp, entry.importance, sessionId || null]
        );
        if (entry.type !== 'chatter') await this.db.run('INSERT INTO memories_fts (content, agent_id, mem_id) VALUES (?, ?, ?)', [entry.content, agentId, r.lastID]);
    }

    /** Past work memories most relevant to this text (keyword search, best first). */
    async searchMemories(agentId: string, ftsQuery: string | null, k: number): Promise<string[]> {
        if (!this.db || !ftsQuery) return [];
        const rows = await this.db.all('SELECT content FROM memories_fts WHERE memories_fts MATCH ? AND agent_id = ? ORDER BY bm25(memories_fts) LIMIT ?', [ftsQuery, agentId, k]);
        return rows.map((r: any) => r.content);
    }

    /** Latest N raw memories, oldest first. */
    async loadRecentMemories(agentId: string, limit: number): Promise<MemoryEntry[]> {
        if (!this.db) return [];
        const rows = await this.db.all(
            "SELECT content, type, timestamp, importance FROM memories WHERE agent_id = ? AND type != 'chatter' ORDER BY id DESC LIMIT ?",
            [agentId, limit]
        );
        return rows.reverse().map((r: any) => ({ content: r.content, type: r.type, timestamp: r.timestamp, importance: r.importance }));
    }

    async getSummary(agentId: string): Promise<{ summary: string; lastMemoryId: number }> {
        if (!this.db) return { summary: '', lastMemoryId: 0 };
        const row = await this.db.get('SELECT summary, last_memory_id FROM agent_summaries WHERE agent_id = ?', [agentId]);
        return row ? { summary: row.summary, lastMemoryId: row.last_memory_id } : { summary: '', lastMemoryId: 0 };
    }

    /** Memories not yet folded into the summary. */
    async getUnsummarised(agentId: string, afterId: number): Promise<Array<{ id: number; content: string; type: string }>> {
        if (!this.db) return [];
        return this.db.all("SELECT id, content, type FROM memories WHERE agent_id = ? AND id > ? AND type != 'chatter' ORDER BY id ASC", [agentId, afterId]);
    }

    async saveSummary(agentId: string, summary: string, lastMemoryId: number): Promise<void> {
        if (!this.db) return;
        await this.db.run(
            `INSERT INTO agent_summaries (agent_id, summary, last_memory_id, updated_at) VALUES (?, ?, ?, datetime('now'))
             ON CONFLICT(agent_id) DO UPDATE SET summary = excluded.summary, last_memory_id = excluded.last_memory_id, updated_at = excluded.updated_at`,
            [agentId, summary, lastMemoryId]
        );
    }

    // --- Tasks ---

    async createTask(title: string, assignedTo: string | null, tier: string, createdBy: string | null,
        extra: { status?: TaskRow['status']; brief?: string | null; clarify?: string | null; parentId?: number | null } = {}): Promise<number> {
        if (!this.db) return -1;
        const result = await this.db.run(
            'INSERT INTO tasks (title, assigned_to, status, tier, created_by, brief, clarify, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [title, assignedTo, extra.status || 'in_progress', tier, createdBy, extra.brief ?? null, extra.clarify ?? null, extra.parentId ?? null]
        );
        return result.lastID || -1;
    }

    async updateTask(id: number, fields: TaskUpdate): Promise<void> {
        if (!this.db) return;
        const cols = (Object.keys(fields) as Array<keyof TaskUpdate>).filter(k => (TASK_UPDATABLE as readonly string[]).includes(k));
        if (!cols.length) return;
        await this.db.run(`UPDATE tasks SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map(c => (fields as any)[c] ?? null), id]);
    }

    /** Requests still at the clarification gate (checked or waiting for the user's answers). */
    async getClarifyingTasks(): Promise<TaskRow[]> {
        if (!this.db) return [];
        return this.db.all("SELECT * FROM tasks WHERE status IN ('clarifying','awaiting_clarification') ORDER BY id ASC");
    }

    async getTask(id: number): Promise<TaskRow | undefined> {
        if (!this.db) return undefined;
        return this.db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    }

    async getTasks(): Promise<TaskRow[]> {
        if (!this.db) return [];
        return this.db.all('SELECT * FROM tasks ORDER BY id DESC LIMIT 50');
    }

    /** Open tasks per agent (oldest first) so work resumes after a restart. */
    async getOpenTasks(): Promise<TaskRow[]> {
        if (!this.db) return [];
        return this.db.all("SELECT * FROM tasks WHERE status IN ('pending','in_progress','paused') AND assigned_to IS NOT NULL ORDER BY id ASC");
    }

    /** Pause/resume bookkeeping for open tasks (out of credits). Only touches tasks that are still open. */
    async setOpenTaskStatus(ids: number[], status: 'paused' | 'in_progress'): Promise<void> {
        if (!this.db || ids.length === 0) return;
        await this.db.run(
            `UPDATE tasks SET status = ? WHERE id IN (${ids.map(() => '?').join(',')}) AND status IN ('pending','in_progress','paused')`,
            [status, ...ids]
        );
    }

    async incrementTaskSteps(id: number, model: string): Promise<number> {
        if (!this.db) return 0;
        await this.db.run('UPDATE tasks SET steps = steps + 1, model = ? WHERE id = ?', [model, id]);
        const row = await this.db.get('SELECT steps FROM tasks WHERE id = ?', [id]);
        return row?.steps || 0;
    }

    /** Undo a step that never reached Claude (e.g. usage limit), so it does not count against the task. */
    async decrementTaskSteps(id: number): Promise<void> {
        if (!this.db) return;
        await this.db.run('UPDATE tasks SET steps = MAX(0, steps - 1) WHERE id = ?', [id]);
    }

    async finishTask(id: number, status: 'completed' | 'blocked', result: string): Promise<void> {
        if (!this.db) return;
        await this.db.run(
            "UPDATE tasks SET status = ?, result = ?, completed_at = datetime('now') WHERE id = ?",
            [status, result, id]
        );
    }

    // --- Agent profiles (roster editable from the UI) ---

    /** Insert config agents that are not in the DB yet; never overwrites UI edits. */
    async seedAgents(specs: AgentProfile[]): Promise<void> {
        if (!this.db) return;
        for (const s of specs) {
            await this.db.run(
                'INSERT OR IGNORE INTO agent_profiles (id, name, role, brief, tier, manager, head, reports_to, x, y, web_search, file_access, doc_types, when_to_use) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [s.id, s.name, s.role, s.brief, s.tier, s.manager ? 1 : 0, s.head ? 1 : 0, s.reportsTo || null, s.x, s.y, s.webSearch ? 1 : 0,
                    s.fileAccess || 'none', JSON.stringify(s.docTypes || []), s.whenToUse || null]
            );
        }
    }

    async listAgents(): Promise<AgentProfile[]> {
        if (!this.db) return [];
        const rows = await this.db.all('SELECT * FROM agent_profiles ORDER BY head DESC, manager DESC, created_at ASC');
        return rows.map((r: any) => ({
            id: r.id, name: r.name, role: r.role, brief: r.brief, tier: r.tier,
            manager: !!r.manager, head: !!r.head, reportsTo: r.reports_to || undefined, x: r.x, y: r.y, webSearch: !!r.web_search,
            fileAccess: r.file_access || 'none', docTypes: (() => { try { return JSON.parse(r.doc_types || '[]'); } catch { return []; } })(), whenToUse: r.when_to_use || '',
        }));
    }

    async upsertAgent(s: AgentProfile): Promise<void> {
        if (!this.db) return;
        await this.db.run(
            `INSERT INTO agent_profiles (id, name, role, brief, tier, manager, head, reports_to, x, y, web_search, file_access, doc_types, when_to_use) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, brief = excluded.brief, tier = excluded.tier,
               manager = excluded.manager, head = excluded.head, reports_to = excluded.reports_to, x = excluded.x, y = excluded.y,
               web_search = excluded.web_search, file_access = excluded.file_access, doc_types = excluded.doc_types,
               when_to_use = excluded.when_to_use, updated_at = datetime('now')`,
            [s.id, s.name, s.role, s.brief, s.tier, s.manager ? 1 : 0, s.head ? 1 : 0, s.reportsTo || null, s.x, s.y, s.webSearch ? 1 : 0,
                s.fileAccess || 'none', JSON.stringify(s.docTypes || []), s.whenToUse || null]
        );
    }

    // --- Layout ---

    async saveLayout(name: string, layoutJson: string): Promise<void> {
        if (!this.db) return;
        const existing = await this.db.get('SELECT id FROM office_layout WHERE name = ?', [name]);
        if (existing) {
            await this.db.run("UPDATE office_layout SET layout_json = ?, updated_at = datetime('now') WHERE name = ?", [layoutJson, name]);
        } else {
            await this.db.run('INSERT INTO office_layout (name, layout_json) VALUES (?, ?)', [name, layoutJson]);
        }
    }

    async loadLayout(name: string = 'default'): Promise<any | null> {
        if (!this.db) return null;
        const row = await this.db.get('SELECT layout_json FROM office_layout WHERE name = ?', [name]);
        return row ? JSON.parse(row.layout_json) : null;
    }

    async addFileAudit(e: { agentId: string; agentName: string; taskId: number | null; action: string; path: string; result: string; detail: string }): Promise<number> {
        if (!this.db) return -1;
        const r = await this.db.run('INSERT INTO file_audit (agent_id, agent_name, task_id, action, path, result, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [e.agentId, e.agentName, e.taskId, e.action, e.path, e.result, e.detail]);
        return r.lastID || -1;
    }

    async recentFileAudit(limit = 200): Promise<any[]> {
        if (!this.db) return [];
        // SQLite stores UTC without a zone; send ISO with Z so the UI shows local time.
        return this.db.all("SELECT id, strftime('%Y-%m-%dT%H:%M:%SZ', at) AS at, agent_id, agent_name, task_id, action, path, result, detail FROM file_audit ORDER BY id DESC LIMIT ?", [limit]);
    }

    async getSetting(key: string): Promise<string | undefined> {
        if (!this.db) return undefined;
        return (await this.db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
    }

    async setSetting(key: string, value: string): Promise<void> {
        if (!this.db) return;
        await this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
    }

    async getChildTasks(parentId: number): Promise<TaskRow[]> {
        if (!this.db) return [];
        return this.db.all('SELECT * FROM tasks WHERE parent_id = ? ORDER BY id ASC', [parentId]);
    }

    /** The raw database, for a level's workflow plugin tables. */
    getDb(): Database {
        if (!this.db) throw new Error('database not initialised');
        return this.db;
    }

    async close(): Promise<void> {
        if (this.db) await this.db.close();
    }
}

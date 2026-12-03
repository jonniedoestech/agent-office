import type { Database } from 'sqlite';
import { LeadCandidate, leadKey } from './rubrics';

/** Lead stages (server-owned: agents can never move a lead between stages themselves). */
export const STAGES = ['found', 'skipped', 'qualified', 'audited', 'building', 'reviewing', 'approved', 'drafted', 'awaiting_review', 'sent', 'needs_changes', 'error'] as const;
export type Stage = typeof STAGES[number];

export interface Lead {
    id: number; name: string; category: string; area: string; address: string; phone: string; email: string; website: string;
    sources: string[]; evidence: Array<{ fact: string; source: string }>; notes: string;
    stage: Stage; skip_reason: string | null;
    worth_score: number | null; worth: any; worth_pass: number;
    audit_score: number | null; audit: any; audit_outdated: number | null;
    priority: number | null; folder: string | null; attempts: number; fix_rounds: number;
    qa: any; review: any; outreach: any; my_notes: string | null; error: string | null;
    created_at: string; updated_at: string;
}

const JSON_COLS = ['sources', 'evidence', 'worth', 'audit', 'qa', 'review', 'outreach'] as const;

export class LeadStore {
    constructor(private db: Database) {}

    async init() {
        await this.db.exec(`
            CREATE TABLE IF NOT EXISTS leads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL, category TEXT, area TEXT, address TEXT, phone TEXT, email TEXT, website TEXT,
                sources TEXT, evidence TEXT, notes TEXT,
                stage TEXT NOT NULL DEFAULT 'found', skip_reason TEXT,
                worth_score REAL, worth TEXT, worth_pass INTEGER NOT NULL DEFAULT 0,
                audit_score REAL, audit TEXT, audit_outdated INTEGER,
                priority REAL, folder TEXT, attempts INTEGER NOT NULL DEFAULT 0, fix_rounds INTEGER NOT NULL DEFAULT 0,
                qa TEXT, review TEXT, outreach TEXT, my_notes TEXT, error TEXT,
                created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))
            );
            CREATE TABLE IF NOT EXISTS lead_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, at TEXT DEFAULT (datetime('now')),
                stage TEXT, actor TEXT, detail TEXT
            );
            CREATE TABLE IF NOT EXISTS call_tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')),
                status TEXT NOT NULL DEFAULT 'open', phone TEXT, file TEXT, summary TEXT
            );
        `);
    }

    private row(r: any): Lead {
        const out = { ...r };
        for (const c of JSON_COLS) { try { out[c] = r[c] ? JSON.parse(r[c]) : (c === 'sources' || c === 'evidence' ? [] : null); } catch { out[c] = null; } }
        return out as Lead;
    }

    async all(): Promise<Lead[]> { return (await this.db.all('SELECT * FROM leads ORDER BY id DESC')).map(r => this.row(r)); }
    async get(id: number): Promise<Lead | undefined> { const r = await this.db.get('SELECT * FROM leads WHERE id = ?', [id]); return r ? this.row(r) : undefined; }
    async byStage(stage: Stage): Promise<Lead[]> { return (await this.db.all('SELECT * FROM leads WHERE stage = ? ORDER BY id ASC', [stage])).map(r => this.row(r)); }

    /** Insert unless the same business is already known (by name, phone or website domain). */
    async add(c: LeadCandidate): Promise<{ id: number; duplicate: boolean }> {
        const keys = new Set(leadKey(c));
        for (const l of await this.all()) if (leadKey(l).some(k => keys.has(k))) return { id: l.id, duplicate: true };
        const r = await this.db.run(
            'INSERT INTO leads (name, category, area, address, phone, email, website, sources, evidence, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [c.name, c.category, c.area, c.address, c.phone, c.email, c.website, JSON.stringify(c.sources), JSON.stringify(c.evidence), c.notes]);
        const id = r.lastID!;
        await this.event(id, 'found', 'scout', `Found via ${c.sources[0]}`);
        return { id, duplicate: false };
    }

    async update(id: number, fields: Partial<Record<keyof Lead, unknown>>) {
        const allowed = ['category', 'area', 'address', 'phone', 'email', 'website', 'sources', 'evidence', 'notes', 'stage', 'skip_reason', 'worth_score', 'worth', 'worth_pass', 'audit_score', 'audit', 'audit_outdated', 'priority', 'folder', 'attempts', 'fix_rounds', 'qa', 'review', 'outreach', 'my_notes', 'error'];
        const cols = Object.keys(fields).filter(k => allowed.includes(k));
        if (!cols.length) return;
        const vals = cols.map(c => { const v = (fields as any)[c]; return (JSON_COLS as readonly string[]).includes(c) ? JSON.stringify(v ?? null) : v ?? null; });
        await this.db.run(`UPDATE leads SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`, [...vals, id]);
    }

    async setStage(id: number, stage: Stage, actor: string, detail = '') {
        await this.update(id, { stage });
        await this.event(id, stage, actor, detail);
    }

    async event(leadId: number, stage: string, actor: string, detail: string) {
        await this.db.run('INSERT INTO lead_events (lead_id, stage, actor, detail) VALUES (?, ?, ?, ?)', [leadId, stage, actor, detail.slice(0, 1000)]);
    }
    async events(leadId: number) { return this.db.all("SELECT id, strftime('%Y-%m-%dT%H:%M:%SZ', at) AS at, stage, actor, detail FROM lead_events WHERE lead_id = ? ORDER BY id ASC", [leadId]); }

    async addCallTask(leadId: number, phone: string, file: string, summary: string) {
        await this.db.run('INSERT INTO call_tasks (lead_id, phone, file, summary) VALUES (?, ?, ?, ?)', [leadId, phone, file, summary]);
    }
    async callTasks() { return this.db.all("SELECT c.*, l.name FROM call_tasks c JOIN leads l ON l.id = c.lead_id ORDER BY c.id DESC"); }
    async setCallStatus(id: number, status: 'open' | 'done') { await this.db.run('UPDATE call_tasks SET status = ? WHERE id = ?', [status, id]); }
}

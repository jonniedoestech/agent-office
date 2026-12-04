import fs from 'fs';
import path from 'path';
import type { Database } from 'sqlite';

/**
 * Lasting notes per agent: a plain-text file (data/notes/<level>/<agent>.md) Jon can read and edit, indexed for
 * keyword search (SQLite full-text, with word stemming). Only decisions, Jon's preferences, results and lessons are
 * written, never chatter; near-duplicates are skipped; files over the size policy are merged and shortened.
 */

export type NoteKind = 'decision' | 'preference' | 'result' | 'lesson';
export const NOTE_KINDS: NoteKind[] = ['decision', 'preference', 'result', 'lesson'];
export interface Note { date: string; kind: NoteKind; text: string }

export const NOTES_POLICY = {
    /** Merge and shorten (cheap tier) above this. */
    maxNotes: 30,
    maxChars: 3000,
    /** Above this, trim by code even if no Claude call is allowed. */
    hardMaxNotes: 50,
    maxNoteChars: 200,
    /** Word overlap at or above which a new note counts as a duplicate. */
    duplicateOverlap: 0.6,
};

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have he her his i if in into is it its '
    + 'just me my no not of on or our she so than that the their them then there these they this to too us was we were what when where '
    + 'which who will with would you your about after again all also any because before being both each few more most other over same '
    + 'some such only own very can will should now please thanks thank okay ok yes hi hello task step').split(' '));

/** Content words of a text (for duplicate checks and search queries). */
export function keywords(text: string, max = 12): string[] {
    const out: string[] = [];
    for (const w of String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
        if (w.length < 3 || STOP.has(w) || out.includes(w)) continue;
        out.push(w);
        if (out.length >= max) break;
    }
    return out;
}

/** Word overlap between two notes (Jaccard on content words, crude plural folding). */
export function overlap(a: string, b: string): number {
    const fold = (w: string) => w.replace(/(ies|es|s)$/, '');
    const A = new Set(keywords(a, 50).map(fold)), B = new Set(keywords(b, 50).map(fold));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const w of A) if (B.has(w)) inter++;
    return inter / (A.size + B.size - inter);
}

/** A safe FTS5 query: quoted terms joined by OR (no user syntax can get through). */
export function ftsQuery(text: string): string | null {
    const k = keywords(text);
    return k.length ? k.map(w => `"${w}"`).join(' OR ') : null;
}

const LINE = /^- (\d{4}-\d{2}-\d{2}) \[(decision|preference|result|lesson)\] (.+)$/;

export class NotesStore {
    constructor(private db: Database, private dir: string, private now: () => number = () => Date.now()) {}

    async init() {
        fs.mkdirSync(this.dir, { recursive: true });
        await this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(text, agent_id UNINDEXED, kind UNINDEXED, date UNINDEXED, tokenize = 'porter unicode61')`);
        await this.db.run('DELETE FROM notes_fts');
        // The files are the source of truth (Jon may edit them): rebuild the index from them.
        for (const f of fs.readdirSync(this.dir).filter(x => x.endsWith('.md'))) await this.reindex(f.slice(0, -3));
    }

    private file(agentId: string) {
        if (!/^[a-z0-9-]{1,40}$/i.test(agentId)) throw new Error('bad agent id');
        return path.join(this.dir, `${agentId}.md`);
    }

    list(agentId: string): Note[] {
        const f = this.file(agentId);
        if (!fs.existsSync(f)) return [];
        return fs.readFileSync(f, 'utf8').split(/\r?\n/).map(l => l.match(LINE)).filter(Boolean)
            .map(m => ({ date: m![1], kind: m![2] as NoteKind, text: m![3] }));
    }

    private write(agentId: string, notes: Note[], title?: string) {
        const body = notes.map(n => `- ${n.date} [${n.kind}] ${n.text}`).join('\n');
        fs.writeFileSync(this.file(agentId), `# Notes${title ? ` for ${title}` : ''}\n\nDecisions, Jon's preferences, results and lessons worth keeping. You can edit this file.\n\n${body}\n`);
    }

    private async reindex(agentId: string) {
        await this.db.run('DELETE FROM notes_fts WHERE agent_id = ?', [agentId]);
        for (const n of this.list(agentId)) await this.db.run('INSERT INTO notes_fts (text, agent_id, kind, date) VALUES (?, ?, ?, ?)', [n.text, agentId, n.kind, n.date]);
    }

    /** Add a note if it is worth keeping and not a near-duplicate of one already there. */
    async add(agentId: string, kind: NoteKind, text: string, title?: string): Promise<'added' | 'duplicate' | 'rejected'> {
        const clean = String(text || '').replace(/\s+/g, ' ').replace(/^[-*\s]+/, '').trim().slice(0, NOTES_POLICY.maxNoteChars);
        if (!NOTE_KINDS.includes(kind) || keywords(clean).length < 2) return 'rejected';           // too thin to be useful
        const notes = this.list(agentId);
        const dup = notes.findIndex(n => overlap(n.text, clean) >= NOTES_POLICY.duplicateOverlap);
        const date = new Date(this.now()).toISOString().slice(0, 10);
        if (dup >= 0) {
            // Same fact again: keep one copy, refreshed (the newer wording wins for preferences and decisions).
            const keepNew = kind === 'preference' || kind === 'decision';
            notes[dup] = { date, kind: notes[dup].kind, text: keepNew ? clean : notes[dup].text };
            this.write(agentId, notes, title);
            await this.reindex(agentId);
            return 'duplicate';
        }
        notes.push({ date, kind, text: clean });
        this.write(agentId, notes, title);
        await this.db.run('INSERT INTO notes_fts (text, agent_id, kind, date) VALUES (?, ?, ?, ?)', [clean, agentId, kind, date]);
        return 'added';
    }

    /** The few most relevant notes for this text (keyword search, best first). */
    async search(agentId: string, text: string, k = 3): Promise<Note[]> {
        const q = ftsQuery(text);
        if (!q) return [];
        const rows = await this.db.all('SELECT text, kind, date FROM notes_fts WHERE notes_fts MATCH ? AND agent_id = ? ORDER BY bm25(notes_fts) LIMIT ?', [q, agentId, k]);
        return rows.map((r: any) => ({ text: r.text, kind: r.kind, date: r.date }));
    }

    needsCompaction(agentId: string): boolean {
        const n = this.list(agentId);
        return n.length > NOTES_POLICY.maxNotes || n.reduce((a, x) => a + x.text.length + 20, 0) > NOTES_POLICY.maxChars;
    }

    /**
     * Merge and shorten. With a summariser (one cheap call), its notes replace the file; without one (or if it fails),
     * code trims: preferences and decisions are kept first, then the newest results and lessons.
     */
    async compact(agentId: string, summarise?: (notes: Note[]) => Promise<Note[] | null>, title?: string): Promise<{ before: number; after: number; by: 'claude' | 'code' }> {
        const notes = this.list(agentId);
        const before = notes.length;
        let next: Note[] | null = null;
        if (summarise) {
            try {
                const out = await summarise(notes);
                if (out && out.length) next = out.filter(n => NOTE_KINDS.includes(n.kind) && keywords(n.text).length >= 2)
                    .map(n => ({ date: n.date || new Date(this.now()).toISOString().slice(0, 10), kind: n.kind, text: n.text.slice(0, NOTES_POLICY.maxNoteChars) }));
            } catch { next = null; }
        }
        let by: 'claude' | 'code' = 'claude';
        if (!next || !next.length || next.length > NOTES_POLICY.maxNotes) {
            by = 'code';
            const rank = (n: Note) => (n.kind === 'preference' ? 3 : n.kind === 'decision' ? 2 : 1);
            next = [...(next && next.length ? next : notes)]
                .map((n, i) => ({ n, i }))
                .sort((a, b) => rank(b.n) - rank(a.n) || b.i - a.i)
                .slice(0, Math.floor(NOTES_POLICY.maxNotes * 0.7))
                .sort((a, b) => a.i - b.i)
                .map(x => x.n);
        }
        this.write(agentId, next, title);
        await this.reindex(agentId);
        return { before, after: next.length, by };
    }
}

/** A note already in the request's recent memories (same task title, or mostly the same words): don't send it twice. */
export function alreadyIn(note: string, recent: string[]): boolean {
    const head = note.split(':')[0].trim();
    return recent.some(r => (head.length >= 12 && r.includes(head)) || overlap(note, r) >= 0.5);
}

/** Jon's message states a lasting preference ("I prefer", "always", "never", "please use", "don't"). */
export function isPreference(text: string): boolean {
    return /\b(i (would )?prefer|i'd prefer|i like|i want|always|never|please (always|use|don'?t|avoid|keep)|don'?t (ever )?(use|send|add|write)|from now on)\b/i.test(text || '');
}

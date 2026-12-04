import fs from 'fs';
import path from 'path';
import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import { NotesStore, NOTES_POLICY, alreadyIn, ftsQuery, isPreference, keywords, overlap } from '../memory/notes';
import { MemoryStore } from '../memory/MemoryStore';

const DIR = path.resolve(__dirname, '../../.test-files/notes');

async function store(sub: string) {
    const db: Database = await open({ filename: ':memory:', driver: sqlite3.Database });
    const dir = path.join(DIR, sub);
    fs.rmSync(dir, { recursive: true, force: true });
    const n = new NotesStore(db, dir, () => Date.UTC(2026, 11, 5));
    await n.init();
    return { n, db, dir };
}

/** Notes an engineer might really have, and how the office would look for them. */
const NOTES: Array<[string, 'decision' | 'preference' | 'result' | 'lesson']> = [
    ['Jon prefers short emails with bullet points and no attachments over 2 MB', 'preference'],
    ['Launch date agreed for Friday 12 December after the QA sign-off', 'decision'],
    ['Landing page hero uses the teal brand colour and a single call-to-action button', 'result'],
    ['Pricing page: three plans, monthly and yearly toggle, yearly saves 15 percent', 'result'],
    ['QA failed when phone numbers were invented; only use numbers from the sources', 'lesson'],
    ['Never publish concept previews; they stay private pitches', 'preference'],
    ['Database backups run nightly at 02:00 to the shared drive', 'decision'],
    ['Customer survey: most users want dark mode and faster search', 'result'],
    ['Slide decks for Mr Lee should have at most 8 slides', 'preference'],
    ['Competitor scan: Todoist, TickTick and Microsoft To Do lead the market', 'result'],
    ['Budget spreadsheet totals must use SUM formulas, not typed numbers', 'lesson'],
    ['Weekly report goes out every Monday morning', 'decision'],
    ['Onboarding checklist has twelve steps for new hires', 'result'],
    ['Use Singapore English spelling in all client documents', 'preference'],
    ['Robot arm gripper works best with a soft TPU pad', 'lesson'],
];

/** [query, expected note fragment, realistic?] - realistic = words a task title or message would really share. */
const QUERIES: Array<[string, string, boolean]> = [
    ['Write the launch announcement email for Friday', 'Launch date agreed', true],
    ['Draft an email to the client about the delay', 'short emails', true],
    ['Update the pricing page with the new yearly plan', 'Pricing page', true],
    ['Build the QA checklist for the bakery site; phone numbers?', 'phone numbers were invented', true],
    ['Make a slide deck for Mr Lee about Q4', 'Slide decks for Mr Lee', true],
    ['Summarise the competitor scan', 'Competitor scan', true],
    ['Fix the budget spreadsheet totals', 'SUM formulas', true],
    ['Prepare the weekly report', 'Weekly report', true],
    ['Plan onboarding for two new hires', 'Onboarding checklist', true],
    ['Proofread the client documents for spelling', 'Singapore English', true],
    ['Can we put the concept preview online?', 'Never publish', true],
    ['When do backups happen?', 'Database backups', true],
    // paraphrases sharing no content words with the note (keyword search is expected to miss these)
    ['How should I write to Jon?', 'short emails', false],
    ['Which colour scheme do users ask for?', 'dark mode', false],
    ['When are we going live?', 'Launch date agreed', false],
];

describe('notes: keyword search relevance', () => {
    test('test set: realistic queries find the right note in the top 3; paraphrases are measured honestly', async () => {
        const { n } = await store('relevance');
        for (const [t, k] of NOTES) expect(await n.add('alice', k, t, 'Alice')).toBe('added');
        let realHit = 0, realTotal = 0, paraHit = 0, paraTotal = 0;
        const misses: string[] = [];
        for (const [q, want, realistic] of QUERIES) {
            const hit = (await n.search('alice', q, 3)).some(x => x.text.includes(want));
            if (realistic) { realTotal++; if (hit) realHit++; else misses.push(q); } else { paraTotal++; if (hit) paraHit++; }
        }
        console.log(`[memory test set] keyword search recall@3: realistic ${realHit}/${realTotal}, paraphrases ${paraHit}/${paraTotal}; missed realistic: ${misses.join(' | ') || 'none'}`);
        expect(realHit / realTotal).toBeGreaterThanOrEqual(0.9);
        expect(paraHit).toBeLessThan(paraTotal);                             // documents the known limit
    });

    test('only the few most relevant notes go into a request, not the whole file', async () => {
        const { n } = await store('few');
        for (const [t, k] of NOTES) await n.add('alice', k, t);
        const r = await n.search('alice', 'email launch Friday pricing slides budget weekly report', 3);
        expect(r.length).toBeLessThanOrEqual(3);
        expect(await n.search('alice', 'xylophone quantum', 3)).toEqual([]);  // nothing relevant: nothing added
    });

    test('a note already in the recent memories is not sent twice', () => {
        const recent = ['Task #19 "Rewrite the client delay email in a friendlier tone" for User completed: I wrote a friendlier version'];
        expect(alreadyIn('Rewrite the client delay email in a friendlier tone: I wrote a friendlier version', recent)).toBe(true);
        expect(alreadyIn('Write 3 tips for a bakery pricing page: group items by category', recent)).toBe(false);
    });

    test('search input can never break the query (quoted terms only)', async () => {
        const { n } = await store('safe');
        await n.add('alice', 'lesson', 'Quotes and NEAR operators in text are just words');
        expect(ftsQuery('a"b NEAR( OR -x * ) operators')).toBe('"near" OR "operators"');
        await expect(n.search('alice', '"; DROP TABLE notes_fts; -- NEAR( operators', 3)).resolves.toHaveLength(1);
    });
});

describe('notes: what gets written', () => {
    test('chatter and thin text are rejected; near-duplicates are merged, newest preference wording kept', async () => {
        const { n } = await store('dedupe');
        expect(await n.add('bob', 'lesson', 'ok thanks')).toBe('rejected');
        expect(await n.add('bob', 'preference', 'Jon prefers short emails with bullet points')).toBe('added');
        expect(await n.add('bob', 'preference', 'Jon prefers SHORT e-mails, with bullet points!')).toBe('duplicate');
        expect(await n.add('bob', 'preference', 'Jon prefers short emails with bullet points, no attachments')).toBe('duplicate');
        const list = n.list('bob');
        expect(list).toHaveLength(1);
        expect(list[0].text).toMatch(/no attachments/);                       // newer wording of a preference wins
        expect(await n.add('bob', 'result', 'Pricing page built with three plans')).toBe('added');
        expect(n.list('bob')).toHaveLength(2);
        expect(overlap('Launch on Friday', 'Pricing page built')).toBe(0);
    });

    test('preferences are recognised in Jon\'s own words', () => {
        expect(isPreference('I prefer emails short and friendly')).toBe(true);
        expect(isPreference('Never publish previews')).toBe(true);
        expect(isPreference('please use Singapore spelling')).toBe(true);
        expect(isPreference('What is the launch date?')).toBe(false);
        expect(keywords('The launch of the new page')).toEqual(['launch', 'new', 'page']);
    });

    test('the file is plain text Jon can edit; edits are picked up', async () => {
        const { n, db, dir } = await store('edit');
        await n.add('alice', 'decision', 'Launch date agreed for Friday');
        const f = path.join(dir, 'alice.md');
        expect(fs.readFileSync(f, 'utf8')).toMatch(/- 2026-12-05 \[decision\] Launch date agreed for Friday/);
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('Friday', 'Monday 15 December'));
        const again = new NotesStore(db, dir, () => Date.UTC(2026, 11, 5));
        await again.init();
        expect((await again.search('alice', 'when is the launch', 3))[0].text).toMatch(/Monday 15 December/);
    });
});

describe('notes: size policy', () => {
    test('over the limit: merged by one cheap call; garbage from the call falls back to code trimming', async () => {
        const { n } = await store('size');
        for (let i = 0; i < 40; i++) await n.add('wes', i % 10 === 0 ? 'preference' : 'result', `Result number ${i} about topic${i} widget${i} details${i}`);
        expect(n.list('wes').length).toBe(40);
        expect(n.needsCompaction('wes')).toBe(true);
        const merged = await n.compact('wes', async list => [
            { date: '', kind: 'preference', text: `Jon's preferences: ${list.filter(x => x.kind === 'preference').length} kept, merged` },
            { date: '', kind: 'result', text: 'Forty widget results merged into one summary line' },
        ]);
        expect(merged).toMatchObject({ before: 40, after: 2, by: 'claude' });
        expect(n.needsCompaction('wes')).toBe(false);
        for (let i = 0; i < 40; i++) await n.add('wes', i % 10 === 0 ? 'preference' : 'result', `Another result ${i} gadget${i} item${i} fact${i}`);
        const trimmed = await n.compact('wes', async () => [{ date: '', kind: 'bogus' as any, text: '' }]);
        expect(trimmed.by).toBe('code');
        const after = n.list('wes');
        expect(after.length).toBeLessThanOrEqual(Math.floor(NOTES_POLICY.maxNotes * 0.7));
        expect(after.filter(x => x.kind === 'preference').length).toBeGreaterThanOrEqual(4); // preferences kept first
        expect((await n.search('wes', 'gadget39', 3)).length).toBe(1);          // the index follows the file
    });
});

describe('work memory', () => {
    test('room chatter never becomes work memory, summaries or search results', async () => {
        const m = new MemoryStore();
        await m.initialize(path.join(DIR, `mem-${Date.now()}.db`));
        await m.saveMemory('alice', { content: 'Pantry chat: loved the new coffee machine', type: 'chatter', timestamp: 't', importance: 0.1 });
        await m.saveMemory('alice', { content: 'Task #3 "Pricing page" completed: three plans', type: 'task_result', timestamp: 't', importance: 0.9 });
        const recent = await m.loadRecentMemories('alice', 5);
        expect(recent.map(r => r.content)).toEqual(['Task #3 "Pricing page" completed: three plans']);
        expect((await m.getUnsummarised('alice', 0)).map(r => r.content)).not.toContain('Pantry chat: loved the new coffee machine');
        expect(await m.searchMemories('alice', ftsQuery('coffee machine'), 3)).toEqual([]);
        expect(await m.searchMemories('alice', ftsQuery('pricing plans'), 3)).toHaveLength(1);
        await m.close();
    });
});

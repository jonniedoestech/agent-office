/**
 * Goal runs for the web level: "find leads until N pipelines are completed".
 * Pure helpers (no Claude, no files) so the rules are easy to test; webLeads.ts drives the loop.
 */

export interface GoalLimits {
    /** Searches the goal may run (typed + automatic). */
    maxSearches: number;
    /** New leads the goal may examine (found by its searches). */
    maxLeadsExamined: number;
    /** Fix rounds per lead while the goal runs (QA + Mr Lee). */
    maxFixRounds: number;
    /** Estimated Claude usage for the whole goal, in notional USD as reported by the CLI. */
    maxUsd: number;
}

export interface GoalConfig {
    limits: GoalLimits;
    maxTarget: number;
    /** Stages that count as a finished pipeline (Mr Lee approval is implied: only approved leads reach them). */
    successStages: string[];
    /** Outreach channels that count as a finished outreach (a draft email or a call task). */
    successChannels: string[];
    /** Customer-facing categories for automatic searches. */
    categories: string[];
    /** Neighbourhoods to rotate through when the focus names none. */
    neighbourhoods: string[];
    /** Category/name words that mark poor leads (B2B, industrial); such candidates are skipped at intake. */
    avoid: string[];
    /** Rough estimate per completed pipeline, used only to warn before a goal starts. */
    usdPerCompletedEstimate: number;
}

export type GoalStatus = 'running' | 'done' | 'limit' | 'stopped';

export interface Goal {
    id: number;
    status: GoalStatus;
    target: number;
    focus: string;
    limits: GoalLimits;
    origin: 'board' | 'request';
    taskId: number | null;
    startedAt: string;
    endedAt: string | null;
    /** Leads that were already successful before this goal started (never counted). */
    baseline: number[];
    completed: number[];
    /** Leads this goal's searches added. */
    examined: number[];
    /** Every lead the pipeline worked on during the goal (incl. candidates that were waiting before it started). */
    touched?: number[];
    searches: string[];
    usageUsd: number;
    calls: number;
    /** What the pipeline is doing right now (plain words). */
    now: string;
    /** Why the goal is not moving, and how to continue; null while it runs normally. */
    pause: { reason: string; message: string } | null;
    endReason: string | null;
    reportFile: string | null;
}

export const DEFAULT_GOAL_CONFIG: GoalConfig = {
    limits: { maxSearches: 10, maxLeadsExamined: 25, maxFixRounds: 1, maxUsd: 6 },
    maxTarget: 10,
    successStages: ['awaiting_review', 'sent'],
    successChannels: ['email', 'call'],
    categories: ['cafe', 'bakery', 'hair salon', 'florist'],
    neighbourhoods: ['Tiong Bahru', 'Joo Chiat'],
    avoid: ['b2b', 'industrial', 'wholesale', 'manufactur', 'logistics', 'warehouse', 'factory', 'freight', 'supplier', 'distributor'],
    usdPerCompletedEstimate: 1,
};

export function goalConfig(raw: any): GoalConfig {
    const d = DEFAULT_GOAL_CONFIG;
    const num = (v: unknown, def: number, min: number, max: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
    };
    const list = (v: unknown, def: string[]) => (Array.isArray(v) && v.length ? v.map(x => String(x)).filter(Boolean) : def);
    const l = raw?.limits || {};
    return {
        limits: {
            maxSearches: num(l.maxSearches, d.limits.maxSearches, 1, 100),
            maxLeadsExamined: num(l.maxLeadsExamined, d.limits.maxLeadsExamined, 1, 500),
            maxFixRounds: num(l.maxFixRounds, d.limits.maxFixRounds, 0, 5),
            maxUsd: num(l.maxUsd, d.limits.maxUsd, 0.1, 500),
        },
        maxTarget: num(raw?.maxTarget, d.maxTarget, 1, 100),
        successStages: list(raw?.success?.stages, d.successStages),
        successChannels: list(raw?.success?.channels, d.successChannels),
        categories: list(raw?.categories, d.categories),
        neighbourhoods: list(raw?.neighbourhoods, d.neighbourhoods),
        avoid: list(raw?.avoid, d.avoid).map(a => a.toLowerCase()),
        usdPerCompletedEstimate: num(raw?.usdPerCompletedEstimate, d.usdPerCompletedEstimate, 0.01, 50),
    };
}

/** A lead counts only when it finished the whole pipeline: approved by Mr Lee, outreach draft or call task ready. */
export function isSuccessful(l: { stage: string; review?: any; outreach?: any }, gc: GoalConfig): boolean {
    return gc.successStages.includes(l.stage)
        && !!l.review?.lee
        && gc.successChannels.includes(String(l.outreach?.channel || ''));
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const NUM = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)';
const toNum = (s: string) => (WORDS[s] ?? Number(s));

/**
 * Reads a goal request written by Jon. Only a number and an optional focus are taken; everything else in the text is
 * ignored (it can never change limits, stages or guardrails). Returns null when the text is not a goal request.
 */
export function parseGoalRequest(text: string, maxTarget = 10): { target: number; focus: string } | null {
    const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!t || t.length > 2000) return null;
    const patterns = [
        new RegExp(`\\buntil\\s+(?:at\\s+least\\s+)?${NUM}\\s+(?:more\\s+)?(?:lead\\s+|web\\s+)?(?:pipelines?|leads?)\\b`),
        new RegExp(`\\b${NUM}\\s+(?:more\\s+)?(?:lead\\s+)?(?:pipelines?|leads?)\\s+(?:are\\s+|have\\s+been\\s+|get\\s+)?(?:successfully\\s+|fully\\s+)?(?:completed|complete|done|finished|through)\\b`),
        new RegExp(`\\b(?:find|get|complete|finish)\\s+(?:me\\s+)?${NUM}\\s+(?:more\\s+)?(?:good\\s+|new\\s+|qualified\\s+|completed\\s+)?(?:leads?|pipelines?)\\b`),
    ];
    let n: number | null = null;
    for (const re of patterns) {
        const m = t.match(re);
        if (m) { n = toNum(m[1]); break; }
    }
    if (n === null || !Number.isFinite(n) || n < 1) return null;
    // focus: only an explicit "focus on ..." / "focusing on ..." / "targeting ..." phrase
    const raw = String(text).replace(/\s+/g, ' ');
    const fm = raw.match(/\b(?:focus(?:ing|ed)?\s+on|targeting)\s+([^.;!?\n]{2,160})/i);
    const focus = fm ? sanitiseFocus(fm[1]) : '';
    return { target: Math.min(Math.round(n), maxTarget), focus };
}

/** Is this one of Jon's simple goal commands (stop / continue), not a new goal? */
export function parseGoalCommand(text: string): 'stop' | 'continue' | null {
    const t = String(text || '').toLowerCase();
    if (/\b(stop|cancel|end)\b[^.]{0,30}\b(goal|lead (search|pipeline)|pipeline)\b/.test(t)) return 'stop';
    if (/\b(continue|resume|keep going)\b[^.]{0,30}\b(goal|lead (search|pipeline)|pipeline)\b/.test(t)) return 'continue';
    return null;
}

/** Focus is data: short, plain words only. */
export function sanitiseFocus(s: string): string {
    return String(s || '').replace(/[`{}<>[\]"\\|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Two searches are the same when they use the same words (any order, case and punctuation ignored). */
export function normaliseQuery(q: string): string {
    return String(q || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !['in', 'at', 'the', 'and', 'singapore', 'sg'].includes(w)).sort().join(' ');
}

export function isRepeatSearch(q: string, done: string[]): boolean {
    const n = normaliseQuery(q);
    return !n || done.some(d => normaliseQuery(d) === n);
}

/** Deterministic next search when the planner call fails or repeats: category x (focus or neighbourhood), never repeated. */
export function fallbackSearch(gc: GoalConfig, focus: string, done: string[]): string | null {
    const places = focus ? [focus] : gc.neighbourhoods;
    for (const place of places) for (const cat of gc.categories) {
        const q = focus ? `${cat} ${focus}` : `${cat} in ${place}`;
        if (!isRepeatSearch(q, done)) return q;
    }
    if (focus) for (const place of gc.neighbourhoods) for (const cat of gc.categories) {
        const q = `${cat} ${focus} ${place}`;
        if (!isRepeatSearch(q, done)) return q;
    }
    return null;
}

/** B2B / industrial candidates turned out to be poor leads: recognised from the category and name. */
export function avoidReason(c: { name: string; category?: string }, gc: GoalConfig): string | null {
    const hay = `${c.category || ''} ${c.name || ''}`.toLowerCase();
    const hit = gc.avoid.find(a => hay.includes(a));
    return hit ? `Not a customer-facing small business (${hit}): B2B and industrial firms are poor leads` : null;
}

export function newGoal(id: number, target: number, focus: string, gc: GoalConfig, origin: Goal['origin'], taskId: number | null, baseline: number[]): Goal {
    return {
        id, status: 'running', target, focus, limits: { ...gc.limits }, origin, taskId,
        startedAt: new Date().toISOString(), endedAt: null, baseline, completed: [], examined: [], touched: [], searches: [],
        usageUsd: 0, calls: 0, now: 'Starting', pause: null, endReason: null, reportFile: null,
    };
}

export interface ReportLead { id: number; name: string; stage: string; folder: string; channel?: string | null; skipReason?: string | null; error?: string | null; placeholders?: number; note?: string | null }

/** The final report, in plain words: what completed and where, what was skipped and why, what Jon still does by hand. */
export function goalReport(g: Goal, leads: ReportLead[]): { markdown: string; summary: string } {
    const byId = new Map(leads.map(l => [l.id, l]));
    const done = g.completed.map(id => byId.get(id)).filter(Boolean) as ReportLead[];
    const examined = g.examined.map(id => byId.get(id)).filter(Boolean) as ReportLead[];
    // Report every lead the goal found OR worked on, so nothing it spent effort on is left out.
    const worked = [...new Set([...g.examined, ...(g.touched || [])])].map(id => byId.get(id)).filter(Boolean) as ReportLead[];
    const skipped = worked.filter(l => l.stage === 'skipped');
    const errored = worked.filter(l => l.stage === 'error');
    const rejected = worked.filter(l => l.stage === 'needs_changes' && !g.completed.includes(l.id));
    const open = worked.filter(l => !g.completed.includes(l.id) && !['skipped', 'error', 'awaiting_review', 'sent', 'needs_changes'].includes(l.stage));
    const headline = g.status === 'done'
        ? `Goal reached: ${done.length} of ${g.target} pipelines completed.`
        : g.status === 'stopped'
            ? `Goal stopped by you: ${done.length} of ${g.target} pipelines completed.`
            : `Found ${done.length} of ${g.target}: ${g.endReason || 'a limit was reached'}.`;
    const md = `# Lead goal #${g.id}: ${done.length} of ${g.target} completed

${headline}
- Focus: ${g.focus || 'none (customer-facing categories across neighbourhoods)'}
- Searches run (${g.searches.length}): ${g.searches.map(s => `"${s}"`).join(', ') || 'none'}
- Leads found by this goal: ${examined.length}; leads worked on: ${worked.length}; estimated usage: $${g.usageUsd.toFixed(2)} over ${g.calls} calls
- Started ${g.startedAt}${g.endedAt ? `, ended ${g.endedAt}` : ''}

## Completed (ready for your review)
${done.map(l => `- #${l.id} ${l.name}: ${l.channel === 'email' ? 'email draft' : 'call task'}; folder: ${l.folder}${l.placeholders ? ` (${l.placeholders} placeholder(s) to fill in)` : ''}`).join('\n') || '- None yet.'}

## Skipped
${skipped.map(l => `- #${l.id} ${l.name}: ${l.skipReason || 'skipped'}`).join('\n') || '- None.'}
${rejected.length ? `\n## Not approved by Mr Lee (needs changes, not counted)\n${rejected.map(l => `- #${l.id} ${l.name}: ${l.note || 'not approved after the fix rounds'}; folder: ${l.folder}`).join('\n')}\n` : ''}${errored.length ? `\n## Stopped by errors\n${errored.map(l => `- #${l.id} ${l.name}: ${l.error || 'error'}`).join('\n')}\n` : ''}${open.length ? `\n## Still in progress (not counted)\n${open.map(l => `- #${l.id} ${l.name}: ${l.stage}`).join('\n')}\n` : ''}
## What is left for you
- Open each completed lead's README.md, fill in the placeholders and check the facts against the sources.
${rejected.length ? '- Leads Mr Lee did not approve: read his reason, then press Needs changes with your notes on the board to rebuild them, or Skip them.\n' : ''}- Nothing has been sent, published or dialled: send the email draft or make the call yourself, then mark it Sent on the board.
${skipped.some(l => /could not be checked/i.test(l.skipReason || '')) ? '- Some websites could not be loaded by the checker: look at them yourself, then press Retry on the board.\n' : ''}${g.status === 'limit' ? '- To keep going, press Continue on the lead board (the limits are extended once more) or start a new goal.\n' : ''}`;
    const summary = `${headline}${done.length ? ` Ready: ${done.map(l => `#${l.id} ${l.name}`).join(', ')}.` : ''}${skipped.length ? ` Skipped ${skipped.length}.` : ''} Estimated usage $${g.usageUsd.toFixed(2)}.`;
    return { markdown: md, summary };
}

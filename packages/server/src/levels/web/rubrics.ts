/**
 * Pure rules for the web level (unit-tested): what a valid lead is, the worth-it rubric, and priority.
 * Everything a model returns is untrusted: it is validated and reduced to plain data here.
 */

export interface WorthRubric {
    threshold: number;
    hardSkips: Array<{ id: string; label: string }>;
    criteria: Array<{ id: string; label: string; weight: number; guidance: string }>;
}

export interface LeadCandidate {
    name: string; category: string; area: string; address: string;
    phone: string; email: string; website: string;
    sources: string[];
    evidence: Array<{ fact: string; source: string }>;
    notes: string;
}

const clean = (v: unknown, max: number) => String(v ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isUrl = (u: string) => /^https?:\/\/[^\s"'<>]+$/i.test(u);

/** Singapore numbers: optional +65, 8 digits starting 3, 6, 8 or 9 → "+65XXXXXXXX". */
export function normalisePhone(s: unknown): string {
    const digits = String(s ?? '').replace(/[^\d+]/g, '').replace(/^\+?65/, '');
    return /^[3689]\d{7}$/.test(digits) ? `+65${digits}` : '';
}
export function normaliseEmail(s: unknown): string {
    const e = String(s ?? '').trim().toLowerCase().replace(/^mailto:/, '');
    return /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/.test(e) ? e : '';
}
/** Only public internet addresses: never localhost, private networks or link-local (untrusted pages could point there). */
export function isPublicHttpUrl(u: string): boolean {
    try {
        const url = new URL(u);
        if (!/^https?:$/.test(url.protocol)) return false;
        const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':')) return false;
        if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return false;
        if (h.includes(':') && (h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe80/.test(h))) return false; // IPv6 loopback/private
        return true;
    } catch { return false; }
}

export function normaliseWebsite(s: unknown): string {
    let u = String(s ?? '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try {
        const url = new URL(u);
        // listings and social pages are not the business's own website
        if (/(^|\.)(google\.|goo\.gl|facebook\.com|instagram\.com|tiktok\.com|grab\.com|foodpanda|deliveroo|yelp\.|tripadvisor\.|burpple\.com|chope\.co|quandoo|carousell|shopee|lazada|linkedin\.com|wa\.me|whatsapp)/i.test(url.hostname)) return '';
        if (!isPublicHttpUrl(url.href)) return '';
        return url.origin + (url.pathname === '/' ? '' : url.pathname);
    } catch { return ''; }
}

/** Keep a candidate only if it has a name and at least one real source; contacts must be well-formed or are dropped. */
export function validateCandidate(raw: any): { ok: true; lead: LeadCandidate } | { ok: false; reason: string } {
    const name = clean(raw?.name, 120);
    if (!name) return { ok: false, reason: 'no name' };
    const sources = (Array.isArray(raw?.sources) ? raw.sources : []).map((s: unknown) => clean(s, 400)).filter(isUrl).slice(0, 10);
    const evidence = (Array.isArray(raw?.evidence) ? raw.evidence : [])
        .map((e: any) => ({ fact: clean(e?.fact, 300), source: clean(e?.source, 400) }))
        .filter((e: { fact: string; source: string }) => e.fact && isUrl(e.source)).slice(0, 20);
    for (const e of evidence) if (!sources.includes(e.source)) sources.push(e.source);
    if (!sources.length) return { ok: false, reason: `${name}: no source URL` };
    return {
        ok: true,
        lead: {
            name, category: clean(raw?.category, 80), area: clean(raw?.area, 80), address: clean(raw?.address, 200),
            phone: normalisePhone(raw?.phone), email: normaliseEmail(raw?.email), website: normaliseWebsite(raw?.website),
            sources, evidence, notes: clean(raw?.notes, 500),
        },
    };
}

/** Same business? (name, phone or website domain) */
export function leadKey(l: { name: string; phone?: string; website?: string }): string[] {
    // Same business written differently ("Bloom & Co" / "BLOOM AND CO." / "Bloom & Co Pte Ltd") gets the same name key.
    const name = l.name.toLowerCase().replace(/&/g, ' and ').replace(/\b(pte|ltd|llp|private|limited|singapore|sg)\b/g, ' ');
    const keys = [`n:${name.replace(/[^a-z0-9]/g, '')}`];
    if (l.phone) keys.push(`p:${l.phone}`);
    if (l.website) { try { keys.push(`w:${new URL(l.website).hostname.replace(/^www\./, '')}`); } catch { /* ignore */ } }
    return keys;
}

export interface WorthResult {
    total: number;            // 0..1
    pass: boolean;
    hardSkip: string | null;  // label of the hard skip that applies
    criteria: Array<{ id: string; label: string; weight: number; score: number; reason: string; evidence: string }>;
    reason: string;           // one line for the board
}

/** Score the model's rubric answer. Missing criteria score 0; scores are clamped to 0, 0.5 or 1. */
export function scoreWorth(rubric: WorthRubric, answer: any): WorthResult {
    const byId = new Map<string, any>();
    for (const c of Array.isArray(answer?.criteria) ? answer.criteria : []) if (c?.id) byId.set(String(c.id), c);
    const criteria = rubric.criteria.map(c => {
        const a = byId.get(c.id);
        const raw = Number(a?.score);
        const score = raw >= 0.75 ? 1 : raw >= 0.25 ? 0.5 : 0;
        return { id: c.id, label: c.label, weight: c.weight, score, reason: clean(a?.reason, 300) || 'no answer', evidence: clean(a?.evidence, 400) };
    });
    const totalWeight = rubric.criteria.reduce((s, c) => s + c.weight, 0) || 1;
    const total = Math.round((criteria.reduce((s, c) => s + c.score * c.weight, 0) / totalWeight) * 100) / 100;
    const hs = (Array.isArray(answer?.hardSkips) ? answer.hardSkips : []).map((x: unknown) => String(x));
    const hard = rubric.hardSkips.find(h => hs.includes(h.id));
    const hardSkip = hard ? `${hard.label}${answer?.hardSkipReason ? `: ${clean(answer.hardSkipReason, 200)}` : ''}` : null;
    const pass = !hardSkip && total >= rubric.threshold;
    const weakest = [...criteria].sort((a, b) => a.score * a.weight - b.score * b.weight)[0];
    const reason = hardSkip ? `Skipped: ${hardSkip}`
        : pass ? `Worth it (${Math.round(total * 100)}%): ${clean(answer?.summary, 200) || criteria.filter(c => c.score === 1).map(c => c.label).join(', ')}`
        : `Skipped: a better website would not help enough (${Math.round(total * 100)}%, needs ${Math.round(rubric.threshold * 100)}%). Weakest: ${weakest?.label} (${weakest?.reason})`;
    return { total, pass, hardSkip, criteria, reason };
}

/**
 * Build order. Only leads that passed the worth-it test are ever eligible. No website comes first, then outdated
 * sites; within a group, higher worth (and for sites, more outdated) first. A lead without a site is never chosen
 * just for lacking one: it must have passed the rubric.
 */
export function priority(l: { worth_pass: boolean; website: string; worth_score: number; audit_score: number | null; audit_outdated: boolean | null }): number | null {
    if (!l.worth_pass) return null;
    if (!l.website) return 2 + l.worth_score;                                   // 2.0 - 3.0
    if (l.audit_outdated) return 1 + (l.audit_score ?? 0) * 0.5 + l.worth_score * 0.5; // 1.0 - 2.0
    return null;                                                                // modern site: not a target
}

/** Extract the first JSON object from a model reply (fenced or not). */
export function parseJson(text: string): any {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch { return null; }
}

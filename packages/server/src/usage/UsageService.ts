import fs from 'fs';
import path from 'path';
import sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import {
    GovConfig, DEFAULT_GOV, normaliseConfig, Calibration, EMPTY_CAL, observe, Reading, SpendEvent, CallKind,
    decide, Decision, hoursLeftAtPace, weekUsdPerPct,
} from './governor';

/** Which allowance a call draws from, from its purpose label. */
export function kindOf(purpose: string): CallKind {
    if (/^(pantry-chat|lab-tinker)/.test(purpose)) return 'chat';
    if (/^(summary|notes|memory)/.test(purpose)) return 'memory';
    if (/^initiative/.test(purpose)) return 'initiative';
    if (/^resume-check/.test(purpose)) return 'system';
    return 'work';
}

export interface CallRecord {
    level: string; agent: string; purpose: string; tier: string; model: string;
    inTok: number; outTok: number; costUsd: number; kind?: CallKind;
}

const WEEK_MS = 7 * 24 * 3600_000;

/**
 * The office's usage ledger and pace controller, shared by every level (one process, one file: data/usage.db).
 * Office use is counted from what every `claude` call returns; Claude's own window readings calibrate it.
 */
export class UsageService {
    private db?: Database;
    private initPromise?: Promise<void>;
    private cfg: GovConfig = { ...DEFAULT_GOV };
    private cal: Calibration = { ...EMPTY_CAL };
    private events: Array<SpendEvent & { inTok: number; outTok: number; model: string; purpose: string }> = [];
    private cumCost = 0;
    /** Injectable clock (tests run a simulated week). */
    now: () => number = () => Date.now();

    init(dbPath: string): Promise<void> {
        if (!this.initPromise) this.initPromise = this.open(dbPath);
        return this.initPromise;
    }

    private async open(dbPath: string) {
        if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        this.db = await open({ filename: dbPath, driver: sqlite3.Database });
        await this.db.exec(`
            CREATE TABLE IF NOT EXISTS usage_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, level TEXT, agent TEXT, purpose TEXT, kind TEXT,
                model TEXT, tier TEXT, in_tok INTEGER, out_tok INTEGER, cost REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_usage_at ON usage_events(at);
            CREATE TABLE IF NOT EXISTS usage_readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, source TEXT,
                five_util REAL, five_reset INTEGER, week_util REAL, week_reset INTEGER, office_cum_cost REAL
            );
            CREATE TABLE IF NOT EXISTS usage_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        `);
        const get = async (k: string) => (await this.db!.get('SELECT value FROM usage_settings WHERE key = ?', [k]))?.value;
        try { this.cfg = normaliseConfig(JSON.parse((await get('config')) || '{}')); } catch { this.cfg = { ...DEFAULT_GOV }; }
        try { this.cal = { ...EMPTY_CAL, ...JSON.parse((await get('calibration')) || '{}') }; } catch { this.cal = { ...EMPTY_CAL }; }
        this.cumCost = (await this.db.get('SELECT COALESCE(SUM(cost), 0) AS s FROM usage_events'))!.s;
        const since = this.now() - WEEK_MS - 3600_000;
        this.events = (await this.db.all('SELECT at, cost, kind, in_tok, out_tok, model, purpose FROM usage_events WHERE at > ? ORDER BY at', [since]))
            .map((r: any) => ({ at: r.at, cost: r.cost, kind: r.kind as CallKind, inTok: r.in_tok, outTok: r.out_tok, model: r.model, purpose: r.purpose }));
    }

    private async setSetting(k: string, v: unknown) {
        await this.db?.run('INSERT INTO usage_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(v)]);
    }

    config(): GovConfig { return this.cfg; }
    async saveConfig(raw: unknown): Promise<GovConfig> {
        this.cfg = normaliseConfig({ ...this.cfg, ...(raw as object) });
        await this.setSetting('config', this.cfg);
        return this.cfg;
    }
    calibration(): Calibration { return this.cal; }

    /** One finished call. */
    async record(c: CallRecord) {
        const at = this.now();
        const kind = c.kind || kindOf(c.purpose);
        const cost = Math.max(0, Number(c.costUsd) || 0);
        this.cumCost += cost;
        this.events.push({ at, cost, kind, inTok: c.inTok || 0, outTok: c.outTok || 0, model: c.model, purpose: c.purpose });
        const cutoff = at - WEEK_MS - 3600_000;
        if (this.events.length && this.events[0].at < cutoff) this.events = this.events.filter(e => e.at >= cutoff);
        await this.db?.run('INSERT INTO usage_events (at, level, agent, purpose, kind, model, tier, in_tok, out_tok, cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [at, c.level, c.agent, c.purpose, kind, c.model, c.tier, c.inTok || 0, c.outTok || 0, cost]);
    }

    /** A reading of Claude's windows: from a call (cli) or typed by Jon from his usage settings (manual). */
    async observe(r: Reading) {
        this.cal = observe(this.cal, r, this.cumCost);
        await this.setSetting('calibration', this.cal);
        await this.db?.run('INSERT INTO usage_readings (at, source, five_util, five_reset, week_util, week_reset, office_cum_cost) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [r.at, r.source, r.fiveHour?.util ?? null, r.fiveHour?.resetsAt ?? null, r.sevenDay?.util ?? null, r.sevenDay?.resetsAt ?? null, this.cumCost]);
    }

    /** Jon typed the session and weekly % shown in his Claude usage settings. */
    async manualReading(sessionPct: number, weekPct: number) {
        const ok = (v: number) => Number.isFinite(v) && v >= 0 && v <= 100;
        if (!ok(sessionPct) || !ok(weekPct)) throw new Error('Enter both percentages as numbers from 0 to 100.');
        const last = this.cal.lastReading;
        await this.observe({
            at: this.now(), source: 'manual',
            fiveHour: { util: sessionPct / 100, resetsAt: last?.fiveHour?.resetsAt ?? null },
            sevenDay: { util: weekPct / 100, resetsAt: last?.sevenDay?.resetsAt ?? null },
        });
    }

    decide(kind: CallKind): Decision { return decide(this.cfg, this.cal, this.events, this.now(), kind); }

    /** Everything the usage panel shows. */
    status() {
        const now = this.now();
        const d = this.decide('work');
        const r = this.cal.lastReading;
        const week = this.events.filter(e => e.at > d.weekEndsAt - WEEK_MS);
        const byModel: Record<string, { calls: number; inTok: number; outTok: number; usd: number }> = {};
        const byKind: Record<string, number> = {};
        for (const e of week) {
            const m = byModel[e.model] || (byModel[e.model] = { calls: 0, inTok: 0, outTok: 0, usd: 0 });
            m.calls++; m.inTok += e.inTok; m.outTok += e.outTok; m.usd += e.cost;
            byKind[e.kind] = (byKind[e.kind] || 0) + e.cost;
        }
        const work = this.events.filter(e => e.kind === 'work' && !/^web:/.test(e.purpose)).slice(-50);
        const pct = (usd: number, perPct: number | null) => (perPct ? usd / perPct : null);
        const nSess = this.cal.samplesSession.length, nWeek = this.cal.samplesWeek.length, nRatio = (this.cal.samplesRatio || []).length;
        const weekPer = weekUsdPerPct(this.cal);
        return {
            config: this.cfg,
            calibrated: d.calibrated,
            calibration: {
                source: this.cal.source, usdPerPctSession: this.cal.usdPerPctSession, usdPerPctWeek: this.cal.usdPerPctWeek,
                samplesSession: nSess, samplesWeek: nWeek, samplesRatio: nRatio, weekPerSessionRatio: this.cal.weekPerSessionRatio ?? null,
                usdPerPctWeekUsed: weekPer,
                weekBasis: nWeek ? 'measured' : nRatio ? 'ratio' : nSess ? 'assumed' : 'none',
                quality: !nSess ? 'none' : nSess < 3 || (!nWeek && !nRatio) ? 'provisional' : 'good',
                lastReadingAt: r?.at ?? null, lastReadingSource: r?.source ?? null,
                // Claude reports the windows with every call; ask Jon to check only when no reading came for a day.
                needsCheck: !r || now - r.at > 24 * 3600_000,
            },
            account: r ? {
                fiveHourPct: r.fiveHour ? Math.round(r.fiveHour.util * 100) : null, fiveHourResetsAt: r.fiveHour?.resetsAt ?? null,
                weekPct: r.sevenDay ? Math.round(r.sevenDay.util * 100) : null, weekResetsAt: r.sevenDay?.resetsAt ?? null, readingAt: r.at,
                // A window whose reset time has passed since the reading: that figure is out of date (and ignored by the guards).
                fiveHourReset: !!(r.fiveHour?.resetsAt && r.fiveHour.resetsAt <= now), weekReset: !!(r.sevenDay?.resetsAt && r.sevenDay.resetsAt <= now),
            } : null,
            office: {
                lastHourUsd: d.spentLastHour, last5hUsd: d.spentLast5h, weekUsd: d.spentWeek,
                last5hPct: pct(d.spentLast5h, this.cal.usdPerPctSession), weekPct: pct(d.spentWeek, weekPer),
                sessionTargetPct: this.cfg.sessionSharePct, weeklyTargetPct: this.cfg.weeklySharePct,
                byModel, byKind,
                avgInTokensPerWorkCall: work.length ? Math.round(work.reduce((a, e) => a + e.inTok, 0) / work.length) : null,
            },
            pace: {
                hourlyBudgetUsd: d.hourlyBudgetUsd, sessionBudgetUsd: d.sessionBudgetUsd, weeklyBudgetUsd: d.weeklyBudgetUsd,
                headroom: d.headroom, gapFactor: d.gapFactor, peak: d.peak,
                hoursLeft: hoursLeftAtPace(this.events, d, now), weekEndsAt: d.weekEndsAt,
            },
            hold: d.allow ? null : { reason: d.reason, resumeAt: d.resumeAt, kind: d.hold },
            slowed: d.allow && d.gapFactor > 1 ? d.reason : null,
            mode: { configured: this.cfg.mode, effective: d.liveEffective ? 'live' : 'eco', reason: d.liveReason },
        };
    }
}

/** One per server process: every level's room uses the same ledger and controller. */
export const usage = new UsageService();

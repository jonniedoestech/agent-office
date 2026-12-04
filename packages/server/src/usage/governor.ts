/**
 * Pace controller ("usage governor"): pure decisions, no clock, files or Claude here, so a whole simulated week can
 * be tested. The allowance unit is notional USD (the CLI's total_cost_usd, which already weights Opus > Sonnet >
 * Haiku and cache reads), converted to % of Claude's 5-hour and weekly windows by calibration.
 */

export type CallKind = 'work' | 'memory' | 'initiative' | 'chat' | 'system';
export type Mode = 'eco' | 'live';

export interface GovConfig {
    /** Office share of the weekly allowance (%). */
    weeklySharePct: number;
    /** Office share of any single 5-hour window (%). */
    sessionSharePct: number;
    /** Stop this many % before any real limit (account totals and office shares). */
    safetyMarginPct: number;
    /** Weekly reset, used only when Claude does not report it: day 0=Sun..6=Sat, local time HH:MM. */
    weeklyReset: { day: number; time: string };
    /** Local time zone offset from UTC in minutes (Singapore = 480). */
    tzOffsetMinutes: number;
    /** Optional lighter use during peak hours (weekday evenings), when the 5-hour window drains faster. */
    peak: { enabled: boolean; start: string; end: string; weekdaysOnly: boolean; factor: number };
    mode: Mode;
    liveBeatMs: number;
    liveBeatByAgent: Record<string, number>;
    /** Minimum time between two initiative calls of the same agent. */
    initiativeEveryMs: number;
    /** Live mode needs at least this much headroom in the current hour (0..1). */
    liveMinHeadroom: number;
    /** Shares of the hourly budget for room chat and initiative calls (%). */
    chatSharePct: number;
    initiativeSharePct: number;
    /** Before calibration: a fixed, conservative hourly cap. */
    uncalibratedHourlyUsd: number;
}

export const DEFAULT_GOV: GovConfig = {
    weeklySharePct: 60,
    sessionSharePct: 80,
    safetyMarginPct: 5,
    weeklyReset: { day: 1, time: '09:00' },
    tzOffsetMinutes: 480,
    peak: { enabled: false, start: '21:00', end: '03:00', weekdaysOnly: true, factor: 0.5 },
    mode: 'eco',
    liveBeatMs: 15_000,
    liveBeatByAgent: {},
    initiativeEveryMs: 10 * 60_000,
    liveMinHeadroom: 0.35,
    chatSharePct: 10,
    initiativeSharePct: 15,
    uncalibratedHourlyUsd: 0.05,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
const hhmm = (v: unknown, d: string) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);

/** Validate a config coming from the UI or the database; unknown or bad values fall back to defaults. */
export function normaliseConfig(raw: any): GovConfig {
    const d = DEFAULT_GOV;
    const byAgent: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw?.liveBeatByAgent || {})) if (/^[a-z0-9-]{1,40}$/i.test(k)) byAgent[k] = num(v, d.liveBeatMs, 5_000, 600_000);
    return {
        weeklySharePct: num(raw?.weeklySharePct, d.weeklySharePct, 1, 95),
        sessionSharePct: num(raw?.sessionSharePct, d.sessionSharePct, 1, 95),
        safetyMarginPct: num(raw?.safetyMarginPct, d.safetyMarginPct, 1, 30),
        weeklyReset: { day: Math.round(num(raw?.weeklyReset?.day, d.weeklyReset.day, 0, 6)), time: hhmm(raw?.weeklyReset?.time, d.weeklyReset.time) },
        tzOffsetMinutes: Math.round(num(raw?.tzOffsetMinutes, d.tzOffsetMinutes, -720, 840)),
        peak: {
            enabled: !!raw?.peak?.enabled,
            start: hhmm(raw?.peak?.start, d.peak.start), end: hhmm(raw?.peak?.end, d.peak.end),
            weekdaysOnly: raw?.peak?.weekdaysOnly === undefined ? d.peak.weekdaysOnly : !!raw.peak.weekdaysOnly,
            factor: num(raw?.peak?.factor, d.peak.factor, 0.05, 1),
        },
        mode: raw?.mode === 'live' ? 'live' : 'eco',
        liveBeatMs: num(raw?.liveBeatMs, d.liveBeatMs, 5_000, 600_000),
        liveBeatByAgent: byAgent,
        initiativeEveryMs: num(raw?.initiativeEveryMs, d.initiativeEveryMs, 60_000, 24 * 3600_000),
        liveMinHeadroom: num(raw?.liveMinHeadroom, d.liveMinHeadroom, 0, 0.95),
        chatSharePct: num(raw?.chatSharePct, d.chatSharePct, 0, 50),
        initiativeSharePct: num(raw?.initiativeSharePct, d.initiativeSharePct, 0, 50),
        uncalibratedHourlyUsd: num(raw?.uncalibratedHourlyUsd, d.uncalibratedHourlyUsd, 0.001, 5),
    };
}

// ─── Calibration ───

export interface WindowReading { util: number; resetsAt: number | null }
/** A reading of Claude's usage windows: from each CLI call (cli) or typed by Jon from the usage settings (manual). */
export interface Reading { at: number; fiveHour?: WindowReading; sevenDay?: WindowReading; source: 'cli' | 'manual' }
export interface Anchor { util: number; cost: number; resetsAt: number | null; at: number }

/** A utilization rise smaller than this (in % points) is too coarse to learn from (the CLI reports whole %). */
export const MIN_RISE_PCT = 2;

/**
 * One calibration step for one window. Pairs the rise in utilization since the anchor with the office spend in the
 * same time. Jon's own use in between makes the rise bigger and the sample smaller: errors are on the safe side.
 */
export function calibrateStep(anchor: Anchor | null, r: WindowReading, at: number, cumCost: number, windowMs: number): { anchor: Anchor; sample: number | null } {
    const fresh: Anchor = { util: r.util, cost: cumCost, resetsAt: r.resetsAt, at };
    const resetMoved = anchor && anchor.resetsAt && r.resetsAt && Math.abs(anchor.resetsAt - r.resetsAt) > 60_000;
    if (!anchor || resetMoved || at - anchor.at > windowMs || r.util < anchor.util - 1e-6) return { anchor: fresh, sample: null };
    const risePct = (r.util - anchor.util) * 100;
    if (risePct < MIN_RISE_PCT - 1e-6) return { anchor, sample: null };
    const spent = cumCost - anchor.cost;
    return { anchor: fresh, sample: spent > 0 ? spent / risePct : null };
}

/** Median of the most recent samples (null when there are none). */
export function estimate(samples: number[], keep = 9): number | null {
    const s = samples.filter(x => Number.isFinite(x) && x > 0).slice(-keep).sort((a, b) => a - b);
    if (!s.length) return null;
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface Calibration {
    usdPerPctSession: number | null;
    usdPerPctWeek: number | null;
    /** How many 5-hour % one week % is worth, learnt from both windows rising together (any use of the account). */
    weekPerSessionRatio?: number | null;
    samplesRatio?: number[];
    anchorBoth?: { five: number; week: number; fiveReset: number | null; weekReset: number | null; at: number } | null;
    samplesSession: number[];
    samplesWeek: number[];
    anchorSession: Anchor | null;
    anchorWeek: Anchor | null;
    lastReading: Reading | null;
    source: 'cli' | 'manual' | 'none';
}

export const EMPTY_CAL: Calibration = { usdPerPctSession: null, usdPerPctWeek: null, samplesSession: [], samplesWeek: [], anchorSession: null, anchorWeek: null, lastReading: null, source: 'none' };

/** Feed one reading (with the office's cumulative spend at that moment) into the calibration. */
export function observe(cal: Calibration, r: Reading, cumCost: number): Calibration {
    const out: Calibration = { ...cal, samplesSession: [...cal.samplesSession], samplesWeek: [...cal.samplesWeek], lastReading: r };
    if (r.fiveHour) {
        const s = calibrateStep(cal.anchorSession, r.fiveHour, r.at, cumCost, 5 * 3600_000);
        out.anchorSession = s.anchor;
        if (s.sample !== null) { out.samplesSession.push(s.sample); out.samplesSession = out.samplesSession.slice(-20); }
    }
    if (r.sevenDay) {
        const s = calibrateStep(cal.anchorWeek, r.sevenDay, r.at, cumCost, 7 * 24 * 3600_000);
        out.anchorWeek = s.anchor;
        if (s.sample !== null) { out.samplesWeek.push(s.sample); out.samplesWeek = out.samplesWeek.slice(-20); }
    }
    if (r.fiveHour && r.sevenDay) {
        // Both windows move with ALL use of the account (Jon's too), so their rise ratio is the size of a week %
        // in 5-hour %: measured from any use, no need for the office to spend 2% of a week by itself.
        const a = cal.anchorBoth, at = r.at;
        const fresh = { five: r.fiveHour.util, week: r.sevenDay.util, fiveReset: r.fiveHour.resetsAt, weekReset: r.sevenDay.resetsAt, at };
        const moved = (x: number | null, y: number | null) => !!(x && y && Math.abs(x - y) > 60_000);
        if (!a || moved(a.fiveReset, fresh.fiveReset) || moved(a.weekReset, fresh.weekReset) || at - a.at > 5 * HOUR
            || fresh.five < a.five - 1e-6 || fresh.week < a.week - 1e-6) out.anchorBoth = fresh;
        else {
            const riseWeek = (fresh.week - a.week) * 100, riseFive = (fresh.five - a.five) * 100;
            if (riseWeek >= MIN_RISE_PCT - 1e-6 && riseFive >= MIN_RISE_PCT - 1e-6) {
                out.samplesRatio = [...(cal.samplesRatio || []), riseFive / riseWeek].slice(-20);
                out.anchorBoth = fresh;
            } else out.anchorBoth = a;
        }
    }
    out.weekPerSessionRatio = estimate(out.samplesRatio || []);
    out.usdPerPctSession = estimate(out.samplesSession);
    out.usdPerPctWeek = estimate(out.samplesWeek);
    if (out.usdPerPctSession || out.usdPerPctWeek) out.source = r.source === 'manual' && cal.source !== 'cli' ? 'manual' : (cal.source === 'none' ? r.source : cal.source);
    return out;
}

/**
 * Notional USD per 1% of the week. Two estimates, both on the low (safe) side: the office's spend over a week rise
 * (too low when Jon used Claude at the same time), and the 5-hour figure times how many 5-hour % one week % is worth
 * (measured from both windows rising together, whoever used them). The larger of the two is the better one. Not
 * measured yet: the 5-hour figure itself, since a week % is never smaller than a 5-hour % (cautious, possibly slow).
 * Either way the account guards stop all thinking at (100 - margin)% of the real limits.
 */
export function weekUsdPerPct(cal: Calibration): number | null {
    if (!cal.usdPerPctSession && !cal.usdPerPctWeek) return null;
    const viaRatio = cal.usdPerPctSession ? cal.usdPerPctSession * Math.max(1, cal.weekPerSessionRatio || 1) : 0;
    return Math.max(cal.usdPerPctWeek || 0, viaRatio);
}

// ─── Time helpers (local time = UTC + offset; Singapore has no daylight saving) ───

const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export function isPeak(now: number, cfg: GovConfig): boolean {
    if (!cfg.peak.enabled) return false;
    const local = new Date(now + cfg.tzOffsetMinutes * MIN);
    const m = local.getUTCHours() * 60 + local.getUTCMinutes();
    const s = minutesOf(cfg.peak.start), e = minutesOf(cfg.peak.end);
    const wraps = e <= s;
    const inWindow = wraps ? (m >= s || m < e) : (m >= s && m < e);
    if (!inWindow) return false;
    if (!cfg.peak.weekdaysOnly) return true;
    // The evening that started the window decides the day: 01:00 Saturday belongs to Friday evening.
    const startDay = (wraps && m < e) ? (local.getUTCDay() + 6) % 7 : local.getUTCDay();
    return startDay >= 1 && startDay <= 5;
}

/** End of the current week: Claude's reported weekly reset when known, otherwise the configured day and time. */
export function weekEnd(now: number, cfg: GovConfig, reading: Reading | null): number {
    const r = reading?.sevenDay?.resetsAt;
    if (r && r > now && r - now <= WEEK + HOUR) return r;
    const local = new Date(now + cfg.tzOffsetMinutes * MIN);
    const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - cfg.tzOffsetMinutes * MIN;
    let t = dayStart + ((cfg.weeklyReset.day - local.getUTCDay() + 7) % 7) * DAY + minutesOf(cfg.weeklyReset.time) * MIN;
    while (t <= now) t += WEEK;
    return t;
}

// ─── Decisions ───

export interface SpendEvent { at: number; cost: number; kind: CallKind }
export interface Decision {
    allow: boolean;
    /** Plain words for Jon when not allowed (or when slowed). */
    reason: string | null;
    hold: null | 'account5h' | 'accountWeek' | 'officeWeek' | 'office5h' | 'hourly' | 'kind';
    resumeAt: number | null;
    calibrated: boolean;
    peak: boolean;
    hourlyBudgetUsd: number;
    sessionBudgetUsd: number;
    weeklyBudgetUsd: number;
    spentLastHour: number;
    spentLast5h: number;
    spentWeek: number;
    /** Share of this hour's budget still free (0..1). */
    headroom: number;
    /** Multiply the gap between thoughts by this (1 = normal, up to 4 = much slower). */
    gapFactor: number;
    liveEffective: boolean;
    liveReason: string | null;
    weekEndsAt: number;
}

const sum = (es: SpendEvent[]) => es.reduce((a, e) => a + e.cost, 0);
/** When enough of the oldest spend has aged out of the window to be back under the budget. */
export function resumeWhenUnder(events: SpendEvent[], budget: number, windowMs: number, now: number): number {
    const inWin = events.filter(e => e.at > now - windowMs).sort((a, b) => a.at - b.at);
    let total = sum(inWin);
    for (const e of inWin) { total -= e.cost; if (total < budget) return e.at + windowMs; }
    return now + windowMs;
}

/** Should a call of this kind run now? Pure: everything it needs is passed in. */
export function decide(cfg: GovConfig, cal: Calibration, events: SpendEvent[], now: number, kind: CallKind): Decision {
    const reading = cal.lastReading;
    const margin = cfg.safetyMarginPct;
    const calibrated = !!cal.usdPerPctSession;
    const peak = isPeak(now, cfg);
    const wEnd = weekEnd(now, cfg, reading);
    const wStart = wEnd - WEEK;
    const lastHour = events.filter(e => e.at > now - HOUR);
    const last5h = events.filter(e => e.at > now - 5 * HOUR);
    const week = events.filter(e => e.at > wStart);
    const spentLastHour = sum(lastHour), spentLast5h = sum(last5h), spentWeek = sum(week);

    let sessionBudget: number, weeklyBudget: number;
    if (calibrated) {
        sessionBudget = cal.usdPerPctSession! * cfg.sessionSharePct;
        weeklyBudget = weekUsdPerPct(cal)! * cfg.weeklySharePct;
    } else {
        sessionBudget = cfg.uncalibratedHourlyUsd * 5;
        weeklyBudget = cfg.uncalibratedHourlyUsd * 168;
    }
    // Safety margin also applies to the office's own shares.
    sessionBudget *= 1 - margin / 100;
    weeklyBudget *= 1 - margin / 100;
    let hourly = Math.min(sessionBudget / 5, weeklyBudget / 168);
    if (peak) hourly *= cfg.peak.factor;

    const base = { calibrated, peak, hourlyBudgetUsd: hourly, sessionBudgetUsd: sessionBudget, weeklyBudgetUsd: weeklyBudget, spentLastHour, spentLast5h, spentWeek, weekEndsAt: wEnd };
    const headroom = hourly > 0 ? clamp(1 - spentLastHour / hourly, 0, 1) : 0;
    const gapFactor = headroom >= 0.5 ? 1 : 1 / Math.max(headroom * 2, 0.25);
    const deny = (hold: Decision['hold'], resumeAt: number | null, reason: string): Decision =>
        ({ ...base, allow: false, hold, resumeAt, reason, headroom, gapFactor: 4, liveEffective: false, liveReason: 'the office is resting' });

    // 1. Never push Jon over a real limit (account totals reported by Claude include his own chats).
    const fresh = reading && now - reading.at < 5 * HOUR;
    if (fresh && reading!.fiveHour && reading!.fiveHour.util * 100 >= 100 - margin && kind !== 'system')
        return deny('account5h', reading!.fiveHour.resetsAt, `Your 5-hour Claude window is at ${Math.round(reading!.fiveHour.util * 100)}%: the office rests until it resets so you keep the rest.`);
    if (reading?.sevenDay && reading.sevenDay.util * 100 >= 100 - margin && (!reading.sevenDay.resetsAt || reading.sevenDay.resetsAt > now) && kind !== 'system')
        return deny('accountWeek', reading.sevenDay.resetsAt, `Your weekly Claude allowance is at ${Math.round(reading.sevenDay.util * 100)}%: the office rests until the weekly reset.`);
    if (kind === 'system') return { ...base, allow: true, hold: null, resumeAt: null, reason: null, headroom, gapFactor, liveEffective: false, liveReason: null };

    // 2. The office's own shares.
    if (spentWeek >= weeklyBudget) return deny('officeWeek', wEnd, `The office used its weekly share (${cfg.weeklySharePct}% of your week): it rests until the weekly reset.`);
    if (spentLast5h >= sessionBudget) return deny('office5h', resumeWhenUnder(last5h, sessionBudget, 5 * HOUR, now), `The office used its ${cfg.sessionSharePct}% share of this 5-hour window: it rests until older use rolls off.`);
    // Look ahead by a typical call so the hour is not overshot by the call that crosses it (one call always fits).
    // Typical call: median of the last day's calls, capped at half the hour so one unusual call cannot block it.
    const recent = events.filter(e => e.kind !== 'system' && e.at > now - DAY).slice(-20).map(e => e.cost).sort((a, b) => a - b);
    const expected = Math.min(recent.length ? recent[Math.floor(recent.length / 2)] : 0, hourly / 2);
    const pacing = `The office is pacing itself to stay inside its weekly share${peak ? ' (lighter use during peak hours)' : ''}`;
    if (spentLastHour >= hourly || (spentLastHour > 0 && spentLastHour + expected > hourly))
        return deny('hourly', resumeWhenUnder(lastHour, Math.max(0, hourly - expected), HOUR, now), `${pacing}: it rests until this hour's budget frees up.`);
    // Spread evenly through the week: never more than two hours' budget ahead of a straight line to the weekly share.
    const evenLine = weeklyBudget * clamp((now - wStart) / WEEK, 0, 1) + 2 * hourly;
    if (spentWeek > evenLine)
        return deny('hourly', Math.min(wEnd, wStart + ((spentWeek - 2 * hourly) / weeklyBudget) * WEEK), `${pacing}: it is ahead of an even weekly pace and waits for it to catch up.`);

    // 3. Small separate allowances for room chat and initiative (never at the expense of work).
    const shareOf = (k: CallKind, pct: number) => {
        const kEvents = lastHour.filter(e => e.kind === k);
        return sum(kEvents) >= hourly * pct / 100 ? resumeWhenUnder(kEvents, hourly * pct / 100, HOUR, now) : null;
    };
    if (kind === 'chat') { const r = shareOf('chat', cfg.chatSharePct); if (r) return { ...deny('kind', r, 'Room chat used its small hourly allowance.'), gapFactor }; }
    if (kind === 'initiative') { const r = shareOf('initiative', cfg.initiativeSharePct); if (r) return { ...deny('kind', r, 'Initiative calls used their small hourly allowance.'), gapFactor }; }
    if ((kind === 'initiative' || kind === 'chat') && !calibrated) return { ...deny('kind', null, 'Not calibrated yet: only work runs.'), gapFactor };

    const liveReason = cfg.mode !== 'live' ? null
        : !calibrated ? 'Live mode starts once calibration is done; running Eco for now.'
            : headroom < cfg.liveMinHeadroom ? 'Budget is tight this hour; running Eco until it frees up.' : null;
    return {
        ...base, allow: true, hold: null, resumeAt: null, headroom, gapFactor,
        reason: gapFactor > 1 ? 'The office is slowing down to stay inside this hour\'s budget.' : null,
        liveEffective: cfg.mode === 'live' && !liveReason, liveReason,
    };
}

/** Hours left at the recent pace before the office reaches its weekly share (null when idle). */
export function hoursLeftAtPace(events: SpendEvent[], d: Decision, now: number): number | null {
    const recent = sum(events.filter(e => e.at > now - 6 * HOUR)) / 6;
    if (recent <= 0) return null;
    return Math.max(0, (d.weeklyBudgetUsd - d.spentWeek) / recent);
}

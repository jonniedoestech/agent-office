import { UsageService, kindOf } from '../usage/UsageService';
import { DEFAULT_GOV, EMPTY_CAL, calibrateStep, decide, estimate, isPeak, normaliseConfig, observe, weekEnd } from '../usage/governor';

/**
 * The pace controller over simulated weeks: a fake clock and fake token counts, no Claude calls.
 */

const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
// Monday 2026-12-07 09:00 Singapore = 01:00 UTC (the configured weekly reset)
const MON_0900_SGT = Date.UTC(2026, 11, 7, 1, 0);

async function service(start: number, cfg: Record<string, unknown> = {}) {
    const svc = new UsageService();
    let t = start;
    svc.now = () => t;
    await svc.init(':memory:');
    await svc.saveConfig({ ...cfg });
    return { svc, set: (x: number) => { t = x; }, get: () => t, add: (ms: number) => { t += ms; } };
}

/** Teach the controller that 1% of the 5-hour window costs `s` and 1% of the week costs `w` (notional USD). */
async function calibrate(h: Awaited<ReturnType<typeof service>>, s: number, w: number) {
    const { svc } = h;
    const t0 = h.get();                                                     // the windows' reset times stay the same
    const r = (five: number, week: number) => svc.observe({ at: h.get(), source: 'cli', fiveHour: { util: five, resetsAt: t0 + 4 * HOUR }, sevenDay: { util: week, resetsAt: t0 + 6 * DAY } });
    await r(0.10, 0.10);
    await svc.record({ level: 'office', agent: 'cal', purpose: 'calibration', tier: 'haiku', model: 'haiku', inTok: 1000, outTok: 100, costUsd: s * 2 });
    h.add(MIN);
    await r(0.12, 0.10);                                                    // +2 points of the 5-hour window
    await svc.record({ level: 'office', agent: 'cal', purpose: 'calibration', tier: 'haiku', model: 'haiku', inTok: 1000, outTok: 100, costUsd: w * 2 - s * 2 });
    h.add(MIN);
    await r(0.12 + (w * 2 - s * 2) / s / 100, 0.12);                        // +2 points of the week since the start
}

describe('calibration', () => {
    test('learns USD per % from Claude\'s readings; needs a rise of 2+ points; a window reset starts over', () => {
        let a = calibrateStep(null, { util: 0.30, resetsAt: 1000 * HOUR }, 0, 0, 5 * HOUR);
        expect(a.sample).toBeNull();
        a = calibrateStep(a.anchor, { util: 0.31, resetsAt: 1000 * HOUR }, MIN, 0.04, 5 * HOUR);
        expect(a.sample).toBeNull();                                        // 1 point: too coarse
        a = calibrateStep(a.anchor, { util: 0.34, resetsAt: 1000 * HOUR }, 2 * MIN, 0.20, 5 * HOUR);
        expect(a.sample).toBeCloseTo(0.05);                                 // $0.20 over 4 points
        const reset = calibrateStep(a.anchor, { util: 0.05, resetsAt: 1005 * HOUR }, 3 * MIN, 0.25, 5 * HOUR);
        expect(reset.sample).toBeNull();                                    // new window: re-anchor, no bogus sample
    });

    test('Jon\'s own use at the same time only makes the estimate smaller (safer)', () => {
        let cal = observe(EMPTY_CAL, { at: 0, source: 'cli', fiveHour: { util: 0.20, resetsAt: 9 * HOUR } }, 0);
        cal = observe(cal, { at: HOUR, source: 'cli', fiveHour: { util: 0.24, resetsAt: 9 * HOUR } }, 0.20);   // office alone: $0.05 per %
        cal = observe(cal, { at: 2 * HOUR, source: 'cli', fiveHour: { util: 0.32, resetsAt: 9 * HOUR } }, 0.40); // Jon chatted too: 8 pts for $0.20
        expect(cal.samplesSession).toHaveLength(2);
        expect(cal.samplesSession[0]).toBeCloseTo(0.05);
        expect(cal.samplesSession[1]).toBeCloseTo(0.025);
        expect(cal.usdPerPctSession!).toBeLessThanOrEqual(0.05);
        expect(estimate([0.05, 0.04, 0.06, 0.05, 0.5])).toBe(0.05);         // median ignores an outlier
    });

    test('uncalibrated: conservative fixed pace, work only, Live falls back to Eco and says why', async () => {
        const h = await service(MON_0900_SGT, { mode: 'live' });
        const d = h.svc.decide('work');
        expect(d.calibrated).toBe(false);
        expect(d.hourlyBudgetUsd).toBeCloseTo(DEFAULT_GOV.uncalibratedHourlyUsd * 0.95);
        expect(d.liveEffective).toBe(false);
        expect(d.liveReason).toMatch(/calibration/);
        expect(h.svc.decide('initiative').allow).toBe(false);
        expect(h.svc.decide('chat').allow).toBe(false);
        expect(h.svc.status().calibration.needsCheck).toBe(true);
    });

    test('week size from both windows rising together (any use of the account), before the office alone moves the week', () => {
        const R = (at: number, five: number, week: number) => ({ at, source: 'cli' as const, fiveHour: { util: five, resetsAt: 4 * HOUR }, sevenDay: { util: week, resetsAt: 5 * DAY } });
        let cal = observe(EMPTY_CAL, R(0, 0.20, 0.50), 0);
        cal = observe(cal, R(HOUR, 0.24, 0.50), 0.20);                     // office: $0.05 per 5-hour %
        expect(cal.usdPerPctWeek).toBeNull();
        let d = decide(DEFAULT_GOV, cal, [], 2 * HOUR, 'work');
        expect(d.weeklyBudgetUsd).toBeCloseTo(0.05 * 60 * 0.95);            // not measured: cautious minimum
        cal = observe(cal, R(2 * HOUR, 0.40, 0.52), 0.30);                  // Jon's own use: 5-hour +20, week +2
        expect(cal.weekPerSessionRatio).toBeCloseTo(10);                    // 20 / 2, whoever used Claude
        expect(cal.usdPerPctWeek).toBeCloseTo(0.15);                        // office $0.30 / 2: too low, Jon's use counted as the office's
        const viaRatio = cal.usdPerPctSession! * 10;
        expect(viaRatio).toBeGreaterThan(0.15);
        d = decide(DEFAULT_GOV, cal, [], 2 * HOUR, 'work');
        expect(d.weeklyBudgetUsd).toBeCloseTo(viaRatio * 60 * 0.95);        // the better (larger) safe estimate wins
        // A 5-hour reset in between gives no ratio sample.
        let c2 = observe(EMPTY_CAL, R(0, 0.80, 0.50), 0);
        c2 = observe(c2, { ...R(HOUR, 0.30, 0.53), fiveHour: { util: 0.30, resetsAt: 9 * HOUR } }, 0);
        expect(c2.samplesRatio || []).toHaveLength(0);
    });

    test('manual fallback: typing the % from Claude\'s usage settings calibrates too', async () => {
        const h = await service(MON_0900_SGT);
        await h.svc.manualReading(20, 30);
        await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'haiku', model: 'haiku', inTok: 1, outTok: 1, costUsd: 0.3 });
        h.add(30 * MIN);
        await h.svc.manualReading(26, 30);
        expect(h.svc.calibration().usdPerPctSession).toBeCloseTo(0.05);
        expect(h.svc.status().calibration.source).toBe('manual');
        await expect(h.svc.manualReading(120, 10)).rejects.toThrow(/0 to 100/);
    });
});

describe('pace over a simulated week', () => {
    test('an eager office stays under the weekly share and every 5-hour ceiling, and uses most of its share', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK);
        await calibrate(h, 0.05, 0.5);                                      // 1% session = $0.05, 1% week = $0.50
        h.set(MON_0900_SGT);                                                // a fresh week
        const d0 = h.svc.decide('work');
        const weekly = 0.5 * 60 * 0.95, session = 0.05 * 80 * 0.95;
        expect(d0.weeklyBudgetUsd).toBeCloseTo(weekly);
        expect(d0.sessionBudgetUsd).toBeCloseTo(session);
        expect(d0.hourlyBudgetUsd).toBeCloseTo(Math.min(session / 5, weekly / 168));
        const spend: Array<{ at: number; cost: number }> = [];
        for (let t = MON_0900_SGT; t < MON_0900_SGT + WEEK; t += 2 * MIN) {   // tries a $0.03 call every 2 minutes
            h.set(t);
            if (h.svc.decide('work').allow) { await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'sonnet', model: 'sonnet', inTok: 1200, outTok: 300, costUsd: 0.03 }); spend.push({ at: t, cost: 0.03 }); }
        }
        const total = spend.reduce((a, e) => a + e.cost, 0);
        expect(total).toBeLessThanOrEqual(weekly + 0.0301);                 // never over the weekly share (at most the last call)
        expect(total).toBeGreaterThan(weekly * 0.85);                       // but spread out and used, not starved
        for (const e of spend) {                                            // every rolling 5 hours under the session share
            const win = spend.filter(x => x.at > e.at - 5 * HOUR && x.at <= e.at).reduce((a, x) => a + x.cost, 0);
            expect(win).toBeLessThanOrEqual(session + 0.03);
        }
        // spread evenly: every day gets a similar share
        const perDay = [0, 1, 2, 3, 4, 5, 6].map(dIdx => spend.filter(e => e.at >= MON_0900_SGT + dIdx * DAY && e.at < MON_0900_SGT + (dIdx + 1) * DAY).reduce((a, e) => a + e.cost, 0));
        expect(Math.max(...perDay) - Math.min(...perDay)).toBeLessThan(weekly / 7 * 0.25);
    });

    test('the session ceiling: when the share of the week allows more, the 5-hour share still caps it', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK, { weeklySharePct: 95, sessionSharePct: 20 });
        await calibrate(h, 0.05, 5);                                        // a huge weekly allowance
        h.set(MON_0900_SGT);
        const d = h.svc.decide('work');
        expect(d.hourlyBudgetUsd).toBeCloseTo(0.05 * 20 * 0.95 / 5);       // set by the session share
        let spent = 0;
        for (let t = MON_0900_SGT; t < MON_0900_SGT + 5 * HOUR; t += MIN) {
            h.set(t);
            if (h.svc.decide('work').allow) { await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'haiku', model: 'haiku', inTok: 900, outTok: 50, costUsd: 0.01 }); spent += 0.01; }
        }
        expect(spent).toBeLessThanOrEqual(0.05 * 20 * 0.95 + 0.01);
    });

    test('never pushes Jon over a real limit: near 100% of either window the office rests until that reset', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK);
        await calibrate(h, 0.05, 0.5);
        h.set(MON_0900_SGT);
        await h.svc.observe({ at: h.get(), source: 'cli', fiveHour: { util: 0.96, resetsAt: h.get() + 2 * HOUR }, sevenDay: { util: 0.40, resetsAt: h.get() + 5 * DAY } });
        let d = h.svc.decide('work');
        expect(d.allow).toBe(false);
        expect(d.hold).toBe('account5h');
        expect(d.resumeAt).toBe(h.get() + 2 * HOUR);
        expect(d.reason).toMatch(/96%/);
        expect(h.svc.decide('system').allow).toBe(true);                    // a tiny check call may still run
        await h.svc.observe({ at: h.get(), source: 'cli', fiveHour: { util: 0.30, resetsAt: h.get() + 5 * HOUR }, sevenDay: { util: 0.97, resetsAt: h.get() + 3 * DAY } });
        d = h.svc.decide('work');
        expect(d.hold).toBe('accountWeek');
        expect(d.resumeAt).toBe(h.get() + 3 * DAY);
    });

    test('week boundary: the weekly share used up holds until the reset, then a new week starts fresh', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK, { weeklySharePct: 10 });
        await calibrate(h, 0.05, 0.1);
        const end = MON_0900_SGT + WEEK;
        h.set(end - 2 * HOUR);
        expect(weekEnd(h.get(), h.svc.config(), null)).toBe(end);
        await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'sonnet', model: 'sonnet', inTok: 1, outTok: 1, costUsd: 5 }); // way over the share
        h.add(MIN);
        const held = h.svc.decide('work');
        expect(held.hold).toBe('officeWeek');
        expect(held.resumeAt).toBe(end);
        h.set(end + 6 * HOUR);                                              // past the rolling 5 hours of the old spike too
        const fresh = h.svc.decide('work');
        expect(fresh.allow).toBe(true);
        expect(fresh.spentWeek).toBe(0);
    });

    test('peak hours: lighter pace on weekday evenings (21:00-03:00 Singapore), normal on weekends and by day', async () => {
        const cfg = normaliseConfig({ peak: { enabled: true, factor: 0.4 } });
        const sgt = (y: number, m: number, d: number, hh: number, mm = 0) => Date.UTC(y, m, d, hh - 8, mm);
        expect(isPeak(sgt(2026, 11, 8, 22), cfg)).toBe(true);               // Tue 22:00
        expect(isPeak(sgt(2026, 11, 9, 2, 30), cfg)).toBe(true);            // Wed 02:30 (Tue evening)
        expect(isPeak(sgt(2026, 11, 9, 14), cfg)).toBe(false);              // Wed 14:00
        expect(isPeak(sgt(2026, 11, 12, 1), cfg)).toBe(true);               // Sat 01:00 belongs to Friday evening
        expect(isPeak(sgt(2026, 11, 12, 22), cfg)).toBe(false);             // Sat 22:00: weekend
        const h = await service(MON_0900_SGT - 2 * WEEK, { peak: { enabled: true, factor: 0.4 } });
        await calibrate(h, 0.05, 0.5);
        h.set(sgt(2026, 11, 8, 14)); const day = h.svc.decide('work').hourlyBudgetUsd;
        h.set(sgt(2026, 11, 8, 22)); const night = h.svc.decide('work').hourlyBudgetUsd;
        expect(night).toBeCloseTo(day * 0.4);
    });

    test('pause and resume: the hour\'s budget used up holds with a resume time; then it runs again', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK);
        await calibrate(h, 0.05, 0.5);
        h.set(MON_0900_SGT);
        const hourly = h.svc.decide('work').hourlyBudgetUsd;
        await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'sonnet', model: 'sonnet', inTok: 1, outTok: 1, costUsd: hourly * 1.01 });
        h.add(MIN);
        const d = h.svc.decide('work');
        expect(d.allow).toBe(false);
        expect(d.hold).toBe('hourly');
        expect(d.resumeAt).toBe(MON_0900_SGT + HOUR);
        expect(h.svc.status().hold!.reason).toMatch(/pacing itself/);
        h.set(d.resumeAt! + 1);
        expect(h.svc.decide('work').allow).toBe(true);
    });

    test('slows down before it stops: less headroom, longer gaps between thoughts', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK);
        await calibrate(h, 0.05, 0.5);
        h.set(MON_0900_SGT);
        const hourly = h.svc.decide('work').hourlyBudgetUsd;
        expect(h.svc.decide('work').gapFactor).toBe(1);
        for (let i = 0; i < 12; i++) await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'sonnet', model: 'sonnet', inTok: 1, outTok: 1, costUsd: hourly * 0.06 }); // 12 small calls = 72% of the hour
        const d = h.svc.decide('work');
        expect(d.allow).toBe(true);
        expect(d.gapFactor).toBeGreaterThan(1);
        expect(h.svc.status().slowed).toMatch(/slowing/);
    });
});

describe('modes and allowances', () => {
    test('Live mode needs calibration and headroom; otherwise it falls back to Eco with a reason', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK, { mode: 'live' });
        expect(h.svc.status().mode).toMatchObject({ configured: 'live', effective: 'eco' });
        await calibrate(h, 0.05, 0.5);
        h.set(MON_0900_SGT);
        expect(h.svc.status().mode).toMatchObject({ configured: 'live', effective: 'live', reason: null });
        const hourly = h.svc.decide('work').hourlyBudgetUsd;
        for (let i = 0; i < 12; i++) await h.svc.record({ level: 'office', agent: 'a', purpose: 'task#1', tier: 'sonnet', model: 'sonnet', inTok: 1, outTok: 1, costUsd: hourly * 0.06 }); // 12 small calls = 72% of the hour
        const m = h.svc.status().mode;
        expect(m.effective).toBe('eco');
        expect(m.reason).toMatch(/tight/);
    });

    test('room chat and initiative have their own small shares and never squeeze out work', async () => {
        const h = await service(MON_0900_SGT - 2 * WEEK);
        await calibrate(h, 0.05, 0.5);
        h.set(MON_0900_SGT);
        const hourly = h.svc.decide('work').hourlyBudgetUsd;
        await h.svc.record({ level: 'office', agent: 'a', purpose: 'pantry-chat', tier: 'haiku', model: 'haiku', inTok: 1, outTok: 1, costUsd: hourly * 0.11 });
        expect(h.svc.decide('chat').allow).toBe(false);                      // 10% share used
        expect(h.svc.decide('initiative').allow).toBe(true);
        expect(h.svc.decide('work').allow).toBe(true);
        expect(kindOf('lab-tinker')).toBe('chat');
        expect(kindOf('summary')).toBe('memory');
        expect(kindOf('web:build')).toBe('work');
        expect(kindOf('initiative')).toBe('initiative');
    });

    test('settings are validated and saved', async () => {
        const h = await service(MON_0900_SGT);
        const c = await h.svc.saveConfig({ weeklySharePct: 500, sessionSharePct: -3, mode: 'turbo', weeklyReset: { day: 3, time: '25:99' } });
        expect(c.weeklySharePct).toBe(95);
        expect(c.sessionSharePct).toBe(1);
        expect(c.mode).toBe('eco');
        expect(c.weeklyReset).toEqual({ day: 3, time: '09:00' });
        expect(decide(c, EMPTY_CAL, [], MON_0900_SGT, 'work').allow).toBe(true);
    });
});

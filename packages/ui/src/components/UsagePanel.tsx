import React, { useEffect, useRef, useState } from 'react';
import { getColyseusRoom } from '../game/Game';
import { FloatingPanel } from './FloatingPanel';

type Gov = any;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const box = (bg: string, border: string): React.CSSProperties => ({
    padding: '6px 8px', borderRadius: 6, fontSize: 11, background: bg, border: `1px solid ${border}`, marginBottom: 8
});
const h: React.CSSProperties = { fontSize: 11, fontWeight: 700, margin: '10px 0 4px', color: '#cbe9df' };
const row: React.CSSProperties = { fontSize: 10, color: '#cbe9df', marginBottom: 3 };
const inp: React.CSSProperties = {
    width: 56, fontSize: 10, background: 'rgba(0,0,0,0.4)', color: 'white',
    border: '1px solid rgba(255,255,255,0.25)', borderRadius: 4, padding: '2px 4px'
};
const btn: React.CSSProperties = {
    fontSize: 10, fontWeight: 700, color: 'white', background: 'rgba(108,92,231,0.6)',
    border: '1px solid rgba(108,92,231,0.8)', borderRadius: 4, padding: '3px 8px', cursor: 'pointer'
};

function ago(ts: number | null | undefined): string {
    if (!ts) return '?';
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.round(s / 60)}m`;
    return `${(s / 3600).toFixed(1)}h`;
}
function when(ts: number | null | undefined, withDay: boolean): string {
    if (!ts) return '?';
    const d = new Date(ts);
    const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return withDay ? `${DAYS[d.getDay()]} ${t}` : t;
}
const num = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

function Bar({ pct, target }: { pct: number; target: number }) {
    const w = Math.max(0, Math.min(100, pct));
    const over = pct > target;
    return (
        <div style={{ position: 'relative', height: 6, background: 'rgba(255,255,255,0.12)', borderRadius: 3, margin: '2px 0 4px' }}>
            <div style={{ width: `${w}%`, height: '100%', borderRadius: 3, background: over ? '#e67e22' : '#2ecc71' }} />
            <div style={{ position: 'absolute', left: `${Math.min(100, target)}%`, top: -1, bottom: -1, width: 2, background: 'white' }} />
        </div>
    );
}

export function UsagePanel() {
    const [gov, setGov] = useState<Gov | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [rs, setRs] = useState('');
    const [rw, setRw] = useState('');
    const [form, setForm] = useState<any>(null);
    const dirty = useRef(false);
    const pendingSave = useRef(false);

    useEffect(() => {
        const t = setInterval(() => {
            const room: any = getColyseusRoom();
            if (!room) return;
            clearInterval(t);
            room.onMessage('usage-governor', (g: Gov) => {
                setGov(g);
                setErr(null);
                if (pendingSave.current) { pendingSave.current = false; setSaved(true); dirty.current = false; }
                if (!dirty.current) setForm(toForm(g.config));
            });
            room.onMessage('usage-governor-error', (m: { message: string }) => setErr(m?.message ?? 'Error'));
            room.send('governor-get', {});
        }, 500);
        return () => clearInterval(t);
    }, []);

    function toForm(c: any) {
        return {
            weeklySharePct: c.weeklySharePct, sessionSharePct: c.sessionSharePct, safetyMarginPct: c.safetyMarginPct,
            day: c.weeklyReset?.day ?? 0, time: c.weeklyReset?.time ?? '00:00',
            peakEnabled: !!c.peak?.enabled, peakFactorPct: Math.round((c.peak?.factor ?? 0.5) * 100),
            mode: c.mode, beatSec: Math.round((c.liveBeatMs ?? 15000) / 1000),
            initMin: Math.round((c.initiativeEveryMs ?? 600000) / 60000)
        };
    }
    const setF = (k: string, v: any) => { dirty.current = true; setSaved(false); setForm((f: any) => ({ ...f, [k]: v })); };

    const send = (type: string, payload: unknown) => (getColyseusRoom() as any)?.send(type, payload);

    const saveSettings = () => {
        if (!form || !gov) return;
        pendingSave.current = true;
        send('governor-save', {
            config: {
                weeklySharePct: Number(form.weeklySharePct),
                sessionSharePct: Number(form.sessionSharePct),
                safetyMarginPct: Number(form.safetyMarginPct),
                weeklyReset: { day: Number(form.day), time: form.time },
                peak: { ...gov.config.peak, enabled: form.peakEnabled, factor: Number(form.peakFactorPct) / 100 },
                mode: form.mode,
                liveBeatMs: Math.max(1, Number(form.beatSec)) * 1000,
                initiativeEveryMs: Math.max(1, Number(form.initMin)) * 60000
            }
        });
    };
    const saveReading = () => {
        const s = Number(rs), w = Number(rw);
        if (!isFinite(s) || !isFinite(w) || rs === '' || rw === '') return;
        send('governor-reading', { sessionPct: s, weekPct: w });
        setRs(''); setRw('');
    };

    const fmtPct = (p: number) => (p < 10 ? p.toFixed(1) : String(Math.round(p)));
    const g = gov;
    const acct = g?.account;
    const off = g?.office;
    const pace = g?.pace;
    const cal = g?.calibration;

    return (
        <FloatingPanel id="usage-governor" title="📊 Usage" subtitle="Claude budget" width={320}
            defaultDock="right" defaultY={120} zIndex={14} closable defaultMinimized>
            <div style={{ maxHeight: 520, overflowY: 'auto', color: 'white', paddingRight: 2 }}>
                {err && <div style={box('rgba(231,76,60,0.25)', '#e74c3c')}>{err}</div>}
                {!g && !err && <div style={{ fontSize: 11, color: '#86c6b5' }}>Waiting for usage data...</div>}
                {g && (<>
                    {g.hold
                        ? <div style={box('rgba(231,76,60,0.25)', '#e74c3c')}>Resting: {g.hold.reason}</div>
                        : g.slowed
                            ? <div style={box('rgba(243,156,18,0.25)', '#f39c12')}>Slowing: {g.slowed}</div>
                            : <div style={box('rgba(46,204,113,0.2)', '#2ecc71')}>Running normally</div>}
                    <div style={row}>
                        Mode: <b>{g.mode.effective === 'live' ? 'Live' : 'Eco'}</b>
                        {g.mode.configured !== g.mode.effective && g.mode.reason ? ` (${g.mode.reason})` : ''}
                    </div>

                    <div style={h}>Your Claude account</div>
                    {acct ? (<>
                        {acct.fiveHourReset
                            ? <div style={row}>5-hour window: <b>reset</b> at {when(acct.fiveHourResetsAt, false)} (new figure after the next call)</div>
                            : <div style={row}>5-hour window: <b>{acct.fiveHourPct ?? '?'}%</b>
                                {acct.fiveHourResetsAt ? ` (resets ${when(acct.fiveHourResetsAt, false)})` : ''}</div>}
                        {acct.weekReset
                            ? <div style={row}>Week: <b>reset</b> at {when(acct.weekResetsAt, true)} (new figure after the next call)</div>
                            : <div style={row}>Week: <b>{acct.weekPct ?? '?'}%</b>
                                {acct.weekResetsAt ? ` (resets ${when(acct.weekResetsAt, true)})` : ''}</div>}
                        <div style={{ ...row, opacity: 0.7 }}>as reported by Claude {ago(acct.readingAt)} ago</div>
                    </>) : (
                        <div style={row}>No reading yet — it appears after the office's first Claude call.</div>
                    )}

                    <div style={h}>Office use</div>
                    <div style={row}>This 5-hour window:{' '}
                        {off.last5hPct != null
                            ? <><b>{fmtPct(off.last5hPct)}%</b> of window (target ≤ {off.sessionTargetPct}%)</>
                            : <>{off.last5hUsd.toFixed(2)} units (calibrating)</>}
                    </div>
                    {off.last5hPct != null && <Bar pct={off.last5hPct} target={off.sessionTargetPct} />}
                    <div style={row}>This week:{' '}
                        {off.weekPct != null
                            ? <><b>{fmtPct(off.weekPct)}%</b> of your week (target {off.weeklyTargetPct}%)</>
                            : <>{off.weekUsd.toFixed(2)} units (calibrating)</>}
                    </div>
                    {off.weekPct != null && <Bar pct={off.weekPct} target={off.weeklyTargetPct} />}
                    <div style={row}>Hourly budget used: {Math.round((1 - pace.headroom) * 100)}%</div>
                    <div style={row}>At this pace: {pace.hoursLeft != null ? `~${Math.round(pace.hoursLeft)}h of weekly share left` : 'idle'}</div>
                    <div style={row}>Week resets {when(pace.weekEndsAt, true)}</div>
                    {pace.peak && <div style={{ ...row, color: '#f1c40f' }}>Peak hours: lighter use right now</div>}

                    <div style={h}>Models (this week)</div>
                    <table style={{ width: '100%', fontSize: 10, color: '#cbe9df', borderCollapse: 'collapse' }}>
                        <thead><tr style={{ textAlign: 'left', opacity: 0.7 }}>
                            <th>Model</th><th>Calls</th><th>Tok in</th><th>Tok out</th></tr></thead>
                        <tbody>
                            {Object.entries(off.byModel ?? {}).map(([m, v]: [string, any]) => (
                                <tr key={m}><td>{m}</td><td>{v.calls}</td><td>{num(v.inTok)}</td><td>{num(v.outTok)}</td></tr>
                            ))}
                        </tbody>
                    </table>
                    <div style={{ ...row, marginTop: 3 }}>Avg tokens per work request: {off.avgInTokensPerWorkCall != null ? num(off.avgInTokensPerWorkCall) : '-'}</div>

                    <div style={h}>Calibration</div>
                    <div style={row}>
                        {cal.quality === 'none' && "Not calibrated: running at a cautious fixed pace until Claude's readings come in (automatic) or you enter them below."}
                        {cal.quality === 'provisional' && `Provisional (${cal.samplesSession} five-hour reading${cal.samplesSession === 1 ? '' : 's'})`}
                        {cal.quality === 'good' && 'Good'}
                    </div>
                    {cal.weekBasis === 'assumed' && <div style={{ ...row, color: '#f1c40f' }}>Week size not measured yet: assuming the cautious minimum, so the office runs slower than your weekly share until Claude's week figure moves by 2%.</div>}
                    {cal.weekBasis === 'ratio' && <div style={row}>Week size: measured from how your two windows rise together.</div>}
                    {cal.source !== 'none' && <div style={row}>Source: {cal.source === 'cli' ? 'automatic from Claude' : 'entered by you'}</div>}
                    {cal.needsCheck && <div style={{ ...row, color: '#f1c40f' }}>Please check your Claude usage settings and enter the two numbers below.</div>}
                    <div style={{ ...row, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <label>Session % <input type="number" min={0} max={100} style={inp} value={rs} onChange={(e) => setRs(e.target.value)} /></label>
                        <label>Weekly % <input type="number" min={0} max={100} style={inp} value={rw} onChange={(e) => setRw(e.target.value)} /></label>
                        <button style={btn} onClick={saveReading}>Save reading</button>
                    </div>

                    <div style={{ ...h, cursor: 'pointer' }} onClick={() => setShowSettings((s) => !s)}>
                        {showSettings ? '▾' : '▸'} Settings
                    </div>
                    {showSettings && form && (
                        <div style={{ fontSize: 10, color: '#cbe9df', display: 'grid', gap: 5 }}>
                            <label>Weekly share % <input type="number" style={inp} value={form.weeklySharePct} onChange={(e) => setF('weeklySharePct', e.target.value)} /> (default 60)</label>
                            <label>Max share of any 5-hour window % <input type="number" style={inp} value={form.sessionSharePct} onChange={(e) => setF('sessionSharePct', e.target.value)} /> (80)</label>
                            <label>Safety margin % <input type="number" style={inp} value={form.safetyMarginPct} onChange={(e) => setF('safetyMarginPct', e.target.value)} /> (5)</label>
                            <div>Weekly reset{' '}
                                <select style={{ ...inp, width: 60 }} value={form.day} onChange={(e) => setF('day', e.target.value)}>
                                    {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                                </select>{' '}
                                <input type="text" style={inp} value={form.time} placeholder="HH:MM" onChange={(e) => setF('time', e.target.value)} />
                                <div style={{ opacity: 0.6 }}>used only if Claude does not report it</div>
                            </div>
                            <label>
                                <input type="checkbox" checked={form.peakEnabled} onChange={(e) => setF('peakEnabled', e.target.checked)} />{' '}
                                Lighter use on weekday evenings (21:00–03:00 Singapore){' '}
                                <input type="number" style={{ ...inp, width: 44 }} value={form.peakFactorPct} onChange={(e) => setF('peakFactorPct', e.target.value)} /> %
                            </label>
                            <div>
                                <label><input type="radio" checked={form.mode === 'eco'} onChange={() => setF('mode', 'eco')} /> Eco</label>{' '}
                                <label><input type="radio" checked={form.mode === 'live'} onChange={() => setF('mode', 'live')} /> Live</label>
                                <div style={{ opacity: 0.7 }}>Eco: agents think only when they have work.</div>
                                <div style={{ opacity: 0.7 }}>Live: agents keep a 15-second rhythm; most beats cost nothing; occasional tiny initiative calls; needs calibration and falls back to Eco when the budget is tight.</div>
                            </div>
                            <label>Live beat seconds <input type="number" style={inp} value={form.beatSec} onChange={(e) => setF('beatSec', e.target.value)} /></label>
                            <label>Initiative minimum minutes <input type="number" style={inp} value={form.initMin} onChange={(e) => setF('initMin', e.target.value)} /></label>
                            <div><button style={btn} onClick={saveSettings}>Save</button>{saved && <span style={{ marginLeft: 8, color: '#2ecc71' }}>Saved</span>}</div>
                        </div>
                    )}
                </>)}
            </div>
        </FloatingPanel>
    );
}

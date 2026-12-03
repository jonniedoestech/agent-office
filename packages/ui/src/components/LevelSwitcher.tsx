import React, { useEffect, useState } from 'react';
import { getColyseusRoom, serverHttpUrl } from '../game/Game';

interface LevelEntry { id: string; name: string; goal: string; tint: string | null; hasWorkflow: boolean }
interface LevelsPayload { active: string; levels: LevelEntry[]; errors: string[] }

export function LevelSwitcher() {
    const [data, setData] = useState<LevelsPayload | null>(null);
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const accept = (p: LevelsPayload) => {
            if (!cancelled && p && Array.isArray(p.levels)) {
                setData({ active: p.active, levels: p.levels, errors: Array.isArray(p.errors) ? p.errors : [] });
            }
        };
        fetch(`${serverHttpUrl()}/api/levels`).then(r => r.json()).then(accept).catch(() => { /* room message will fill it */ });
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('levels', accept);
            room.send('sync-request', {});
            clearInterval(t);
        }, 500);
        return () => { cancelled = true; clearInterval(t); };
    }, []);

    if (!data) return null;
    const active = data.levels.find(l => l.id === data.active);
    const pendingLevel = data.levels.find(l => l.id === pending);

    const doSwitch = () => {
        const room = getColyseusRoom();
        if (!room || !pending) return;
        room.send('set-level', { id: pending });
        setTimeout(() => window.location.reload(), 400);
    };

    const btn: React.CSSProperties = {
        padding: '4px 12px', borderRadius: 6, border: 'none', fontSize: 11, fontWeight: 'bold', cursor: 'pointer', color: 'white'
    };

    return (
        <div style={{ position: 'absolute', top: 12, right: 340, zIndex: 30, color: 'white' }}>
            <button
                type="button"
                onClick={() => { setOpen(o => !o); setPending(null); }}
                style={{
                    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 16,
                    background: 'rgba(10,10,30,0.92)', border: '1px solid rgba(108,92,231,0.5)',
                    color: 'white', fontSize: 12, fontWeight: 'bold', cursor: 'pointer'
                }}
            >
                <span>🏢 {active?.name || data.active}</span>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: active?.tint || '#6c5ce7' }} />
                <span style={{ fontSize: 10, opacity: 0.7 }}>▾</span>
            </button>
            {open && (
                <div style={{
                    position: 'absolute', top: 36, right: 0, width: 300, padding: 8, borderRadius: 10,
                    background: 'rgba(10,10,30,0.96)', border: '1px solid rgba(108,92,231,0.4)',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.5)'
                }}>
                    {data.levels.map(l => (
                        <div
                            key={l.id}
                            onClick={() => { if (l.id !== data.active) setPending(l.id); }}
                            style={{
                                padding: '6px 8px', borderRadius: 6, marginBottom: 4,
                                cursor: l.id === data.active ? 'default' : 'pointer',
                                background: pending === l.id ? 'rgba(108,92,231,0.25)' : 'rgba(255,255,255,0.05)',
                                borderLeft: `3px solid ${l.tint || '#6c5ce7'}`
                            }}
                        >
                            <div style={{ fontSize: 12, fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: 6 }}>
                                {l.name}
                                {l.id === data.active && (
                                    <span style={{ padding: '0 6px', borderRadius: 8, fontSize: 9, background: 'rgba(0,184,148,0.25)', color: '#55efc4' }}>active</span>
                                )}
                            </div>
                            <div style={{ fontSize: 10, color: '#888', marginTop: 2 }}>{l.goal}</div>
                        </div>
                    ))}
                    {pendingLevel && (
                        <div style={{ marginTop: 6, padding: 8, borderRadius: 6, background: 'rgba(253,203,110,0.08)', border: '1px solid rgba(253,203,110,0.45)' }}>
                            <div style={{ fontSize: 11, color: '#fdcb6e', marginBottom: 6 }}>
                                Switch the building to {pendingLevel.name}? Only the active level's agents run; the others pause.
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                                <button type="button" onClick={doSwitch} style={{ ...btn, background: '#6c5ce7' }}>Switch</button>
                                <button type="button" onClick={() => setPending(null)} style={{ ...btn, background: 'transparent', border: '1px solid #666', color: '#ccc' }}>Cancel</button>
                            </div>
                        </div>
                    )}
                    {data.errors.length > 0 && (
                        <div style={{ marginTop: 6, fontSize: 10, color: '#e17055' }}>
                            {data.errors.map((e, i) => <div key={i}>⚠ {e}</div>)}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

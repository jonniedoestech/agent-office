import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface OfficeStatus { paused: boolean; reason: string | null; simulated?: boolean; sleeping?: boolean }

/** ⚙️ Settings: small panel, bottom-left. Holds the dev toggle for the out-of-credits sleep flow. */
export function SettingsPanel() {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<OfficeStatus | null>(null);

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('office-status', (s: OfficeStatus) => setStatus(s));
            room.send('sync-request', {});
            clearInterval(t);
        }, 500);
        return () => clearInterval(t);
    }, []);

    const asleep = !!status?.paused && status.reason === 'usage_limit';
    const toggleCredits = () => getColyseusRoom()?.send('dev-credits', { out: !asleep });

    const btn: React.CSSProperties = {
        padding: '6px 10px', borderRadius: 6, border: 'none', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', color: 'white',
    };

    return (
        <div style={{ position: 'absolute', left: 20, bottom: 92, zIndex: 12 }}>
            {open && (
                <div style={{
                    position: 'absolute', left: 0, bottom: 38, width: 300, padding: 12, borderRadius: 10,
                    backgroundColor: 'rgba(10,10,30,0.95)', border: '1px solid rgba(108,92,231,0.4)', color: 'white',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.5)', fontSize: '11px'
                }}>
                    <div style={{ fontWeight: 'bold', fontSize: '13px', marginBottom: 8 }}>⚙️ Settings</div>
                    <div style={{ borderTop: '1px solid #333', paddingTop: 8 }}>
                        <div style={{ fontWeight: 'bold', color: '#fdcb6e', marginBottom: 4 }}>Developer</div>
                        <div style={{ color: '#aaa', marginBottom: 6 }}>
                            Test the out-of-credits flow without using your Claude allowance. While simulated, no Claude calls are made.
                        </div>
                        <button type="button" onClick={toggleCredits} style={{ ...btn, backgroundColor: asleep ? '#00b894' : '#6366f1' }}>
                            {asleep ? '🌅 Wake Up' : '💤 Simulate Out of Credits'}
                        </button>
                        {asleep && !status?.simulated && (
                            <div style={{ color: '#fab1a0', marginTop: 6 }}>This is a real usage limit: Wake Up runs one tiny check call first.</div>
                        )}
                    </div>
                </div>
            )}
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} style={{
                ...btn, backgroundColor: 'rgba(10,10,30,0.9)', border: '1px solid rgba(108,92,231,0.5)', padding: '7px 12px'
            }}>
                ⚙️ Settings
            </button>
        </div>
    );
}

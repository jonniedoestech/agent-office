import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface OfficeStatus {
    paused: boolean;
    reason: 'usage_limit' | 'budget' | 'steps' | null;
    message: string;
    resetAt: string | null;
}

export function OfficeStatusBanner() {
    const [status, setStatus] = useState<OfficeStatus | null>(null);
    const [checking, setChecking] = useState(false);

    useEffect(() => {
        const checkRoom = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('office-status', (s: OfficeStatus) => {
                setStatus(s);
                setChecking(false);
            });
            room.send('sync-request', {});
            clearInterval(checkRoom);
        }, 500);
        return () => clearInterval(checkRoom);
    }, []);

    if (!status || !status.paused) return null;

    const limit = status.reason === 'usage_limit';
    const accent = limit ? '#e74c3c' : '#f39c12';

    const resume = () => {
        const room = getColyseusRoom();
        if (!room) return;
        setChecking(true);
        room.send('resume-office', {});
    };

    return (
        <div style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
            maxWidth: 520, width: 'calc(100% - 32px)', boxSizing: 'border-box', zIndex: 50,
            backgroundColor: limit ? 'rgba(60,10,10,0.96)' : 'rgba(60,40,5,0.96)',
            border: `2px solid ${accent}`, borderRadius: 10, padding: '12px 16px',
            color: 'white', boxShadow: '0 8px 32px rgba(0,0,0,0.6)', fontSize: '12px'
        }}>
            <div style={{ fontWeight: 'bold', fontSize: '14px', color: accent, marginBottom: 4 }}>
                {limit ? 'Claude usage limit reached' : 'Office paused'}
            </div>
            <div style={{ marginBottom: 4 }}>{status.message}</div>
            {status.resetAt && <div style={{ fontSize: '11px', opacity: 0.8, marginBottom: 4 }}>{status.resetAt}</div>}
            <button onClick={resume} disabled={checking} style={{
                marginTop: 6, padding: '6px 16px', borderRadius: 6, border: 'none',
                backgroundColor: accent, color: 'white', fontWeight: 'bold',
                cursor: checking ? 'default' : 'pointer', opacity: checking ? 0.7 : 1
            }}>
                {checking ? 'Checking...' : 'Resume'}
            </button>
        </div>
    );
}

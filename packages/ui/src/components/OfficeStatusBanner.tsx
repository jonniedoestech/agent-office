import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface OfficeStatus {
    paused: boolean;
    reason: 'usage_limit' | 'budget' | 'steps' | null;
    message: string;
    resetAt: string | null;
    simulated?: boolean;
    sleeping?: boolean;
    rosterError?: string | null;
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

    if (status?.rosterError) {
        return (
            <div role="alert" style={{
                position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 51, maxWidth: 560,
                width: 'calc(100% - 32px)', boxSizing: 'border-box', backgroundColor: 'rgba(60,10,10,0.96)',
                border: '2px solid #e74c3c', borderRadius: 10, padding: '10px 14px', color: 'white', fontSize: '12px'
            }}>
                <b style={{ color: '#ff7675' }}>Agents could not be loaded.</b> {status.rosterError} Check config/claude.config.json and the server window, then restart the server.
            </div>
        );
    }
    if (!status || !status.paused) return null;

    const limit = status.reason === 'usage_limit';
    const accent = limit ? '#e74c3c' : '#f39c12';

    const resume = () => {
        const room = getColyseusRoom();
        if (!room) return;
        setChecking(true);
        room.send('resume-office', {});
    };

    if (limit) {
        return (
            <div role="status" style={{
                position: 'fixed', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 50,
                maxWidth: 640, width: 'calc(100% - 32px)', boxSizing: 'border-box',
                display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                backgroundColor: 'rgba(15,23,42,0.94)', border: '1px solid #6366f1', borderRadius: 999,
                padding: '6px 8px 6px 16px', color: '#e0e7ff', fontSize: '12px', boxShadow: '0 6px 20px rgba(0,0,0,0.45)'
            }}>
                <span style={{ fontSize: '15px' }}>💤</span>
                <span style={{ flex: 1, minWidth: 180 }}>
                    <b>Claude credits depleted{status.simulated ? ' (simulated)' : ''}</b>: the office is asleep. Tasks are paused and kept.
                    {status.resetAt && <span style={{ opacity: 0.75 }}> Resets: {status.resetAt}.</span>}
                </span>
                <button onClick={resume} disabled={checking} title={status.simulated ? 'Ends the simulation; no Claude call is made' : 'Runs one tiny check call; wakes the office only if Claude answers'} style={{
                    padding: '5px 12px', borderRadius: 999, border: 'none', backgroundColor: '#6366f1', color: 'white',
                    fontWeight: 'bold', fontSize: '11px', cursor: checking ? 'default' : 'pointer', opacity: checking ? 0.7 : 1
                }}>
                    {checking ? 'Checking...' : 'Credits Restored — Wake Office'}
                </button>
            </div>
        );
    }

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

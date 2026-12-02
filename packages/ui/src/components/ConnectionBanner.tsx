import React, { useEffect, useState } from 'react';
import { eventBus } from '../events';
import { ConnectionState, getConnectionState, serverHttpUrl } from '../game/Game';

/**
 * Says clearly when the office on screen is not live, instead of showing an empty or frozen office.
 * - disconnected / failed: checks every 3 s whether the server is back, then reloads the page once.
 * - outdated: the running server is older than this page (it was not restarted after an update). No reload loop.
 */
export function ConnectionBanner() {
    const [conn, setConn] = useState<ConnectionState>(getConnectionState());

    useEffect(() => {
        const on = (e: Event) => setConn((e as CustomEvent).detail as ConnectionState);
        eventBus.addEventListener('connection-status', on);
        return () => eventBus.removeEventListener('connection-status', on);
    }, []);

    useEffect(() => {
        if (conn.state !== 'disconnected' && conn.state !== 'failed') return;
        const timer = setInterval(async () => {
            try {
                await fetch(`${serverHttpUrl()}/api/offices`, { mode: 'no-cors', cache: 'no-store' }); // resolves once the server answers
                window.location.reload();
            } catch { /* still down */ }
        }, 3000);
        return () => clearInterval(timer);
    }, [conn.state]);

    if (conn.state === 'ok' || conn.state === 'connecting') return null;
    const outdated = conn.state === 'outdated';
    return (
        <div role="alert" style={{
            position: 'fixed', bottom: 150, left: '50%', transform: 'translateX(-50%)', zIndex: 70,
            maxWidth: 560, width: 'calc(100% - 32px)', boxSizing: 'border-box',
            backgroundColor: 'rgba(60,35,5,0.97)', border: '2px solid #f39c12', borderRadius: 10,
            padding: '10px 14px', color: 'white', fontSize: '12px', boxShadow: '0 8px 32px rgba(0,0,0,0.6)'
        }}>
            <div style={{ fontWeight: 'bold', color: '#fdcb6e', marginBottom: 4 }}>
                {outdated ? '⚠️ The office server needs a restart' : '⚠️ Not connected to the office server'}
            </div>
            <div style={{ marginBottom: 6 }}>
                {outdated
                    ? 'The server that is running is an older version than this page, so agents can be missing or frozen. Stop it (Ctrl+C in its window), then run npm run build and npm start.'
                    : 'The office on screen is not live, so agents may be missing. Make sure the server is running (npm start). This page reconnects by itself when the server is back.'}
            </div>
            {conn.detail && <div style={{ fontSize: '10px', opacity: 0.7, marginBottom: 6 }}>Details: {conn.detail}</div>}
            <button type="button" onClick={() => window.location.reload()} style={{
                padding: '5px 12px', borderRadius: 6, border: 'none', backgroundColor: '#f39c12', color: 'white',
                fontWeight: 'bold', fontSize: '11px', cursor: 'pointer'
            }}>Reload now</button>
        </div>
    );
}

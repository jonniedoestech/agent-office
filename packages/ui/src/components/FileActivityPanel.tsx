import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';
import { FloatingPanel } from './FloatingPanel';

interface FileEntry {
    id: string | number;
    at: number | string;
    agentId: string;
    agentName: string;
    taskId?: number | null;
    action: string;
    path: string;
    result: 'ok' | 'blocked' | 'error';
    detail: string;
}

const MAX_ENTRIES = 300;

const fromAudit = (r: any): FileEntry => ({
    id: r.id, at: r.at, agentId: r.agent_id, agentName: r.agent_name, taskId: r.task_id,
    action: r.action, path: r.path, result: r.result, detail: r.detail
});

const timeOf = (at: number | string) => {
    const d = new Date(at);
    return isNaN(d.getTime()) ? '' : d.toTimeString().slice(0, 8);
};

const midTruncate = (s: string, max = 44) => {
    if (!s || s.length <= max) return s || '';
    const keep = max - 1;
    const head = Math.ceil(keep / 3);
    return `${s.slice(0, head)}…${s.slice(s.length - (keep - head))}`;
};

export function FileActivityPanel() {
    const [entries, setEntries] = useState<FileEntry[]>([]);
    const [blockedOnly, setBlockedOnly] = useState(false);

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('file-audit', (rows: any[]) => {
                setEntries(Array.isArray(rows) ? rows.map(fromAudit).slice(0, MAX_ENTRIES) : []);
            });
            room.onMessage('file-activity', (e: FileEntry) => {
                if (!e) return;
                setEntries(prev => [e, ...prev.filter(x => x.id !== e.id)].slice(0, MAX_ENTRIES));
            });
            room.send('file-audit-get', {});
            clearInterval(t);
        }, 500);
        return () => clearInterval(t);
    }, []);

    const blockedCount = entries.filter(e => e.result === 'blocked').length;
    const shown = blockedOnly ? entries.filter(e => e.result === 'blocked') : entries;

    const resultEl = (r: FileEntry['result']) => {
        if (r === 'ok') return <span style={{ color: '#00b894' }}>✓</span>;
        if (r === 'blocked') return <span style={{ color: '#ff5252', fontWeight: 'bold' }}>🚫 BLOCKED</span>;
        return <span style={{ color: '#fdcb6e' }}>⚠</span>;
    };

    return (
        <FloatingPanel id="file-activity" title="📁 File Activity" subtitle="Every agent file action"
            width={360} height={280} defaultDock="right" defaultY={150} zIndex={14} closable>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '10px', color: '#aaa', marginBottom: 6 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={blockedOnly} onChange={e => setBlockedOnly(e.target.checked)} />
                    Blocked only
                </label>
                <span style={{ color: blockedCount ? '#ff5252' : '#888' }}>{blockedCount} blocked</span>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', fontSize: '11px' }}>
                {shown.length === 0 && (
                    <div style={{ color: '#666', fontStyle: 'italic', fontSize: '11px' }}>No file activity yet.</div>
                )}
                {shown.map(e => (
                    <div key={e.id} style={{ padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ color: '#888', fontFamily: 'monospace', fontSize: '10px' }}>{timeOf(e.at)}</span>
                            <b style={{ color: '#d6d0ff' }}>{e.agentName}</b>
                            {e.taskId ? <span style={{ color: '#888' }}>#{e.taskId}</span> : null}
                            <span style={{ color: '#a29bfe' }}>{e.action}</span>
                            <span title={e.path} style={{ fontFamily: 'monospace', fontSize: '10px', color: '#ddd' }}>{midTruncate(e.path)}</span>
                            <span style={{ marginLeft: 'auto' }}>{resultEl(e.result)}</span>
                        </div>
                        {e.detail && <div style={{ fontSize: '10px', color: '#888', marginTop: 1 }}>{e.detail}</div>}
                    </div>
                ))}
            </div>
        </FloatingPanel>
    );
}

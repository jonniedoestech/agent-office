import React, { useEffect, useRef, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface OutputFile { name: string; size: number; safe: boolean }
interface TaskOutput {
    taskId: number; title: string; status: 'completed' | 'blocked'; folder: string;
    files: OutputFile[]; primary: string | null; autoOpened: string | null;
}
interface OpenResult { ok: boolean; message: string }

const humanSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

const midTruncate = (s: string, max = 54) => {
    if (s.length <= max) return s;
    const keep = max - 3;
    const head = Math.ceil(keep / 2);
    return `${s.slice(0, head)}...${s.slice(s.length - (keep - head))}`;
};

/** Prominent card shown when a top-level task finishes: lists output files and lets the user open them. */
export function TaskCompletedCard() {
    const [queue, setQueue] = useState<TaskOutput[]>([]);
    const [result, setResult] = useState<OpenResult | null>(null);
    const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('task-output', (o: TaskOutput) => {
                if (!o || typeof o.taskId !== 'number') return;
                // Newest first; a repeat for the same task replaces the older entry.
                setQueue(q => [o, ...q.filter(x => x.taskId !== o.taskId)].slice(0, 10));
                setResult(null);
            });
            room.onMessage('open-output-result', (r: OpenResult) => {
                setResult(r);
                if (resultTimer.current) clearTimeout(resultTimer.current);
                resultTimer.current = setTimeout(() => setResult(null), 4000);
            });
            clearInterval(t);
        }, 500);
        const onShow = (e: Event) => {
            const taskId = (e as CustomEvent).detail?.taskId;
            if (typeof taskId === 'number') getColyseusRoom()?.send('task-output-get', { taskId });
        };
        window.addEventListener('show-task-output', onShow);
        return () => {
            clearInterval(t);
            window.removeEventListener('show-task-output', onShow);
            if (resultTimer.current) clearTimeout(resultTimer.current);
        };
    }, []);

    const cur = queue[0];
    if (!cur) return null;

    const blocked = cur.status === 'blocked';
    const accent = blocked ? '#e17055' : '#00b894';
    const open = (file?: string) => getColyseusRoom()?.send('open-output', file ? { taskId: cur.taskId, file } : { taskId: cur.taskId });
    const dismiss = () => { setQueue(q => q.slice(1)); setResult(null); };
    const next = () => setQueue(q => (q.length > 1 ? [...q.slice(1), q[0]] : q));

    const small: React.CSSProperties = {
        padding: '3px 8px', borderRadius: 5, border: `1px solid ${accent}`, backgroundColor: 'transparent',
        color: accent, fontSize: '10px', fontWeight: 'bold', cursor: 'pointer', whiteSpace: 'nowrap'
    };
    const badge: React.CSSProperties = {
        padding: '0 6px', borderRadius: 8, fontSize: '9px', backgroundColor: 'rgba(108,92,231,0.35)', color: '#d6d0ff'
    };

    return (
        <div style={{
            position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)',
            width: 'min(460px, calc(100% - 32px))', zIndex: 60, boxSizing: 'border-box',
            backgroundColor: 'rgba(10,10,30,0.92)', color: 'white', padding: 14, borderRadius: 12,
            border: `1px solid ${accent}`, boxShadow: '0 8px 32px rgba(0,0,0,0.5)', backdropFilter: 'blur(8px)'
        }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 'bold', fontSize: '13px', color: accent }}>
                        {blocked ? '⛔ Task stopped' : '✅ Task Completed'}
                    </div>
                    <div style={{ fontSize: '12px', marginTop: 2, wordBreak: 'break-word' }}>#{cur.taskId} {cur.title}</div>
                </div>
                {queue.length > 1 && (
                    <button type="button" onClick={next} title="Show the next finished task" style={{
                        background: 'none', border: 'none', color: '#a29bfe', fontSize: '10px', cursor: 'pointer', padding: 0
                    }}>+{queue.length - 1} more ›</button>
                )}
                <button type="button" onClick={dismiss} aria-label="Close" style={{
                    background: 'none', border: 'none', color: '#aaa', fontSize: '16px', lineHeight: 1, cursor: 'pointer', padding: 0
                }}>×</button>
            </div>

            <div title={cur.folder} style={{ fontFamily: 'monospace', fontSize: '10px', color: '#999', marginTop: 6 }}>
                {midTruncate(cur.folder)}
            </div>

            {cur.files.length > 0 && (
                <div style={{ marginTop: 8, maxHeight: 160, overflowY: 'auto' }}>
                    {cur.files.map(f => (
                        <div key={f.name} style={{
                            display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px', marginBottom: 3,
                            borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.05)', fontSize: '11px'
                        }}>
                            <span title={f.name} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                            {f.name === cur.primary && <span style={badge}>main</span>}
                            {f.name === 'README_SUMMARY.md' && <span style={badge}>summary</span>}
                            <span style={{ color: '#888', fontSize: '10px' }}>{humanSize(f.size)}</span>
                            <button type="button" onClick={() => open(f.name)} style={small}>
                                {f.safe ? 'Open File' : 'Show in Folder'}
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <button type="button" onClick={() => open()} style={{
                width: '100%', marginTop: 8, padding: '9px 12px', borderRadius: 8, border: 'none',
                backgroundColor: blocked ? '#e17055' : '#00b894', color: 'white', fontSize: '13px', fontWeight: 'bold', cursor: 'pointer'
            }}>📂 Open Output Folder</button>

            {cur.autoOpened && <div style={{ fontSize: '10px', color: '#aaa', marginTop: 6 }}>Opened automatically: {cur.autoOpened}</div>}
            {result && <div style={{ fontSize: '11px', marginTop: 6, color: result.ok ? '#00b894' : '#e17055' }}>{result.message}</div>}
        </div>
    );
}

import React, { useEffect, useState } from 'react';
import { eventBus } from '../events';
import { isPanelClosed, setPanelClosed } from './FloatingPanel';
import { getColyseusRoom } from '../game/Game';

const PANELS = [
    { id: 'office-chat', label: '💬 Chat', name: 'chat' },
    { id: 'agent-pulse', label: '📈 Pulse', name: 'pulse' },
    { id: 'file-activity', label: '📁 Files', name: 'files' },
    { id: 'lead-board', label: '🌐 Leads', name: 'leads' },
    { id: 'usage-governor', label: '📊 Usage', name: 'usage' }
];

export function PanelToolbar() {
    const [closed, setClosed] = useState<Record<string, boolean>>(() =>
        Object.fromEntries(PANELS.map((p) => [p.id, isPanelClosed(p.id)]))
    );
    const [unread, setUnread] = useState(0);
    const [blockedNew, setBlockedNew] = useState(0);
    const [hasWorkflow, setHasWorkflow] = useState(false);
    const filesClosed = closed['file-activity'];
    const filesClosedRef = React.useRef(filesClosed);
    filesClosedRef.current = filesClosed;

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('workflow-sync', () => setHasWorkflow(true));
            room.onMessage('file-activity', (e: { result?: string }) => {
                if (filesClosedRef.current && e?.result === 'blocked') setBlockedNew((n) => n + 1);
            });
            clearInterval(t);
        }, 500);
        return () => clearInterval(t);
    }, []);

    useEffect(() => {
        const onVisibility = (e: Event) => {
            const { id, closed: value } = (e as CustomEvent<{ id: string; closed: boolean }>).detail ?? {};
            if (!id) return;
            setClosed((prev) => ({ ...prev, [id]: value }));
            if (id === 'office-chat' && !value) setUnread(0);
            if (id === 'file-activity' && !value) setBlockedNew(0);
        };
        window.addEventListener('panel-visibility', onVisibility);
        return () => window.removeEventListener('panel-visibility', onVisibility);
    }, []);

    const chatClosed = closed['office-chat'];
    useEffect(() => {
        if (!chatClosed) return;
        const onChat = () => setUnread((n) => n + 1);
        eventBus.addEventListener('chat-message', onChat);
        return () => eventBus.removeEventListener('chat-message', onChat);
    }, [chatClosed]);

    return (
        <div style={{ position: 'absolute', left: 116, bottom: 92, zIndex: 13, display: 'flex', gap: 6 }}>
            {PANELS.filter((p) => p.id !== 'lead-board' || hasWorkflow).map((p) => (
                <button
                    key={p.id}
                    onClick={() => setPanelClosed(p.id, !closed[p.id])}
                    title={`${closed[p.id] ? 'Show' : 'Hide'} ${p.name}`}
                    style={{
                        padding: '7px 12px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 'bold',
                        color: 'white',
                        background: 'rgba(10,10,30,0.9)',
                        border: '1px solid rgba(108,92,231,0.5)',
                        cursor: 'pointer',
                        opacity: closed[p.id] ? 0.7 : 1
                    }}
                >
                    {p.label}
                    {p.id === 'office-chat' && chatClosed && unread > 0 && (
                        <span style={{
                            marginLeft: 6,
                            padding: '1px 6px',
                            borderRadius: 8,
                            background: '#e74c3c',
                            fontSize: 10
                        }}>
                            {unread}
                        </span>
                    )}
                    {p.id === 'file-activity' && filesClosed && blockedNew > 0 && (
                        <span style={{
                            marginLeft: 6,
                            padding: '1px 6px',
                            borderRadius: 8,
                            background: '#e74c3c',
                            fontSize: 10
                        }}>
                            {blockedNew}
                        </span>
                    )}
                </button>
            ))}
        </div>
    );
}

import React, { useEffect, useState } from 'react';
import { eventBus } from '../events';
import { isPanelClosed, setPanelClosed } from './FloatingPanel';

const PANELS = [
    { id: 'office-chat', label: '💬 Chat', name: 'chat' },
    { id: 'agent-pulse', label: '📈 Pulse', name: 'pulse' }
];

export function PanelToolbar() {
    const [closed, setClosed] = useState<Record<string, boolean>>(() =>
        Object.fromEntries(PANELS.map((p) => [p.id, isPanelClosed(p.id)]))
    );
    const [unread, setUnread] = useState(0);

    useEffect(() => {
        const onVisibility = (e: Event) => {
            const { id, closed: value } = (e as CustomEvent<{ id: string; closed: boolean }>).detail ?? {};
            if (!id) return;
            setClosed((prev) => ({ ...prev, [id]: value }));
            if (id === 'office-chat' && !value) setUnread(0);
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
            {PANELS.map((p) => (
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
                </button>
            ))}
        </div>
    );
}

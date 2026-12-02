import React, { useState, useEffect, useRef } from 'react';
import { eventBus } from '../events';
import { FloatingPanel } from './FloatingPanel';
import { getColyseusRoom } from '../game/Game';

export function ChatPanel() {
    const [messages, setMessages] = useState<{ sender: string, text: string }[]>([
        { sender: 'System', text: 'Office environment initialized.' }
    ]);
    const [input, setInput] = useState('');
    const endRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleChat = (e: any) => {
            setMessages(prev => [...prev, e.detail]);
        };
        eventBus.addEventListener('chat-message', handleChat);
        return () => eventBus.removeEventListener('chat-message', handleChat);
    }, []);

    useEffect(() => {
        endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => {
        const onVisibility = (e: Event) => {
            const { id, closed } = (e as CustomEvent).detail ?? {};
            if (id === 'office-chat' && closed === false) {
                requestAnimationFrame(() => endRef.current?.scrollIntoView());
            }
        };
        window.addEventListener('panel-visibility', onVisibility);
        return () => window.removeEventListener('panel-visibility', onVisibility);
    }, []);

    const send = () => {
        if (!input.trim()) return;
        const room = getColyseusRoom();
        if (room) {
            room.send('chat', { text: input });
            setInput('');
        } else {
            setMessages(prev => [...prev, { sender: 'System', text: 'Error: Cannot send message, Colyseus not connected.' }]);
        }
    };

    return (
        <FloatingPanel id="office-chat" title="Office Chat" width={300} height={360} defaultDock="right" defaultY={Math.max(20, window.innerHeight - 440)} zIndex={14} closable>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', fontSize: '14px', marginBottom: 10, paddingRight: 4 }}>
                {messages.map((m, i) => (
                    <p key={i} style={{ margin: '6px 0', lineHeight: '1.4' }}>
                        <strong style={{ color: m.sender === 'System' ? '#00eeff' : '#aaffaa' }}>{m.sender}:</strong> {m.text}
                    </p>
                ))}
                <div ref={endRef} />
            </div>
            <input
                type="text"
                placeholder="Send a message..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && send()}
                style={{ width: '100%', padding: '10px', boxSizing: 'border-box', background: '#333', color: 'white', border: '1px solid #444', borderRadius: 4, outline: 'none' }}
            />
        </FloatingPanel>
    );
}

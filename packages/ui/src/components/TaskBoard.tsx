import React, { useState, useEffect } from 'react';
import { getColyseusRoom } from '../game/Game';

interface TaskItem {
    id: number;
    title: string;
    assigned_to: string;
    status: string;
    tier: string;
    model: string;
    result: string;
}

interface RosterEntry { id: string; name: string; role: string; tier: string; }

interface Usage {
    calls: number;
    costUsd: number;
    sessionBudgetUsd: number;
    byModel: Record<string, { calls: number; inTok: number; outTok: number }>;
    steps: Record<string, number>;
    maxStepsPerAgent: number;
    paused: boolean;
}

const shortModel = (m: string) => {
    if (!m) return '';
    const l = m.toLowerCase();
    for (const k of ['haiku', 'sonnet', 'opus']) if (l.includes(k)) return k;
    return m;
};

export function TaskBoard() {
    const [tasks, setTasks] = useState<TaskItem[]>([]);
    const [newTask, setNewTask] = useState('');
    const [targetAgent, setTargetAgent] = useState('auto');
    const [tier, setTier] = useState('auto');
    const [roster, setRoster] = useState<RosterEntry[]>([]);
    const [usage, setUsage] = useState<Usage | null>(null);
    const [expanded, setExpanded] = useState<Record<number, boolean>>({});

    useEffect(() => {
        const checkRoom = setInterval(() => {
            const room = getColyseusRoom();
            if (room) {
                room.onMessage('task-update', (data: any) => {
                    setTasks(prev => {
                        let existing = prev.find(t => t.id === data.id);
                        if (!existing) existing = prev.find(t => t.title === data.task);
                        if (existing) {
                            return prev.map(t => t === existing ? {
                                ...t,
                                status: data.status,
                                assigned_to: data.agentId ?? t.assigned_to,
                                tier: data.tier ?? t.tier,
                                model: data.model ?? t.model,
                                result: data.result ?? t.result
                            } : t);
                        }
                        return [...prev, {
                            id: typeof data.id === 'number' ? data.id : Date.now(),
                            title: data.task,
                            assigned_to: data.agentId || '',
                            status: data.status,
                            tier: data.tier || '',
                            model: data.model || '',
                            result: data.result || ''
                        }];
                    });
                });
                room.onMessage('tasks-sync', (serverTasks: any[]) => {
                    setTasks(serverTasks.map(t => ({
                        id: t.id,
                        title: t.title,
                        assigned_to: t.assigned_to || '',
                        status: t.status,
                        tier: t.tier || '',
                        model: t.model || '',
                        result: t.result || ''
                    })));
                });
                room.onMessage('agents-sync', (agents: RosterEntry[]) => {
                    setRoster(Array.isArray(agents) ? agents : []);
                });
                room.onMessage('usage-update', (u: Usage) => setUsage(u));
                // Join-time messages can arrive before these handlers exist; ask the server to resend.
                room.send('sync-request', {});
                clearInterval(checkRoom);
            }
        }, 500);
        return () => clearInterval(checkRoom);
    }, []);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!newTask.trim()) return;
        const room = getColyseusRoom();
        if (room) {
            room.send('assign-task', {
                title: newTask,
                agentId: targetAgent === 'auto' ? undefined : targetAgent,
                tier: tier === 'auto' ? undefined : tier
            });
            setNewTask('');
        }
    };

    const resume = () => {
        const room = getColyseusRoom();
        if (room) room.send('reset-budget', {});
    };

    const statusColor = (s: string) => {
        if (s === 'completed') return '#00b894';
        if (s === 'in_progress') return '#fdcb6e';
        if (s === 'blocked') return '#e17055';
        if (s === 'paused') return '#74b9ff';
        return '#dfe6e9';
    };

    const statusIcon = (s: string) => {
        if (s === 'completed') return '✅';
        if (s === 'in_progress') return '🔄';
        if (s === 'blocked') return '⛔';
        if (s === 'paused') return '⏸️';
        return '⏳';
    };

    const assigneeName = (id: string) => roster.find(r => r.id === id)?.name || id || 'Unassigned';

    const selectStyle: React.CSSProperties = {
        padding: '6px', borderRadius: 6,
        border: '1px solid #444', backgroundColor: '#1a1a3e',
        color: '#aaa', fontSize: '11px'
    };

    return (
        <div style={{
            position: 'absolute', left: 20, top: 20, width: 280,
            backgroundColor: 'rgba(10,10,30,0.92)', color: 'white',
            padding: 16, borderRadius: 12,
            boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(108,92,231,0.3)',
            maxHeight: '50vh', display: 'flex', flexDirection: 'column'
        }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', display: 'flex', alignItems: 'center', gap: 6 }}>
                📋 Task Board
            </h3>

            {/* Task Assignment Form */}
            <form onSubmit={handleSubmit} style={{ marginBottom: 10 }}>
                <input
                    type="text"
                    value={newTask}
                    onChange={(e) => setNewTask(e.target.value)}
                    placeholder="Assign a task..."
                    style={{
                        width: '100%', padding: '8px 10px', borderRadius: 6,
                        border: '1px solid #444', backgroundColor: '#1a1a3e',
                        color: 'white', fontSize: '12px', outline: 'none',
                        boxSizing: 'border-box', marginBottom: 6
                    }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                    <select
                        value={targetAgent}
                        onChange={(e) => setTargetAgent(e.target.value)}
                        style={{ ...selectStyle, flex: 1, minWidth: 0 }}
                    >
                        <option value="auto">🤖 Auto-assign</option>
                        {roster.map(r => (
                            <option key={r.id} value={r.id}>{r.name} ({r.role})</option>
                        ))}
                    </select>
                    <select
                        value={tier}
                        onChange={(e) => setTier(e.target.value)}
                        style={selectStyle}
                    >
                        <option value="auto">Auto</option>
                        <option value="haiku">Haiku</option>
                        <option value="sonnet">Sonnet</option>
                        <option value="opus">Opus</option>
                    </select>
                    <button type="submit" style={{
                        padding: '6px 14px', borderRadius: 6, border: 'none',
                        backgroundColor: '#6c5ce7', color: 'white', fontSize: '11px',
                        cursor: 'pointer', fontWeight: 'bold'
                    }}>
                        Assign
                    </button>
                </div>
            </form>

            {/* Task List */}
            <div style={{ flex: 1, overflowY: 'auto', fontSize: '12px' }}>
                {tasks.length === 0 && (
                    <p style={{ color: '#666', fontStyle: 'italic', margin: 0, fontSize: '11px' }}>
                        No tasks yet. Type above to assign work to agents!
                    </p>
                )}
                {tasks.map(task => {
                    const badge = shortModel(task.model) || task.tier;
                    const isOpen = !!expanded[task.id];
                    const hasResult = task.status === 'completed' && !!task.result;
                    return (
                        <div key={task.id} style={{
                            padding: '6px 8px', marginBottom: 4, borderRadius: 6,
                            backgroundColor: 'rgba(255,255,255,0.05)',
                            borderLeft: `3px solid ${statusColor(task.status)}`
                        }}>
                            <div style={{ fontWeight: 'bold', fontSize: '11px' }}>
                                {statusIcon(task.status)} {task.title}
                            </div>
                            <div style={{ fontSize: '10px', color: '#888', marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span>→ {assigneeName(task.assigned_to)}</span>
                                {badge && (
                                    <span style={{
                                        padding: '0 6px', borderRadius: 8, fontSize: '9px',
                                        backgroundColor: 'rgba(108,92,231,0.35)', color: '#d6d0ff'
                                    }}>{badge}</span>
                                )}
                                {hasResult && (
                                    <button
                                        type="button"
                                        onClick={() => setExpanded(p => ({ ...p, [task.id]: !p[task.id] }))}
                                        style={{
                                            marginLeft: 'auto', background: 'none', border: 'none',
                                            color: '#a29bfe', fontSize: '10px', cursor: 'pointer', padding: 0
                                        }}
                                    >
                                        {isOpen ? 'Hide result ▲' : 'Show result ▼'}
                                    </button>
                                )}
                            </div>
                            {hasResult && isOpen && (
                                <div style={{
                                    marginTop: 4, padding: 6, borderRadius: 4,
                                    backgroundColor: 'rgba(0,0,0,0.3)', color: '#ccc',
                                    fontSize: '10px', whiteSpace: 'pre-wrap',
                                    maxHeight: 120, overflowY: 'auto'
                                }}>
                                    {task.result}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            <div style={{ marginTop: 8, fontSize: '10px', color: '#888', borderTop: '1px solid #333', paddingTop: 6 }}>
                {usage ? (
                    <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>
                                {usage.calls} calls • ${usage.costUsd.toFixed(2)} / ${usage.sessionBudgetUsd.toFixed(2)}
                            </span>
                            {usage.paused && (
                                <>
                                    <span style={{ color: '#e17055', fontWeight: 'bold' }}>PAUSED</span>
                                    <button type="button" onClick={resume} style={{
                                        marginLeft: 'auto', padding: '2px 8px', borderRadius: 6, border: 'none',
                                        backgroundColor: '#e17055', color: 'white', fontSize: '10px',
                                        cursor: 'pointer', fontWeight: 'bold'
                                    }}>Resume</button>
                                </>
                            )}
                        </div>
                        {Object.keys(usage.byModel || {}).length > 0 && (
                            <div style={{ marginTop: 2, color: '#666' }}>
                                {Object.entries(usage.byModel).map(([m, v]) => `${shortModel(m)}: ${v.calls}`).join(' • ')}
                            </div>
                        )}
                    </>
                ) : (
                    <span style={{ color: '#555' }}>Usage: waiting for server...</span>
                )}
            </div>
        </div>
    );
}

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
    questions?: ClarifyQuestion[];
    hasOutput?: boolean;
    allowEdits?: boolean;
    allowDeletes?: boolean;
    topLevel?: boolean;
}

interface ClarifyQuestion { q: string; default: string }

const parseQuestions = (clarify: unknown): ClarifyQuestion[] | undefined => {
    try { const q = JSON.parse(String(clarify || '{}')).questions; return Array.isArray(q) && q.length ? q : undefined; } catch { return undefined; }
};

/** The Manager's questions for one request: one field per question (empty = use the default). */
function ClarifyCard({ task }: { task: TaskItem }) {
    const [answers, setAnswers] = useState<string[]>(() => (task.questions || []).map(() => ''));
    const [sent, setSent] = useState(false);
    const send = (skip: boolean) => {
        const room = getColyseusRoom();
        if (!room || sent) return;
        room.send('clarify-answer', { taskId: task.id, answers: skip ? [] : answers, skip });
        setSent(true);
    };
    const field: React.CSSProperties = {
        width: '100%', boxSizing: 'border-box', padding: '5px 7px', borderRadius: 5, border: '1px solid #555',
        backgroundColor: '#11122b', color: 'white', fontSize: '11px', marginTop: 2
    };
    return (
        <div style={{ marginTop: 6, padding: 8, borderRadius: 6, backgroundColor: 'rgba(253,203,110,0.08)', border: '1px solid rgba(253,203,110,0.45)' }}>
            <div style={{ fontSize: '11px', color: '#fdcb6e', fontWeight: 'bold', marginBottom: 4 }}>❓ Mr Lee needs a few details</div>
            {(task.questions || []).map((q, i) => (
                <label key={i} style={{ display: 'block', fontSize: '11px', color: '#ddd', marginBottom: 6 }}>
                    {i + 1}. {q.q}
                    <input
                        type="text" value={answers[i] || ''} disabled={sent} placeholder={`Default: ${q.default}`}
                        onChange={e => setAnswers(a => a.map((v, j) => (j === i ? e.target.value : v)))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); send(false); } }}
                        style={field}
                    />
                </label>
            ))}
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                <button type="button" disabled={sent} onClick={() => send(false)} style={{
                    flex: 1, padding: '5px 8px', borderRadius: 5, border: 'none', backgroundColor: '#6c5ce7', color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer'
                }}>Send answers</button>
                <button type="button" disabled={sent} onClick={() => send(true)} title="Use every default and start now" style={{
                    flex: 1, padding: '5px 8px', borderRadius: 5, border: '1px solid #fdcb6e', backgroundColor: 'transparent', color: '#fdcb6e', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer'
                }}>Proceed with Defaults</button>
            </div>
            {sent && <div style={{ fontSize: '10px', color: '#aaa', marginTop: 4 }}>Sent. Compiling the brief...</div>}
        </div>
    );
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
    const [allowEdits, setAllowEdits] = useState(false);
    const [allowDeletes, setAllowDeletes] = useState(false);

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
                                result: data.result ?? t.result,
                                questions: data.questions ?? (data.status === 'awaiting_clarification' ? t.questions : undefined),
                                allowEdits: typeof data.allowEdits === 'boolean' ? data.allowEdits : t.allowEdits,
                                allowDeletes: typeof data.allowDeletes === 'boolean' ? data.allowDeletes : t.allowDeletes
                            } : t);
                        }
                        return [...prev, {
                            id: typeof data.id === 'number' ? data.id : Date.now(),
                            title: data.task,
                            assigned_to: data.agentId || '',
                            status: data.status,
                            tier: data.tier || '',
                            model: data.model || '',
                            result: data.result || '',
                            questions: data.questions,
                            allowEdits: !!data.allowEdits,
                            allowDeletes: !!data.allowDeletes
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
                        result: t.result || '',
                        questions: t.status === 'awaiting_clarification' ? parseQuestions(t.clarify) : undefined,
                        hasOutput: !!t.output_dir && !t.parent_id,
                        allowEdits: !!t.allow_edits,
                        allowDeletes: !!t.allow_deletes,
                        topLevel: !t.parent_id
                    })));
                });
                room.onMessage('task-output', (o: { taskId: number }) => {
                    setTasks(prev => prev.map(t => (t.id === o?.taskId ? { ...t, hasOutput: true } : t)));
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
                tier: tier === 'auto' ? undefined : tier,
                allowEdits,
                allowDeletes
            });
            setNewTask('');
            setAllowEdits(false);
            setAllowDeletes(false);
        }
    };

    const setPermissions = (task: TaskItem, edits: boolean, deletes: boolean) => {
        const room = getColyseusRoom();
        if (!room) return;
        room.send('task-permissions', { taskId: task.id, allowEdits: edits, allowDeletes: deletes });
        setTasks(prev => prev.map(t => (t.id === task.id ? { ...t, allowEdits: edits, allowDeletes: deletes } : t)));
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
        if (s === 'clarifying' || s === 'awaiting_clarification') return '#fdcb6e';
        return '#dfe6e9';
    };

    const statusIcon = (s: string) => {
        if (s === 'completed') return '✅';
        if (s === 'in_progress') return '🔄';
        if (s === 'blocked') return '⛔';
        if (s === 'paused') return '⏸️';
        if (s === 'clarifying') return '🤔';
        if (s === 'awaiting_clarification') return '❓';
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
                <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: '10px', color: '#aaa' }}>
                    <label title="Lets agents change, overwrite, rename or move existing files for this task. A backup is kept." style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                        <input type="checkbox" checked={allowEdits} onChange={e => setAllowEdits(e.target.checked)} />
                        ✏️ Allow edits
                    </label>
                    <label title="Lets agents delete files for this task. Deleted files go to a recoverable trash." style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                        <input type="checkbox" checked={allowDeletes} onChange={e => setAllowDeletes(e.target.checked)} />
                        🗑️ Allow deletes
                    </label>
                </div>
            </form>

            {/* Task List */}
            <div style={{ flex: 1, overflowY: 'auto', fontSize: '12px' }}>
                {tasks.length === 0 && (
                    <p style={{ color: '#666', fontStyle: 'italic', margin: 0, fontSize: '11px' }}>
                        No tasks yet. Type above to assign work to agents!
                    </p>
                )}
                {/* Requests waiting for your answers stay at the top so the questions are always in view. */}
                {[...tasks].sort((a, b) => Number(b.status === 'awaiting_clarification') - Number(a.status === 'awaiting_clarification')).map(task => {
                    const badge = shortModel(task.model) || task.tier;
                    const isOpen = !!expanded[task.id];
                    const hasResult = (task.status === 'completed' || task.status === 'blocked') && !!task.result;
                    const liveLine = task.status === 'in_progress' && !!task.result;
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
                                {task.hasOutput && (task.status === 'completed' || task.status === 'blocked') && (
                                    <button
                                        type="button"
                                        onClick={() => window.dispatchEvent(new CustomEvent('show-task-output', { detail: { taskId: task.id } }))}
                                        style={{
                                            marginLeft: 'auto', background: 'none', border: 'none',
                                            color: '#00b894', fontSize: '10px', cursor: 'pointer', padding: 0
                                        }}
                                    >
                                        📂 Output
                                    </button>
                                )}
                                {hasResult && (
                                    <button
                                        type="button"
                                        onClick={() => setExpanded(p => ({ ...p, [task.id]: !p[task.id] }))}
                                        style={{
                                            marginLeft: task.hasOutput ? 0 : 'auto', background: 'none', border: 'none',
                                            color: '#a29bfe', fontSize: '10px', cursor: 'pointer', padding: 0
                                        }}
                                    >
                                        {isOpen ? 'Hide result ▲' : 'Show result ▼'}
                                    </button>
                                )}
                            </div>
                            {(task.allowEdits || task.allowDeletes || (task.topLevel && task.status !== 'completed' && task.status !== 'blocked')) && (
                                <div style={{ fontSize: '9px', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                    {task.allowEdits && <span style={{ padding: '0 6px', borderRadius: 8, backgroundColor: 'rgba(253,203,110,0.18)', color: '#fdcb6e' }}>✏️ edits</span>}
                                    {task.allowDeletes && <span style={{ padding: '0 6px', borderRadius: 8, backgroundColor: 'rgba(225,112,85,0.2)', color: '#fab1a0' }}>🗑️ deletes</span>}
                                    {task.topLevel && task.status !== 'completed' && task.status !== 'blocked' && (
                                        <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                                            <button type="button" title="Toggle: allow agents to edit existing files for this task"
                                                onClick={() => setPermissions(task, !task.allowEdits, !!task.allowDeletes)}
                                                style={{ background: 'none', border: '1px solid #555', borderRadius: 4, color: task.allowEdits ? '#fdcb6e' : '#888', fontSize: '9px', cursor: 'pointer', padding: '0 5px' }}>
                                                ✏️ {task.allowEdits ? 'on' : 'off'}
                                            </button>
                                            <button type="button" title="Toggle: allow agents to delete files for this task"
                                                onClick={() => setPermissions(task, !!task.allowEdits, !task.allowDeletes)}
                                                style={{ background: 'none', border: '1px solid #555', borderRadius: 4, color: task.allowDeletes ? '#fab1a0' : '#888', fontSize: '9px', cursor: 'pointer', padding: '0 5px' }}>
                                                🗑️ {task.allowDeletes ? 'on' : 'off'}
                                            </button>
                                        </span>
                                    )}
                                </div>
                            )}
                            {liveLine && (
                                <div title={task.result} style={{ fontSize: '10px', color: '#999', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {task.result}
                                </div>
                            )}
                            {task.status === 'awaiting_clarification' && task.questions && <ClarifyCard key={`c${task.id}`} task={task} />}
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

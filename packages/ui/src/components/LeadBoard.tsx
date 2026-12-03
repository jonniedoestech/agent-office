import React, { useEffect, useState } from 'react';
import { getColyseusRoom, getCurrentLevel } from '../game/Game';
import { eventBus } from '../events';
import { FloatingPanel } from './FloatingPanel';

interface Lead {
    id: string; name: string; category?: string; area?: string; stage: string;
    skipReason?: string | null; error?: string | null; website?: string | null; email?: string | null; phone?: string | null;
    worth: number | null; audit: number | null; priority?: number; placeholders?: number;
    channel: 'email' | 'call' | 'none' | null; outreachIssues?: string[]; leeNotes?: string | null; myNotes?: string | null;
    updatedAt?: number | string;
}
interface CallTask { id: string | number; lead_id: string; name: string; status: 'open' | 'done'; phone?: string; file?: string; summary?: string; created_at?: number | string }
interface Sender { name: string; email: string; phone: string; business: string }
interface Snapshot {
    running: boolean; queue: string[]; designBrief: boolean; stages: Array<{ id: string; label: string }>;
    sender: Sender; leads: Lead[]; callTasks: CallTask[];
}

const STAGE_COLORS: Record<string, string> = {
    found: '#74b9ff', skipped: '#636e72', qualified: '#00cec9', audited: '#81ecec', building: '#fdcb6e', reviewing: '#e17055',
    approved: '#55efc4', drafted: '#a29bfe', awaiting_review: '#fd79a8', sent: '#00b894', needs_changes: '#e84393', error: '#d63031'
};

const input: React.CSSProperties = {
    padding: '5px 7px', borderRadius: 5, border: '1px solid #444', backgroundColor: '#1a1a3e',
    color: 'white', fontSize: 11, outline: 'none', boxSizing: 'border-box'
};
const smallBtn = (color: string, filled = false): React.CSSProperties => ({
    padding: '3px 8px', borderRadius: 5, fontSize: 10, fontWeight: 'bold', cursor: 'pointer',
    border: `1px solid ${color}`, background: filled ? color : 'transparent', color: filled ? 'white' : color
});

const pct = (v: number | null | undefined) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : null);

function send(action: string, extra: Record<string, unknown> = {}) {
    getColyseusRoom()?.send('workflow', { action, ...extra });
}

function LeadCard({ lead, stageLabel }: { lead: Lead; stageLabel: string }) {
    const [notesOpen, setNotesOpen] = useState(false);
    const [notes, setNotes] = useState('');
    const open = (what: string) => send('open', { leadId: lead.id, what });
    const s = lead.stage;
    const color = STAGE_COLORS[s] || '#b2bec3';
    const sendNotes = () => {
        if (!notes.trim()) return;
        send('needs-changes', { leadId: lead.id, notes: notes.trim() });
        setNotes(''); setNotesOpen(false);
    };
    const contact = [lead.website, lead.email, lead.phone].filter(Boolean).join(' · ');
    const needsChangesBtn = <button type="button" style={smallBtn('#fd79a8')} onClick={() => setNotesOpen(o => !o)}>Needs changes</button>;

    return (
        <div style={{ padding: '6px 8px', marginBottom: 5, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.05)', borderLeft: `3px solid ${color}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 'bold', fontSize: 12 }}>{lead.name}</span>
                <span style={{ marginLeft: 'auto', padding: '0 7px', borderRadius: 8, fontSize: 9, background: `${color}33`, color }}>{stageLabel}</span>
            </div>
            <div style={{ fontSize: 10, color: '#999', marginTop: 2 }}>
                {[lead.category, lead.area].filter(Boolean).join(' · ')}
                {pct(lead.worth) && <span style={{ marginLeft: 8, color: '#55efc4' }}>worth {pct(lead.worth)}</span>}
                {pct(lead.audit) && <span style={{ marginLeft: 8, color: '#fdcb6e' }}>outdated {pct(lead.audit)}</span>}
            </div>
            {contact && <div style={{ fontSize: 10, color: '#777', marginTop: 2, wordBreak: 'break-all' }}>{contact}</div>}
            {lead.skipReason && <div style={{ fontSize: 10, color: '#888', marginTop: 3 }}>{lead.skipReason}</div>}
            {lead.error && <div style={{ fontSize: 10, color: '#ff7675', marginTop: 3 }}>{lead.error}</div>}
            {lead.leeNotes && <div style={{ fontSize: 10, color: '#a29bfe', marginTop: 3 }}>Mr Lee: {lead.leeNotes}</div>}
            {lead.myNotes && <div style={{ fontSize: 10, color: '#dfe6e9', marginTop: 3 }}>Your notes: {lead.myNotes}</div>}
            {!!lead.placeholders && lead.placeholders > 0 && (
                <div style={{ fontSize: 10, color: '#fdcb6e', marginTop: 3 }}>{lead.placeholders} placeholders to fill in</div>
            )}
            {lead.outreachIssues && lead.outreachIssues.length > 0 && (
                <ul style={{ margin: '3px 0 0', paddingLeft: 16, fontSize: 10, color: '#e17055' }}>
                    {lead.outreachIssues.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
            )}
            {lead.channel && (
                <div style={{ fontSize: 10, color: '#b2bec3', marginTop: 3 }}>
                    {lead.channel === 'email' ? '✉️ email draft' : lead.channel === 'call' ? '📞 call task' : 'no public contact'}
                </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }}>
                {s === 'awaiting_review' && (
                    <>
                        <button type="button" style={smallBtn('#74b9ff')} onClick={() => open('preview')}>Open preview</button>
                        {lead.channel === 'email' && <button type="button" style={smallBtn('#74b9ff')} onClick={() => open('email')}>Open email</button>}
                        {lead.channel === 'call' && <button type="button" style={smallBtn('#74b9ff')} onClick={() => open('call')}>Open call task</button>}
                        {lead.channel === 'email' && <button type="button" style={smallBtn('#74b9ff')} onClick={() => open('eml')}>Draft (.eml)</button>}
                        <button type="button" style={smallBtn('#b2bec3')} onClick={() => open('folder')}>Folder</button>
                        <button type="button" style={smallBtn('#00b894', true)} onClick={() => {
                            if (window.confirm('Mark as sent by you? Only do this after you sent or called yourself.')) send('mark-sent', { leadId: lead.id });
                        }}>Mark sent</button>
                        {needsChangesBtn}
                    </>
                )}
                {s === 'needs_changes' && (
                    <>
                        <button type="button" style={smallBtn('#74b9ff')} onClick={() => open('preview')}>Open preview</button>
                        <button type="button" style={smallBtn('#b2bec3')} onClick={() => open('folder')}>Folder</button>
                        {needsChangesBtn}
                        <button type="button" style={smallBtn('#b2bec3')} onClick={() => send('skip', { leadId: lead.id })}>Skip</button>
                    </>
                )}
                {(s === 'skipped' || s === 'error') && (
                    <button type="button" style={smallBtn('#fdcb6e')} onClick={() => send('retry', { leadId: lead.id })}>Retry</button>
                )}
                {(s === 'found' || s === 'qualified' || s === 'audited') && (
                    <button type="button" style={smallBtn('#b2bec3')} onClick={() => send('skip', { leadId: lead.id })}>Skip</button>
                )}
                {s === 'sent' && <button type="button" style={smallBtn('#b2bec3')} onClick={() => open('folder')}>Folder</button>}
            </div>
            {notesOpen && (
                <div style={{ marginTop: 5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <textarea
                        value={notes} onChange={e => setNotes(e.target.value)} rows={3}
                        placeholder="What should change?" style={{ ...input, width: '100%', resize: 'vertical' }}
                    />
                    <div><button type="button" style={smallBtn('#6c5ce7', true)} onClick={sendNotes}>Send</button></div>
                </div>
            )}
        </div>
    );
}

export function LeadBoard() {
    const [snap, setSnap] = useState<Snapshot | null>(null);
    const [levelName, setLevelName] = useState<string>(() => getCurrentLevel()?.name || '');
    const [filter, setFilter] = useState<string>('all');
    const [query, setQuery] = useState('');
    const [sender, setSender] = useState<Sender>({ name: '', email: '', phone: '', business: '' });
    const [senderOpen, setSenderOpen] = useState(false);
    const [senderInit, setSenderInit] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('workflow-sync', (s: Snapshot) => {
                if (s && Array.isArray(s.leads)) setSnap(s);
            });
            room.onMessage('workflow-error', (e: { message?: string }) => {
                setError(String(e?.message || 'Workflow error'));
            });
            room.send('sync-request', {});
            clearInterval(t);
        }, 500);
        const onLevel = (e: Event) => {
            const d = (e as CustomEvent<{ name?: string }>).detail;
            if (d?.name) setLevelName(d.name);
        };
        eventBus.addEventListener('level-info', onLevel);
        return () => { clearInterval(t); eventBus.removeEventListener('level-info', onLevel); };
    }, []);

    useEffect(() => {
        if (!error) return;
        const t = setTimeout(() => setError(null), 5000);
        return () => clearTimeout(t);
    }, [error]);

    useEffect(() => {
        if (snap && !senderInit) {
            const sd = snap.sender || ({} as Partial<Sender>);
            setSender({ name: sd.name || '', email: sd.email || '', phone: sd.phone || '', business: sd.business || '' });
            setSenderInit(true);
        }
    }, [snap, senderInit]);

    if (!snap) return null;

    const stages = [...snap.stages];
    if (!stages.some(s => s.id === 'error')) stages.push({ id: 'error', label: 'Error' });
    const labelOf = (id: string) => stages.find(s => s.id === id)?.label || id;
    const counts: Record<string, number> = {};
    snap.leads.forEach(l => { counts[l.stage] = (counts[l.stage] || 0) + 1; });
    const leads = [...snap.leads]
        .filter(l => filter === 'all' || l.stage === filter)
        .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    const openTasks = [...snap.callTasks].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'));

    const find = () => {
        if (!query.trim()) return;
        send('search', { query: query.trim() });
        setQuery('');
    };

    const chip = (id: string, label: string, count: number) => (
        <button
            key={id} type="button" onClick={() => setFilter(id)}
            style={{
                padding: '2px 8px', borderRadius: 10, fontSize: 10, cursor: 'pointer',
                border: `1px solid ${filter === id ? '#6c5ce7' : '#444'}`,
                background: filter === id ? 'rgba(108,92,231,0.35)' : 'transparent', color: '#ddd'
            }}
        >{label} {count}</button>
    );

    return (
        <FloatingPanel
            id="lead-board" title={`🌐 Leads — ${levelName || 'Web Page Development'}`}
            subtitle="Find → worth it → audit → build → review → you"
            width={440} height={560} defaultDock="left" defaultY={70} zIndex={15} closable
        >
            <div style={{ flex: 1, overflowY: 'auto', fontSize: 12, minHeight: 0 }}>
                {error && (
                    <div style={{ padding: '4px 8px', marginBottom: 6, borderRadius: 5, fontSize: 11, color: '#e17055', background: 'rgba(225,112,85,0.15)' }}>{error}</div>
                )}

                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
                    <button
                        type="button" onClick={() => send('run', { on: !snap.running })}
                        style={{ ...smallBtn(snap.running ? '#e17055' : '#00b894', true), padding: '5px 10px', fontSize: 11 }}
                    >{snap.running ? '⏸ Stop' : '▶ Run pipeline'}</button>
                    {snap.queue.length > 0 && <span style={{ fontSize: 10, color: '#aaa' }}>Queue: {snap.queue.join(', ')}</span>}
                </div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                    <input
                        type="text" value={query} onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find(); } }}
                        placeholder="e.g. hawker stalls in Tampines" style={{ ...input, flex: 1, minWidth: 0 }}
                    />
                    <button type="button" onClick={find} style={{ ...smallBtn('#6c5ce7', true), padding: '5px 10px', fontSize: 11 }}>Find leads</button>
                </div>
                <div style={{ fontSize: 10, color: '#aaa', marginBottom: 8 }}>
                    Design brief: {snap.designBrief ? 'ready ✓' : 'not yet'}{' '}
                    <button type="button" onClick={() => send('brief')} style={{ background: 'none', border: 'none', color: '#a29bfe', fontSize: 10, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>rewrite</button>
                </div>

                <div style={{ marginBottom: 8, padding: 6, borderRadius: 6, border: '1px solid #333' }}>
                    <button type="button" onClick={() => setSenderOpen(o => !o)} style={{ background: 'none', border: 'none', color: '#ddd', fontSize: 11, fontWeight: 'bold', cursor: 'pointer', padding: 0 }}>
                        {senderOpen ? '▼' : '▶'} Outreach is from
                    </button>
                    {!snap.sender?.name && (
                        <div style={{ fontSize: 10, color: '#e17055', marginTop: 3 }}>Previews and drafts will show a placeholder until you add your name</div>
                    )}
                    {senderOpen && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 6 }}>
                            {(['name', 'email', 'phone', 'business'] as const).map(k => (
                                <input
                                    key={k} type="text" value={sender[k]} placeholder={k}
                                    onChange={e => setSender(s => ({ ...s, [k]: e.target.value }))} style={input}
                                />
                            ))}
                            <div><button type="button" onClick={() => send('sender', { ...sender })} style={smallBtn('#6c5ce7', true)}>Save</button></div>
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
                    {chip('all', 'All', snap.leads.length)}
                    {stages.map(s => chip(s.id, s.label, counts[s.id] || 0))}
                </div>

                {leads.length === 0 && <div style={{ fontSize: 11, color: '#666', fontStyle: 'italic' }}>No leads here yet.</div>}
                {leads.map(l => <LeadCard key={l.id} lead={l} stageLabel={labelOf(l.stage)} />)}

                {openTasks.length > 0 && (
                    <div style={{ marginTop: 10 }}>
                        <div style={{ fontSize: 11, fontWeight: 'bold', marginBottom: 4 }}>📞 Call tasks</div>
                        {openTasks.map(t => (
                            <div key={String(t.id)} style={{
                                padding: '6px 8px', marginBottom: 4, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.05)',
                                borderLeft: `3px solid ${t.status === 'open' ? '#fdcb6e' : '#00b894'}`, opacity: t.status === 'done' ? 0.55 : 1
                            }}>
                                <div style={{ fontSize: 11, fontWeight: 'bold' }}>{t.name}{t.phone ? ` · ${t.phone}` : ''}</div>
                                {t.summary && <div style={{ fontSize: 10, color: '#999', marginTop: 2 }}>{t.summary}</div>}
                                {t.status === 'open' && (
                                    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
                                        <button type="button" style={smallBtn('#74b9ff')} onClick={() => send('open', { leadId: t.lead_id, what: 'call' })}>Open call task</button>
                                        <button type="button" style={smallBtn('#00b894', true)} onClick={() => send('call-done', { callId: t.id })}>Done</button>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}

                <div style={{ marginTop: 10, fontSize: 9, color: '#666' }}>
                    Nothing is sent or published automatically. Previews are private concept drafts.
                </div>
            </div>
        </FloatingPanel>
    );
}

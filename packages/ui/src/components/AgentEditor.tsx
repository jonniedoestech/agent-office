import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface RosterEntry {
    id: string;
    name: string;
    role: string;
    tier: string;
    brief?: string;
    reportsTo?: string | null;
    head?: boolean;
    manager?: boolean;
    webSearch?: boolean;
    fileAccess?: FileAccess;
    docTypes?: string[];
    whenToUse?: string;
}

type FileAccess = 'none' | 'read' | 'create';

interface CatalogueEntry {
    role: string; tier: string; webSearch: boolean; fileAccess: FileAccess;
    docTypes: string[]; whenToUse: string; brief: string;
}

const DOC_TYPES = ['docx', 'pptx', 'xlsx', 'pdf', 'md', 'html', 'csv', 'png', 'svg'];

/** Exactly 10 generic roles. Picking one pre-fills role + purpose; both stay editable. */
export const ROLE_SUGGESTIONS: Array<{ role: string; purpose: string; web?: boolean }> = [
    { role: 'Researcher', purpose: 'You research topics, compare sources and report concise, well-structured findings.', web: true },
    { role: 'HR', purpose: 'You handle hiring plans, onboarding, policies and team wellbeing questions.' },
    { role: 'Engineer', purpose: 'You write concise technical answers, specs and code snippets for assigned tasks.' },
    { role: 'Designer', purpose: 'You propose UI/UX ideas, layouts and visual direction, explained briefly.' },
    { role: 'Product Manager', purpose: 'You turn goals into prioritised requirements and break them into tasks.' },
    { role: 'Marketing', purpose: 'You write positioning, campaign ideas and short marketing copy.' },
    { role: 'Sales', purpose: 'You draft outreach, qualify leads and summarise customer needs.' },
    { role: 'Data Analyst', purpose: 'You define metrics, analyse data descriptions and explain the insights.' },
    { role: 'QA Tester', purpose: 'You write test plans and checklists and look for edge cases and bugs.' },
    { role: 'Customer Support', purpose: 'You answer customer questions clearly and draft help-centre replies.' },
];

const TIERS = ['haiku', 'sonnet', 'opus'];

const inputStyle: React.CSSProperties = {
    width: '100%', boxSizing: 'border-box', padding: '6px 8px', marginBottom: 6,
    backgroundColor: 'rgba(255,255,255,0.08)', color: 'white',
    border: '1px solid rgba(108,92,231,0.4)', borderRadius: 6, fontSize: '11px'
};

const emptyForm = {
    id: '', name: '', role: '', brief: '', tier: 'haiku', reportsTo: '', webSearch: false,
    fileAccess: 'none' as FileAccess, docTypes: [] as string[], whenToUse: ''
};

export function AgentEditor() {
    const [roster, setRoster] = useState<RosterEntry[]>([]);
    const [open, setOpen] = useState(false);
    const [form, setForm] = useState<typeof emptyForm | null>(null);
    const [status, setStatus] = useState('');
    const [catalogue, setCatalogue] = useState<CatalogueEntry[]>([]);

    useEffect(() => {
        const checkRoom = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('role-catalogue', (c: CatalogueEntry[]) => setCatalogue(Array.isArray(c) ? c : []));
            room.onMessage('agents-sync', (agents: RosterEntry[]) => setRoster(Array.isArray(agents) ? agents : []));
            room.onMessage('agent-saved', (res: { ok: boolean; id?: string; error?: string }) => {
                if (res.ok) { setStatus('✅ Saved'); setForm(null); }
                else setStatus(`⚠️ ${res.error}`);
            });
            room.send('sync-request', {});
            clearInterval(checkRoom);
        }, 500);
        return () => clearInterval(checkRoom);
    }, []);

    const edit = (a: RosterEntry) => {
        setStatus('');
        setForm({ id: a.id, name: a.name, role: a.role, brief: a.brief || '', tier: a.tier, reportsTo: a.reportsTo || '', webSearch: !!a.webSearch,
            fileAccess: a.fileAccess || 'none', docTypes: a.docTypes || [], whenToUse: a.whenToUse || ''
        });
    };
    const create = () => {
        setStatus('');
        const head = roster.find(a => a.head);
        setForm({ ...emptyForm, reportsTo: head?.id || '' });
    };
    const pickRole = (role: string) => {
        if (!form) return;
        const c = catalogue.find(r => r.role === role);
        if (c) {
            setForm({
                ...form, role: c.role, brief: c.brief, webSearch: !!c.webSearch,
                tier: TIERS.includes(c.tier) ? c.tier : form.tier,
                fileAccess: c.fileAccess || 'none', docTypes: c.docTypes || [], whenToUse: (c.whenToUse || '').slice(0, 160)
            });
            return;
        }
        const s = ROLE_SUGGESTIONS.find(r => r.role === role);
        if (s) setForm({ ...form, role: s.role, brief: s.purpose, webSearch: !!s.web });
    };
    const toggleDoc = (d: string) => {
        if (!form) return;
        setForm({ ...form, docTypes: form.docTypes.includes(d) ? form.docTypes.filter(x => x !== d) : [...form.docTypes, d] });
    };
    const save = (e: React.FormEvent) => {
        e.preventDefault();
        if (!form) return;
        const room = getColyseusRoom();
        if (!room) { setStatus('⚠️ Not connected'); return; }
        setStatus('Saving...');
        room.send('agent-save', {
            id: form.id || undefined, name: form.name, role: form.role, brief: form.brief,
            tier: form.tier, reportsTo: form.reportsTo || undefined, webSearch: form.webSearch,
            fileAccess: form.fileAccess, docTypes: form.docTypes, whenToUse: form.whenToUse
        });
    };

    const editing = form?.id ? roster.find(a => a.id === form.id) : undefined;
    const nameOf = (id?: string | null) => roster.find(a => a.id === id)?.name;

    return (
        <div style={{
            position: 'absolute', left: 320, top: 20, width: 300,
            backgroundColor: 'rgba(10,10,30,0.92)', color: 'white',
            padding: open ? 16 : '10px 16px', borderRadius: 12,
            boxShadow: '0 8px 32px rgba(0,0,0,0.5)', backdropFilter: 'blur(8px)',
            border: '1px solid rgba(108,92,231,0.3)', maxHeight: '60vh', overflowY: 'auto', zIndex: 5
        }}>
            <h3 onClick={() => setOpen(!open)} style={{ margin: 0, fontSize: '14px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between' }}>
                <span>👥 Agents ({roster.length})</span>
                <span style={{ opacity: 0.6 }}>{open ? '▾' : '▸'}</span>
            </h3>
            {open && !form && (
                <div style={{ marginTop: 10 }}>
                    {roster.map(a => (
                        <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 6px', marginBottom: 4, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.05)', fontSize: '11px' }}>
                            <div style={{ flex: 1 }}>
                                <b>{a.head ? '👑 ' : ''}{a.name}{a.webSearch ? ' 🔎' : ''}</b> <span style={{ color: '#aaa' }}>· {a.role}</span>
                                <div style={{ fontSize: '10px', color: '#888' }}>
                                    {a.tier}{a.reportsTo ? ` · reports to ${nameOf(a.reportsTo)}` : a.head ? ' · head of office' : ''}
                                </div>
                            </div>
                            <button onClick={() => edit(a)} style={{ fontSize: '10px', padding: '3px 8px', borderRadius: 4, border: 'none', cursor: 'pointer' }}>Edit</button>
                        </div>
                    ))}
                    <button onClick={create} style={{ width: '100%', marginTop: 4, padding: '6px', borderRadius: 6, border: 'none', backgroundColor: '#6c5ce7', color: 'white', cursor: 'pointer', fontSize: '11px' }}>
                        + New agent
                    </button>
                    {status && <div style={{ fontSize: '10px', marginTop: 6 }}>{status}</div>}
                </div>
            )}
            {open && form && (
                <form onSubmit={save} style={{ marginTop: 10, fontSize: '11px' }}>
                    <div style={{ marginBottom: 6, color: '#aaa' }}>{form.id ? `Edit ${editing?.name || form.id}` : 'New agent'}</div>
                    <label>Name</label>
                    <input aria-label="Agent name" style={inputStyle} value={form.name} maxLength={40} onChange={e => setForm({ ...form, name: e.target.value })} />
                    <label>Role suggestion</label>
                    <select aria-label="Role suggestion" style={inputStyle} value="" onChange={e => pickRole(e.target.value)}>
                        <option value="">Pick a role to pre-fill...</option>
                        {(catalogue.length ? catalogue.map(r => r.role) : ROLE_SUGGESTIONS.map(r => r.role)).map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <label>Role</label>
                    <input aria-label="Agent role" style={inputStyle} value={form.role} maxLength={60} onChange={e => setForm({ ...form, role: e.target.value })} />
                    <label>Purpose</label>
                    <textarea aria-label="Agent purpose" style={{ ...inputStyle, height: 60, resize: 'vertical' }} value={form.brief} maxLength={600} onChange={e => setForm({ ...form, brief: e.target.value })} />
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input type="checkbox" aria-label="Can search the web" checked={form.webSearch} onChange={e => setForm({ ...form, webSearch: e.target.checked })} />
                        Can search the web
                    </label>
                    <div style={{ fontSize: '10px', color: '#aaa', marginBottom: 6 }}>Allows web search &amp; fetch only (no files or commands). Uses more tokens; lower step and budget caps apply.</div>
                    <label>File access</label>
                    <select aria-label="File access" style={{ ...inputStyle, marginBottom: 2 }} value={form.fileAccess} onChange={e => setForm({ ...form, fileAccess: e.target.value as FileAccess })}>
                        <option value="none">No file access</option>
                        <option value="read">Read files</option>
                        <option value="create">Read + create new files</option>
                    </select>
                    <div style={{ fontSize: '10px', color: '#aaa', marginBottom: 6 }}>Changing or deleting existing files also needs Allow edits / Allow deletes on the task.</div>
                    <label>Makes</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginBottom: 6 }}>
                        {DOC_TYPES.map(d => (
                            <label key={d} style={{ display: 'flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}>
                                <input type="checkbox" aria-label={`Makes ${d}`} checked={form.docTypes.includes(d)} onChange={() => toggleDoc(d)} />
                                {d}
                            </label>
                        ))}
                    </div>
                    <label>When to use</label>
                    <input aria-label="When to use" style={inputStyle} value={form.whenToUse} maxLength={160} onChange={e => setForm({ ...form, whenToUse: e.target.value })} />
                    <div style={{ display: 'flex', gap: 6 }}>
                        <div style={{ flex: 1 }}>
                            <label>Model tier</label>
                            <select aria-label="Model tier" style={inputStyle} value={form.tier} disabled={editing?.head} onChange={e => setForm({ ...form, tier: e.target.value })}>
                                {TIERS.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                        </div>
                        <div style={{ flex: 1 }}>
                            <label>Reports to</label>
                            <select aria-label="Reports to" style={inputStyle} value={form.reportsTo} disabled={editing?.head} onChange={e => setForm({ ...form, reportsTo: e.target.value })}>
                                <option value="">(no one)</option>
                                {roster.filter(a => a.id !== form.id).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        </div>
                    </div>
                    {editing?.head && <div style={{ fontSize: '10px', color: '#ffd166', marginBottom: 6 }}>Head of office: always uses the highest tier and reports to no one.</div>}
                    <div style={{ display: 'flex', gap: 6 }}>
                        <button type="submit" style={{ flex: 1, padding: 6, borderRadius: 6, border: 'none', backgroundColor: '#6c5ce7', color: 'white', cursor: 'pointer' }}>Save</button>
                        <button type="button" onClick={() => { setForm(null); setStatus(''); }} style={{ flex: 1, padding: 6, borderRadius: 6, border: 'none', cursor: 'pointer' }}>Cancel</button>
                    </div>
                    {status && <div style={{ fontSize: '10px', marginTop: 6 }}>{status}</div>}
                </form>
            )}
        </div>
    );
}

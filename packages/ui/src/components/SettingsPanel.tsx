import React, { useEffect, useState } from 'react';
import { getColyseusRoom } from '../game/Game';

interface OfficeStatus { paused: boolean; reason: string | null; simulated?: boolean; sleeping?: boolean }
interface FileRoot { path: string; mode: 'ro' | 'rw' }
interface OutputSettings { outputRoot: string; autoOpen: boolean; defaultOutputRoot: string; defaultWorkspace?: string; fileRoots?: FileRoot[] }

/** ⚙️ Settings: small panel, bottom-left. Holds the dev toggle for the out-of-credits sleep flow. */
export function SettingsPanel() {
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<OfficeStatus | null>(null);
    const [settings, setSettings] = useState<OutputSettings | null>(null);
    const [outputRoot, setOutputRoot] = useState('');
    const [settingsError, setSettingsError] = useState<string | null>(null);

    useEffect(() => {
        const t = setInterval(() => {
            const room = getColyseusRoom();
            if (!room) return;
            room.onMessage('office-status', (s: OfficeStatus) => setStatus(s));
            room.onMessage('settings', (s: OutputSettings) => {
                setSettings(s); setOutputRoot(s.outputRoot); setSettingsError(null);
            });
            room.onMessage('settings-error', (e: { message: string }) => setSettingsError(e?.message || 'Could not save settings'));
            room.send('sync-request', {});
            room.send('settings-get', {});
            clearInterval(t);
        }, 500);
        return () => clearInterval(t);
    }, []);

    const asleep = !!status?.paused && status.reason === 'usage_limit';
    const toggleCredits = () => getColyseusRoom()?.send('dev-credits', { out: !asleep });

    const saveOutputRoot = (value: string) => { setSettingsError(null); getColyseusRoom()?.send('settings-save', { outputRoot: value }); };
    const resetOutputRoot = () => {
        if (!settings) return;
        setOutputRoot(settings.defaultOutputRoot);
        saveOutputRoot(settings.defaultOutputRoot);
    };

    const [newRootPath, setNewRootPath] = useState('');
    const [newRootMode, setNewRootMode] = useState<'ro' | 'rw'>('ro');
    const roots = settings?.fileRoots || [];
    const saveRoots = (list: FileRoot[]) => {
        setSettingsError(null);
        setSettings(s => (s ? { ...s, fileRoots: list } : s));
        getColyseusRoom()?.send('settings-save', { fileRoots: list });
    };
    const addRoot = () => {
        const p = newRootPath.trim();
        if (!p) return;
        saveRoots([...roots, { path: p, mode: newRootMode }]);
        setNewRootPath('');
    };
    const smallInput: React.CSSProperties = {
        padding: '4px 6px', borderRadius: 5, border: '1px solid #555', backgroundColor: '#11122b', color: 'white', fontSize: '10px'
    };

    const btn: React.CSSProperties = {
        padding: '6px 10px', borderRadius: 6, border: 'none', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer', color: 'white',
    };

    return (
        <div style={{ position: 'absolute', left: 20, bottom: 92, zIndex: 1000 }}>
            {open && (
                <div style={{
                    position: 'absolute', left: 0, bottom: 38, width: 300, padding: 12, borderRadius: 10,
                    backgroundColor: 'rgba(10,10,30,0.95)', border: '1px solid rgba(108,92,231,0.4)', color: 'white',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.5)', fontSize: '11px'
                }}>
                    <div style={{ fontWeight: 'bold', fontSize: '13px', marginBottom: 8 }}>⚙️ Settings</div>
                    <div style={{ borderTop: '1px solid #333', paddingTop: 8, marginBottom: 10 }}>
                        <div style={{ fontWeight: 'bold', color: '#a29bfe', marginBottom: 4 }}>Output</div>
                        <div style={{ color: '#aaa', marginBottom: 4 }}>Output folder (absolute or relative path)</div>
                        <input
                            type="text" value={outputRoot} disabled={!settings}
                            onChange={e => setOutputRoot(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') saveOutputRoot(outputRoot); }}
                            style={{
                                width: '100%', boxSizing: 'border-box', padding: '5px 7px', borderRadius: 5, border: '1px solid #555',
                                backgroundColor: '#11122b', color: 'white', fontSize: '11px', fontFamily: 'monospace'
                            }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                            <button type="button" disabled={!settings} onClick={() => saveOutputRoot(outputRoot)} style={{ ...btn, backgroundColor: '#6c5ce7' }}>Save</button>
                            <button type="button" disabled={!settings} onClick={resetOutputRoot} style={{
                                background: 'none', border: 'none', color: '#a29bfe', fontSize: '10px', cursor: 'pointer', padding: 0, textDecoration: 'underline'
                            }}>Reset to default</button>
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, color: '#ddd', cursor: 'pointer' }}>
                            <input
                                type="checkbox" checked={!!settings?.autoOpen} disabled={!settings}
                                onChange={e => {
                                    const autoOpen = e.target.checked;
                                    setSettings(s => (s ? { ...s, autoOpen } : s));
                                    setSettingsError(null);
                                    getColyseusRoom()?.send('settings-save', { autoOpen });
                                }}
                            />
                            Auto-open output when completed
                        </label>
                        {settingsError && <div style={{ color: '#fab1a0', marginTop: 6 }}>{settingsError}</div>}
                    </div>
                    <div style={{ borderTop: '1px solid #333', paddingTop: 8, marginBottom: 10 }}>
                        <div style={{ fontWeight: 'bold', color: '#a29bfe', marginBottom: 4 }}>Shared folders</div>
                        <div style={{ color: '#aaa', marginBottom: 4 }}>Default workspace (read-write)</div>
                        <div style={{ fontFamily: 'monospace', fontSize: '10px', color: '#ddd', wordBreak: 'break-all', marginBottom: 6 }}>
                            {settings?.defaultWorkspace || '...'}
                        </div>
                        {roots.map((r, i) => (
                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 }}>
                                <span title={r.path} style={{ flex: 1, minWidth: 0, fontFamily: 'monospace', fontSize: '10px', color: '#ddd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.path}</span>
                                <select aria-label="Folder mode" value={r.mode} style={smallInput}
                                    onChange={e => saveRoots(roots.map((x, j) => (j === i ? { ...x, mode: e.target.value as 'ro' | 'rw' } : x)))}>
                                    <option value="ro">Read-only</option>
                                    <option value="rw">Read-write</option>
                                </select>
                                <button type="button" title="Remove folder" aria-label="Remove folder" onClick={() => saveRoots(roots.filter((_, j) => j !== i))}
                                    style={{ background: 'none', border: 'none', color: '#fab1a0', cursor: 'pointer', fontSize: '11px', padding: '0 3px' }}>✕</button>
                            </div>
                        ))}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                            <input type="text" value={newRootPath} placeholder="Folder path" disabled={!settings}
                                onChange={e => setNewRootPath(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Enter') addRoot(); }}
                                style={{ ...smallInput, flex: 1, minWidth: 0, fontFamily: 'monospace' }} />
                            <select aria-label="New folder mode" value={newRootMode} style={smallInput} onChange={e => setNewRootMode(e.target.value as 'ro' | 'rw')}>
                                <option value="ro">Read-only</option>
                                <option value="rw">Read-write</option>
                            </select>
                            <button type="button" disabled={!settings} onClick={addRoot} style={{ ...btn, backgroundColor: '#6c5ce7', padding: '4px 8px', fontSize: '10px' }}>Add</button>
                        </div>
                        <div style={{ color: '#888', fontSize: '10px', marginTop: 6 }}>
                            Agents can only see these folders. Passwords, keys, browser data and system folders stay blocked.
                        </div>
                    </div>
                    <div style={{ borderTop: '1px solid #333', paddingTop: 8 }}>
                        <div style={{ fontWeight: 'bold', color: '#fdcb6e', marginBottom: 4 }}>Developer</div>
                        <div style={{ color: '#aaa', marginBottom: 6 }}>
                            Test the out-of-credits flow without using your Claude allowance. While simulated, no Claude calls are made.
                        </div>
                        <button type="button" onClick={toggleCredits} style={{ ...btn, backgroundColor: asleep ? '#00b894' : '#6366f1' }}>
                            {asleep ? '🌅 Wake Up' : '💤 Simulate Out of Credits'}
                        </button>
                        {asleep && !status?.simulated && (
                            <div style={{ color: '#fab1a0', marginTop: 6 }}>This is a real usage limit: Wake Up runs one tiny check call first.</div>
                        )}
                    </div>
                </div>
            )}
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} style={{
                ...btn, backgroundColor: 'rgba(10,10,30,0.9)', border: '1px solid rgba(108,92,231,0.5)', padding: '7px 12px'
            }}>
                ⚙️ Settings
            </button>
        </div>
    );
}

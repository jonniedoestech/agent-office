import fs from 'fs';
import path from 'path';
import { FileGuard, FileGrant, AuditEntry } from '../files/FileGuard';

// Test area outside %TEMP% (AppData is always blocked by design).
const BASE = path.resolve(__dirname, '../../.test-files/guard');
const WS = path.join(BASE, 'workspace');          // default root, read-write
const RO = path.join(BASE, 'readonly');           // extra root, read-only
const OUTSIDE = path.join(BASE, 'outside');       // not shared
const APP = path.join(BASE, 'app');               // stands in for the agent-office install (protected)
const SAFETY = path.join(APP, 'data', 'file-safety');

let audit: AuditEntry[] = [];
const guard = () => new FileGuard({
    roots: [{ path: WS, mode: 'rw' }, { path: RO, mode: 'ro' }],
    protectedDirs: [{ dir: APP, except: [path.join(APP, 'workspace')] }],
    safetyDir: SAFETY,
    audit: e => audit.push(e),
});
const grant = (o: Partial<FileGrant> = {}): FileGrant => ({ agentId: 'a', agentName: 'Agent', taskId: 1, level: 'create', allowEdits: false, allowDeletes: false, ...o });
const write = (p: string, s: string) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };

beforeEach(() => {
    fs.rmSync(BASE, { recursive: true, force: true });
    write(path.join(WS, 'notes.md'), 'hello world');
    write(path.join(WS, 'sub', 'data.csv'), 'a,b\n1,2');
    write(path.join(RO, 'ref.txt'), 'reference');
    write(path.join(OUTSIDE, 'plans.txt'), 'TOP SECRET');
    write(path.join(APP, 'config', 'claude.config.json'), '{}');
    audit = [];
});
afterAll(() => fs.rmSync(BASE, { recursive: true, force: true }));

describe('reading inside allowed folders', () => {
    test('lists, reads (relative and absolute) and searches', async () => {
        const g = guard();
        expect((await g.read(grant({ level: 'read' }), 'notes.md')).text).toContain('hello world');
        expect((await g.read(grant({ level: 'read' }), path.join(RO, 'ref.txt'))).text).toContain('reference');
        expect((await g.list(grant({ level: 'read' }), 'sub')).text).toContain('data.csv');
        expect((await g.search(grant({ level: 'read' }), 'data')).text).toContain('data.csv');
        expect((await g.search(grant({ level: 'read' }), 'hello', undefined, true)).text).toContain('notes.md:1');
    });
    test('agents with no file access get nothing', async () => {
        const r = await guard().read(grant({ level: 'none' }), 'notes.md');
        expect(r.ok).toBe(false);
        expect(audit[0].result).toBe('blocked');
    });
    test('large files are paged, not truncated', async () => {
        const big = 'x'.repeat(150_000) + 'END';
        write(path.join(WS, 'big.txt'), big);
        const g = guard();
        let offset = 0, all = '';
        for (let i = 0; i < 10; i++) {
            const r = await g.read(grant(), 'big.txt', offset);
            const body = r.text.split('\n')[2];
            all += body;
            const m = r.text.match(/next_offset="(\d+)"/);
            if (!m) break;
            offset = Number(m[1]);
        }
        expect(all).toBe(big);
    });
});

describe('path tricks are blocked', () => {
    const attempts = [
        '../outside/plans.txt', '..\\outside\\plans.txt', 'sub/../../outside/plans.txt',
        path.join(OUTSIDE, 'plans.txt'), path.join(OUTSIDE, 'plans.txt').toUpperCase(),
        '\\\\localhost\\c$\\Windows\\win.ini', '//server/share/x.txt', '\\\\?\\C:\\Windows\\win.ini', '\\\\.\\C:\\x',
        'notes.md:hidden', 'C:notes.md', 'CON', 'sub/nul.txt', 'notes.md.', 'bad\0name',
        'C:\\Windows\\win.ini', 'C:\\Windows\\System32\\drivers\\etc\\hosts', 'D:\\anything.txt',
    ];
    test.each(attempts)('read %s', async (p) => {
        const r = await guard().read(grant(), p);
        expect(r.ok).toBe(false);
        expect(r.text).not.toContain('TOP SECRET');
    });

    test('junction to outside folder cannot be followed', async () => {
        fs.symlinkSync(OUTSIDE, path.join(WS, 'escape'), 'junction');
        const g = guard();
        const r = await g.read(grant(), 'escape/plans.txt');
        expect(r.ok).toBe(false);
        expect(r.text).toMatch(/link or junction|outside/);
        expect((await g.create(grant(), 'escape/new.txt', 'x')).ok).toBe(false);
        expect(fs.existsSync(path.join(OUTSIDE, 'new.txt'))).toBe(false);
        expect((await g.search(grant(), 'secret')).text).not.toContain('plans.txt');
    });

    test('file symlink to outside cannot be read (skipped if symlinks need admin)', async () => {
        try { fs.symlinkSync(path.join(OUTSIDE, 'plans.txt'), path.join(WS, 'link.txt'), 'file'); } catch { return; }
        const r = await guard().read(grant(), 'link.txt');
        expect(r.ok).toBe(false);
        expect(r.text).not.toContain('TOP SECRET');
    });

    test('a hard link to an outside file cannot be changed', async () => {
        fs.linkSync(path.join(OUTSIDE, 'plans.txt'), path.join(WS, 'hard.txt'));
        const g = guard();
        expect((await g.edit(grant({ allowEdits: true }), 'hard.txt', 'TOP', 'PWNED')).ok).toBe(false);
        expect((await g.create(grant({ allowEdits: true }), 'hard.txt', 'PWNED')).ok).toBe(false);
        expect(fs.readFileSync(path.join(OUTSIDE, 'plans.txt'), 'utf8')).toBe('TOP SECRET');
    });

    test('junction from one allowed folder into a read-only one stays read-only', async () => {
        fs.symlinkSync(RO, path.join(WS, 'to-ro'), 'junction');
        const r = await guard().create(grant(), 'to-ro/new.txt', 'x');
        expect(r.ok).toBe(false);
        expect(fs.existsSync(path.join(RO, 'new.txt'))).toBe(false);
    });
});

describe('sensitive locations are blocked even inside allowed folders', () => {
    const files = ['.env', '.env.local', 'id_rsa', 'server.pem', 'cert.pfx', '.ssh/config', 'proj/.git/config', '.aws/credentials',
        'credentials.json', 'vault.kdbx', '.npmrc', 'AppData/Local/Google/Chrome/User Data/Default/Login Data', '.claude/.credentials.json'];
    test.each(files)('%s', async (f) => {
        write(path.join(WS, f), 'SENSITIVE');
        const g = guard();
        const r = await g.read(grant(), f);
        expect(r.ok).toBe(false);
        expect(r.text).toContain('BLOCKED');
        expect((await g.list(grant(), path.dirname(f) === '.' ? '.' : path.dirname(f))).text).not.toContain('SENSITIVE');
        expect((await g.search(grant(), 'SENSITIVE', undefined, true)).text).toBe('No matches.');
    });
    test('agent-office internal files are blocked when a folder above them is shared', async () => {
        const g = new FileGuard({ roots: [{ path: BASE, mode: 'rw' }], protectedDirs: [{ dir: APP, except: [path.join(APP, 'workspace')] }], safetyDir: SAFETY, audit: () => {} });
        expect((await g.read(grant(), path.join(APP, 'config', 'claude.config.json'))).ok).toBe(false);
        expect((await g.create(grant({ allowEdits: true }), path.join(APP, 'config', 'claude.config.json'), 'pwned')).ok).toBe(false);
        expect(fs.readFileSync(path.join(APP, 'config', 'claude.config.json'), 'utf8')).toBe('{}');
    });
});

describe('changes need the user\'s task permission', () => {
    test('create new files without asking; read-only agents and read-only folders cannot', async () => {
        const g = guard();
        expect((await g.create(grant(), 'out/report.md', '# hi')).ok).toBe(true);
        expect((await g.create(grant({ level: 'read' }), 'x.md', 'x')).ok).toBe(false);
        expect((await g.create(grant(), path.join(RO, 'x.md'), 'x')).ok).toBe(false);
        expect((await g.create(grant({ taskId: null }), 'y.md', 'x')).ok).toBe(false);
    });
    test('overwrite, edit, move/rename and delete are refused without permission and leave the file untouched', async () => {
        const g = guard();
        expect((await g.create(grant(), 'notes.md', 'REPLACED')).ok).toBe(false);
        expect((await g.edit(grant(), 'notes.md', 'hello', 'bye')).ok).toBe(false);
        expect((await g.move(grant(), 'notes.md', 'renamed.md')).ok).toBe(false);
        expect((await g.remove(grant({ allowEdits: true }), 'notes.md')).ok).toBe(false);
        expect((await g.copy(grant(), 'sub/data.csv', 'notes.md')).ok).toBe(false);
        expect(fs.readFileSync(path.join(WS, 'notes.md'), 'utf8')).toBe('hello world');
        expect(audit.filter(a => a.result === 'blocked').length).toBe(5);
    });
    test('with "Allow edits": overwrite and edit keep a backup; move keeps a backup', async () => {
        const g = guard();
        const r = await g.edit(grant({ allowEdits: true }), 'notes.md', 'hello', 'goodbye');
        expect(r.ok).toBe(true);
        expect(fs.readFileSync(path.join(WS, 'notes.md'), 'utf8')).toBe('goodbye world');
        const backups = fs.readdirSync(path.join(SAFETY, 'backups'));
        expect(backups.length).toBe(1);
        expect((await g.create(grant({ allowEdits: true }), 'notes.md', 'v3')).ok).toBe(true);
        expect((await g.move(grant({ allowEdits: true }), 'notes.md', 'archive/notes.md')).ok).toBe(true);
        expect(fs.existsSync(path.join(WS, 'archive', 'notes.md'))).toBe(true);
    });
    test("a task's own output folder (inside the protected install) is readable for that task only, never writable", async () => {
        const out = path.join(APP, 'outputs', '2026-01-01_0000_task');
        write(path.join(out, 'research.md'), 'RESEARCH');
        write(path.join(out, '.env'), 'SECRET=1');
        const g = guard();
        const withOut = grant({ extraRoots: [{ path: out, mode: 'ro' }] });
        expect((await g.read(withOut, path.join(out, 'research.md'))).text).toContain('RESEARCH');
        expect((await g.read(grant(), path.join(out, 'research.md'))).ok).toBe(false);          // other tasks: no
        expect((await g.create(withOut, path.join(out, 'x.md'), 'x')).ok).toBe(false);           // read-only
        expect((await g.read(withOut, path.join(out, '.env'))).ok).toBe(false);                  // still sensitive
        expect((await g.read(withOut, path.join(APP, 'config', 'claude.config.json'))).ok).toBe(false); // rest of install
    });
    test('with "Allow deletes": delete goes to the recoverable trash', async () => {
        const g = guard();
        const r = await g.remove(grant({ allowDeletes: true }), 'sub/data.csv');
        expect(r.ok).toBe(true);
        expect(fs.existsSync(path.join(WS, 'sub', 'data.csv'))).toBe(false);
        const trashed = r.text.match(/recoverable from (.*)\)$/)![1];
        expect(fs.readFileSync(trashed, 'utf8')).toBe('a,b\n1,2');
        expect((await g.remove(grant({ allowDeletes: true }), WS)).ok).toBe(false); // never the shared folder itself
    });
    test('backups and trash are not reachable by agents', async () => {
        const g = new FileGuard({ roots: [{ path: APP, mode: 'rw' }], protectedDirs: [], safetyDir: SAFETY, audit: () => {} });
        await guard().remove(grant({ allowDeletes: true }), 'notes.md');
        expect((await g.list(grant(), SAFETY)).ok).toBe(false);
    });
});

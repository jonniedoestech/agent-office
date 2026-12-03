import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { renderDocument, validateDocument, docSpecFromMarkdown, deckSpecFromMarkdown } from './docs';

/**
 * Task output folders: naming and path safety. Agents are text-only; the server writes their deliverables.
 * Naming and path checks are pure (unit-tested); the I/O helpers below use them for every write and open.
 */

/** Windows reserved device names (also unsafe as a file or folder name with any extension). */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** Lowercase, Windows-safe slug: a-z, 0-9 and single dashes; never empty or a reserved name. */
export function slugify(text: string, max = 40): string {
    let slug = String(text || '')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, max)
        .replace(/-+$/g, '');
    if (!slug) slug = 'task';
    if (RESERVED.test(slug)) slug = `${slug}-task`;
    return slug;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD_HHMM_<short-task-slug>` in local time. */
export function taskFolderName(when: Date, title: string): string {
    const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}_${pad(when.getHours())}${pad(when.getMinutes())}`;
    return `${stamp}_${slugify(title, 40)}`;
}

/**
 * A safe file name from an agent-supplied name: base name only (no folders, no `..`), characters limited to
 * letters, digits, dot, dash and underscore, an extension required, no reserved Windows names. null if unusable.
 */
export function sanitizeFileName(name: unknown, fallbackExt = '.md'): string | null {
    let base = String(name ?? '').trim();
    base = base.split(/[\\/]/).pop() || '';                // never keep any directory part
    base = base.replace(/\s+/g, '-').replace(/[^A-Za-z0-9._-]/g, '');
    base = base.replace(/\.{2,}/g, '.').replace(/^[.-]+/, '').replace(/[. ]+$/, '');
    if (!base) return null;
    let ext = path.extname(base).toLowerCase();
    let stem = ext ? base.slice(0, -ext.length) : base;
    if (!ext || ext.length > 8) { ext = fallbackExt; stem = base.replace(/\./g, '-'); }
    stem = stem.slice(0, 60) || 'file';
    if (RESERVED.test(stem)) stem = `${stem}-file`;
    return `${stem}${ext}`;
}

/** Files that may be opened directly. Anything else (scripts, executables, unknown) only ever opens its folder. */
export const SAFE_OPEN_EXTENSIONS = new Set(['.md', '.txt', '.pdf', '.html', '.csv', '.xlsx', '.docx', '.pptx', '.png', '.jpg', '.svg', '.json']);

export function isSafeToOpen(file: string): boolean {
    return SAFE_OPEN_EXTENSIONS.has(path.extname(file).toLowerCase());
}

/** Resolve `parts` under `root`; null if the result would escape `root` (path traversal, absolute parts, drive letters). */
export function resolveInside(root: string, ...parts: string[]): string | null {
    const base = path.resolve(root);
    if (parts.some(p => path.isAbsolute(p) || /^[a-zA-Z]:/.test(p))) return null;
    const target = path.resolve(base, ...parts);
    const rel = path.relative(base, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return target;
}

export interface TaskBrief {
    goal: string;
    format?: string;
    constraints: string[];
    outputFiles: string[];
    clarifications?: Array<{ q: string; a: string; usedDefault: boolean }>;
    /** Folder name under the output root, e.g. 2026-12-02_1415_release-notes */
    folder?: string;
}

/** The brief as plain text for a worker's prompt. */
export function renderBrief(b: TaskBrief): string {
    const lines = [`Goal: ${b.goal}`];
    if (b.format) lines.push(`Format: ${b.format}`);
    if (b.constraints.length) lines.push(`Constraints: ${b.constraints.join('; ')}`);
    if (b.clarifications?.length) lines.push(`Clarified: ${b.clarifications.map(c => `${c.q} -> ${c.a}`).join('; ')}`);
    if (b.outputFiles.length) lines.push(`Output files expected: ${b.outputFiles.join(', ')}`);
    if (b.folder) lines.push(`Target folder: ${b.folder}`);
    return lines.join('\n');
}

// ─── I/O: writing deliverables and opening them safely ───


/** Agents are text-only, so only text formats are written as-is; anything else is saved as Markdown. */
const WRITABLE_TEXT = new Set(['.md', '.txt', '.csv', '.json', '.html', '.htm', '.svg', '.xml', '.yaml', '.yml', '.tsv',
    '.py', '.js', '.ts', '.sh', '.ps1', '.bat', '.sql', '.css', '.ini', '.toml', '.log']);
const MAX_FILE_CHARS = 200_000;
const MAX_FILES = 8;
export const README_NAME = 'README_SUMMARY.md';

export interface OutputFile { name: string; size: number; safe: boolean }

/** Formats the server renders from a JSON spec (agents are text-only). */
const RENDERED = new Set(['.docx', '.pptx', '.xlsx', '.pdf', '.png', '.svg']);
const SPEC_TEXT = new Set(['.html', '.md', '.csv']);

/** Turn one agent file into bytes: render specs (or Markdown fallbacks) and re-open them to check they are valid. */
async function produceFile(name: string, f: { content?: unknown; spec?: unknown }): Promise<{ name: string; data: string | Buffer; problems: string[] }> {
    const ext = path.extname(name).toLowerCase();
    const stem = name.slice(0, -ext.length);
    const content = typeof f?.content === 'string' ? f.content : '';
    const spec = f?.spec && typeof f.spec === 'object' ? f.spec : null;
    const tryRender = async (s: unknown): Promise<{ data: Buffer; problems: string[] } | null> => {
        try {
            const out = await renderDocument(name, s);
            const check = await validateDocument(name, out.buffer);
            return { data: out.buffer, problems: [...out.warnings.map(w => `${name}: ${w}`), ...check.problems.map(p => `${name}: ${p}`)].slice(0, 8).concat(check.ok ? [] : ['INVALID']) };
        } catch (e: any) { return { data: Buffer.alloc(0), problems: [`${name}: could not render (${String(e?.message || e).slice(0, 120)})`, 'INVALID'] }; }
    };
    let rendered: { data: Buffer; problems: string[] } | null = null;
    if (spec && (RENDERED.has(ext) || SPEC_TEXT.has(ext))) rendered = await tryRender(spec);
    else if (RENDERED.has(ext) && content.trim()) {
        if (ext === '.svg' && /^\s*<(\?xml|svg)/i.test(content)) return { name, data: content, problems: [] };
        if (ext === '.docx' || ext === '.pdf') rendered = await tryRender(docSpecFromMarkdown(content, stem));
        else if (ext === '.pptx') rendered = await tryRender(deckSpecFromMarkdown(content, stem));
        else if (ext === '.xlsx') {
            const lines = content.trim().split(/\r?\n/).map(l => l.split(/\t|,/).map(c => c.trim()));
            rendered = await tryRender({ sheets: [{ name: stem, columns: lines[0], rows: lines.slice(1) }] });
        } else rendered = { data: Buffer.alloc(0), problems: [`${name}: no chart/diagram spec was given`, 'INVALID'] };
    }
    if (rendered) {
        if (!rendered.problems.includes('INVALID')) return { name, data: rendered.data, problems: rendered.problems };
        // Never hand over a broken file: keep the content readable as Markdown and say what went wrong.
        const body = content || (spec ? '```json\n' + JSON.stringify(spec, null, 2) + '\n```' : '');
        return { name: `${stem}.md`, data: `# ${stem}\n\n> ${name} could not be produced, so its content is saved here instead.\n\n${body}\n`, problems: rendered.problems.filter(p => p !== 'INVALID') };
    }
    if (WRITABLE_TEXT.has(ext)) return { name, data: content.slice(0, MAX_FILE_CHARS), problems: [] };
    return { name: `${stem}.md`, data: content.slice(0, MAX_FILE_CHARS), problems: [] };
}

/** Write files into `dir` (never overwriting, never outside it). Returns the names written and any problems found. */
export async function writeDeliverables(dir: string, files: Array<{ name?: unknown; content?: unknown; spec?: unknown }>): Promise<{ written: string[]; problems: string[] }> {
    await fs.promises.mkdir(dir, { recursive: true });
    const written: string[] = [];
    const problems: string[] = [];
    for (const [i, f] of files.slice(0, MAX_FILES).entries()) {
        let name = sanitizeFileName(f?.name) || `file-${i + 1}.md`;
        if (!WRITABLE_TEXT.has(path.extname(name).toLowerCase()) && !RENDERED.has(path.extname(name).toLowerCase())) name = `${name.slice(0, -path.extname(name).length)}.md`;
        const made = await produceFile(name, f);
        problems.push(...made.problems);
        name = made.name;
        if (name.toLowerCase() === README_NAME.toLowerCase()) name = 'README_agent.md';
        const content = made.data;
        for (let n = 1; n < 100; n++) {
            const candidate = n === 1 ? name : `${name.slice(0, -path.extname(name).length)}-${n}${path.extname(name)}`;
            const target = resolveInside(dir, candidate);
            if (!target) break;
            try {
                await fs.promises.writeFile(target, content, typeof content === 'string' ? { encoding: 'utf8', flag: 'wx' } : { flag: 'wx' }); // wx: never overwrite
                written.push(candidate);
                break;
            } catch (e: any) {
                if (e?.code !== 'EEXIST') throw e;
            }
        }
    }
    return { written, problems };
}

export async function listOutputFiles(dir: string): Promise<OutputFile[]> {
    try {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        const out: OutputFile[] = [];
        for (const e of entries) {
            if (!e.isFile()) continue;
            const st = await fs.promises.stat(path.join(dir, e.name));
            out.push({ name: e.name, size: st.size, safe: isSafeToOpen(e.name) });
        }
        return out.sort((a, b) => (a.name === README_NAME ? 1 : b.name === README_NAME ? -1 : a.name.localeCompare(b.name)));
    } catch {
        return [];
    }
}

const isInside = (root: string, p: string) => {
    const rel = path.relative(root, p);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/**
 * What may be opened for a task: the task folder (a direct child of its output root) or a file directly in it.
 * Symlinks/junctions are resolved and re-checked. Unsafe file types resolve to the folder instead.
 */
export async function resolveOpenTarget(root: string | null, dir: string | null, file?: unknown):
    Promise<{ ok: true; kind: 'file' | 'folder'; path: string; note?: string } | { ok: false; message: string }> {
    if (!root || !dir) return { ok: false, message: 'This task has no output folder yet.' };
    const folder = resolveInside(root, path.basename(dir));
    if (!folder || folder !== path.resolve(dir)) return { ok: false, message: 'Blocked: the folder is not inside the output root.' };
    let realRoot: string, realDir: string;
    try { realRoot = await fs.promises.realpath(root); realDir = await fs.promises.realpath(folder); } catch { return { ok: false, message: 'The output folder no longer exists.' }; }
    if (!isInside(realRoot, realDir)) return { ok: false, message: 'Blocked: the folder resolves outside the output root.' };
    if (file === undefined || file === null || file === '') return { ok: true, kind: 'folder', path: realDir };
    const name = String(file);
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(name) || name.startsWith('.') || name !== path.basename(name)) {
        return { ok: false, message: 'Blocked: invalid file name.' };
    }
    const target = resolveInside(realDir, name);
    if (!target) return { ok: false, message: 'Blocked: invalid file name.' };
    try {
        const st = await fs.promises.lstat(target);
        if (!st.isFile()) return { ok: false, message: 'Blocked: not a regular file.' };
        if (!isInside(realDir, await fs.promises.realpath(target))) return { ok: false, message: 'Blocked: the file resolves outside the folder.' };
    } catch {
        return { ok: false, message: 'That file does not exist.' };
    }
    if (!isSafeToOpen(name)) return { ok: true, kind: 'folder', path: realDir, note: `${name} is a script or program, so it is never opened; showing its folder instead.` };
    return { ok: true, kind: 'file', path: target };
}

/**
 * Open a file with its default app, or a folder in the file manager. Arguments are passed as an array with no
 * shell (explorer.exe on Windows, open on macOS, xdg-open on Linux). AGENT_OFFICE_OPEN_DRYRUN=1 only logs.
 */
export function openPath(target: string): void {
    if (process.env.AGENT_OFFICE_OPEN_DRYRUN) { console.log(`[Open] (dry run) ${target}`); return; }
    const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [target]]
        : process.platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
    try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore', shell: false });
        child.on('error', e => console.error(`[Open] ${cmd} failed: ${e.message}`));
        child.unref();
        console.log(`[Open] ${target}`);
    } catch (e: any) {
        console.error(`[Open] could not start ${cmd}: ${e?.message}`);
    }
}

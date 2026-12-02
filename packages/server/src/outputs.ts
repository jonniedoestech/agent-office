import path from 'path';

/**
 * Task output folders: naming and path safety. Agents are text-only; the server writes their deliverables.
 * Everything here is pure (no I/O) so it can be unit-tested.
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
export const SAFE_OPEN_EXTENSIONS = new Set(['.md', '.txt', '.pdf', '.html', '.csv', '.xlsx', '.docx', '.png', '.jpg', '.svg', '.json']);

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

import path from 'path';
import { slugify, taskFolderName, sanitizeFileName, resolveInside, isSafeToOpen, renderBrief } from '../outputs';

describe('task output naming and path safety', () => {
    test('folder name is YYYY-MM-DD_HHMM_<slug> and Windows-safe', () => {
        const name = taskFolderName(new Date(2026, 11, 2, 9, 5), 'Q3 report: "costs" / risks? <draft>*');
        expect(name).toBe('2026-12-02_0905_q3-report-costs-risks-draft');
        expect(name).not.toMatch(/[<>:"/\|?*]/);
    });

    test('slugs are never empty, never reserved, and short', () => {
        expect(slugify('!!!')).toBe('task');
        expect(slugify('CON')).toBe('con-task');
        expect(slugify('Café déjà vu')).toBe('cafe-deja-vu');
        expect(slugify('a'.repeat(100)).length).toBeLessThanOrEqual(40);
    });

    test('file names lose directories, traversal and odd characters', () => {
        expect(sanitizeFileName('../../etc/passwd')).toBe('passwd.md');
        expect(sanitizeFileName(String.raw`..\..\Windows\win.ini`)).toBe('win.ini');
        expect(sanitizeFileName(String.raw`C:\temp\report.md`)).toBe('report.md');
        expect(sanitizeFileName('my report (final).MD')).toBe('my-report-final.md');
        expect(sanitizeFileName('nul.txt')).toBe('nul-file.txt');
        expect(sanitizeFileName('.hidden')).toBe('hidden.md');
        expect(sanitizeFileName('...')).toBeNull();
        expect(sanitizeFileName('')).toBeNull();
    });

    test('resolveInside blocks anything outside the root', () => {
        const root = path.resolve('outputs-test-root');
        expect(resolveInside(root, 'a', 'b.md')).toBe(path.join(root, 'a', 'b.md'));
        expect(resolveInside(root, '..', 'x')).toBeNull();
        expect(resolveInside(root, 'a/../../x')).toBeNull();
        expect(resolveInside(root, String.raw`C:\Windows\system32`)).toBeNull();
        expect(resolveInside(root, path.resolve('/elsewhere'))).toBeNull();
        expect(resolveInside(root, '.')).toBeNull();
    });

    test('only document/image types open directly; scripts and executables never do', () => {
        for (const f of ['a.md', 'a.TXT', 'a.pdf', 'a.html', 'a.csv', 'a.xlsx', 'a.docx', 'a.png', 'a.jpg', 'a.svg', 'a.json']) expect(isSafeToOpen(f)).toBe(true);
        for (const f of ['a.sh', 'a.bat', 'a.ps1', 'a.exe', 'a.py', 'a.js', 'a.cmd', 'a.lnk', 'a']) expect(isSafeToOpen(f)).toBe(false);
    });

    test('brief renders every part for the worker prompt', () => {
        const text = renderBrief({ goal: 'G', format: 'Markdown', constraints: ['c1'], outputFiles: ['a.md'], folder: 'f', clarifications: [{ q: 'Q', a: 'A', usedDefault: true }] });
        expect(text).toContain('Goal: G');
        expect(text).toContain('Q -> A');
        expect(text).toContain('Output files expected: a.md');
        expect(text).toContain('Target folder: f');
    });
});

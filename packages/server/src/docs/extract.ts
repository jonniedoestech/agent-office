import { promises as fs } from 'fs';
import JSZip from 'jszip';
import ExcelJS from 'exceljs';
import { fileExt } from './validate';
import { unescapeXml } from './util';

function paragraphsOf(xml: string, pTag: 'w' | 'a'): string[] {
    const re = pTag === 'w' ? /<w:p[\s>][\s\S]*?<\/w:p>/g : /<a:p[\s>][\s\S]*?<\/a:p>|<a:p\/>/g;
    const tRe = pTag === 'w' ? /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g : /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\/>/g;
    const out: string[] = [];
    for (const m of xml.match(re) ?? []) {
        let line = '';
        let t: RegExpExecArray | null;
        tRe.lastIndex = 0;
        while ((t = tRe.exec(m))) {
            if (t[1] !== undefined) line += unescapeXml(t[1]);
            else line += t[0].includes('tab') ? '\t' : '\n';
        }
        out.push(line);
    }
    return out;
}

export async function extractText(filePath: string): Promise<string | null> {
    const ext = fileExt(filePath);
    try {
        if (ext === 'md' || ext === 'csv' || ext === 'txt' || ext === 'html' || ext === 'svg') {
            return (await fs.readFile(filePath, 'utf8')).replace(/^﻿/, '');
        }
        if (ext !== 'docx' && ext !== 'pptx' && ext !== 'xlsx') return null;
        const buf = await fs.readFile(filePath);
        if (ext === 'docx') {
            const zip = await JSZip.loadAsync(buf);
            const xml = await zip.file('word/document.xml')?.async('string');
            return xml ? paragraphsOf(xml, 'w').join('\n') : null;
        }
        if (ext === 'pptx') {
            const zip = await JSZip.loadAsync(buf);
            const slides = Object.keys(zip.files)
                .map((f) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(f))
                .filter((m): m is RegExpExecArray => !!m)
                .map((m) => ({ n: parseInt(m[1], 10), path: m[0] }))
                .sort((a, b) => a.n - b.n);
            const parts: string[] = [];
            for (const [i, s] of slides.entries()) {
                const xml = await zip.file(s.path)!.async('string');
                parts.push(`Slide ${i + 1}:`, ...paragraphsOf(xml, 'a').filter((l) => l.trim()));
            }
            return parts.join('\n');
        }
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf as any);
        const parts: string[] = [];
        for (const ws of wb.worksheets) {
            parts.push(`Sheet: ${ws.name}`);
            ws.eachRow({ includeEmpty: false }, (row) => {
                const cells: string[] = [];
                for (let i = 1; i <= row.cellCount; i++) cells.push(row.getCell(i).text ?? '');
                parts.push(cells.join('\t'));
            });
        }
        return parts.join('\n');
    } catch {
        return null;
    }
}

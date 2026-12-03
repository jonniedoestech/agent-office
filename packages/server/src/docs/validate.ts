import JSZip from 'jszip';
import ExcelJS from 'exceljs';

export interface ValidationResult {
    ok: boolean;
    problems: string[];
}

export function fileExt(fileName: string): string {
    const m = /\.([A-Za-z0-9]+)\s*$/.exec(fileName);
    return m ? m[1].toLowerCase() : '';
}

export async function validateDocument(fileName: string, buffer: Buffer): Promise<ValidationResult> {
    const problems: string[] = [];
    const ext = fileExt(fileName);
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, problems: ['empty file'] };
    try {
        if (ext === 'docx' || ext === 'pptx' || ext === 'xlsx') {
            let zip: JSZip;
            try {
                zip = await JSZip.loadAsync(buffer);
            } catch (e) {
                return { ok: false, problems: [`not a valid zip package: ${(e as Error).message}`] };
            }
            const need = (p: string) => {
                if (!zip.file(p)) problems.push(`missing ${p}`);
            };
            need('[Content_Types].xml');
            if (ext === 'docx') need('word/document.xml');
            if (ext === 'pptx') {
                need('ppt/presentation.xml');
                need('ppt/slides/slide1.xml');
            }
            if (ext === 'xlsx') {
                need('xl/workbook.xml');
                if (!problems.length) {
                    try {
                        const wb = new ExcelJS.Workbook();
                        await wb.xlsx.load(buffer as any);
                        if (wb.worksheets.length === 0) problems.push('workbook has no worksheets');
                    } catch (e) {
                        problems.push(`exceljs could not load workbook: ${(e as Error).message}`);
                    }
                }
            }
            if (!problems.length) {
                const mainPath = ext === 'docx' ? 'word/document.xml' : ext === 'pptx' ? 'ppt/presentation.xml' : 'xl/workbook.xml';
                const xml = await zip.file(mainPath)!.async('string');
                if (!xml.trim().startsWith('<')) problems.push(`${mainPath} is not XML`);
            }
        } else if (ext === 'pdf') {
            const head = buffer.subarray(0, 8).toString('latin1');
            if (!head.startsWith('%PDF-')) problems.push('missing %PDF- header');
            const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
            if (!tail.includes('%%EOF')) problems.push('missing %%EOF trailer');
            if (!/\/Type\s*\/Page(?![A-Za-z])/.test(buffer.toString('latin1'))) problems.push('no /Type /Page object');
        } else if (ext === 'png') {
            const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
            if (!sig.every((b, i) => buffer[i] === b)) problems.push('bad PNG signature');
            if (buffer.length <= 100) problems.push('PNG too small');
        } else if (ext === 'svg') {
            const s = buffer.toString('utf8').trimStart();
            if (!(s.startsWith('<svg') || s.startsWith('<?xml'))) problems.push('does not start with <svg or <?xml');
            if (!s.includes('</svg>')) problems.push('missing </svg>');
        } else if (ext === 'html' || ext === 'htm') {
            const s = buffer.toString('utf8');
            if (!/<html[\s>]/i.test(s)) problems.push('missing <html');
            if (!/<\/html>/i.test(s)) problems.push('missing </html>');
        } else if (ext === 'md' || ext === 'csv' || ext === 'txt') {
            try {
                const s = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
                if (!s.replace(/﻿/g, '').trim()) problems.push('file is empty');
            } catch {
                problems.push('not valid UTF-8');
            }
        } else {
            problems.push(`unsupported file type ".${ext}"`);
        }
    } catch (e) {
        problems.push(`validation error: ${(e as Error).message}`);
    }
    return { ok: problems.length === 0, problems };
}

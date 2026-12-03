/* eslint-disable @typescript-eslint/no-var-requires */
import type { DocSpec, TableSpec } from './specs';
import { THEME } from './theme';
import { chartPng } from './charts';
import { parseInline, pdfSafe } from './util';

// pdfmake 0.2 server entry (CommonJS) - types are for 0.3, so stay loose here.
const PdfPrinter = require('pdfmake');

const FONTS = { Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' } };
const CONTENT_W = 595.28 - 100;

function inline(text: string, base: Record<string, any> = {}): any[] {
    return parseInline(pdfSafe(text)).map((r) => ({
        text: r.text,
        ...base,
        ...(r.bold ? { bold: true } : {}),
        ...(r.italic ? { italics: true } : {}),
        ...(r.code ? { color: THEME.accent } : {}),
    }));
}

function table(t: TableSpec): any {
    const n = t.columns.length;
    const weights = t.columns.map((c, i) => Math.min(40, Math.max(8, Math.max(String(c).length, ...t.rows.map((r) => String(r[i] ?? '').length)))));
    const sum = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => Math.floor((w / sum) * CONTENT_W * 100) / 100);
    const isNum = t.columns.map((_, i) => t.rows.length > 0 && t.rows.every((r) => r[i] === '' || typeof r[i] === 'number' || /^[-+($]?[\d,.]+%?\)?$/.test(String(r[i]))));
    const head = t.columns.map((c, i) => ({ text: pdfSafe(String(c)), bold: true, color: '#FFFFFF', fontSize: 10, alignment: isNum[i] ? 'right' : 'left' }));
    const body = t.rows.map((r) => Array.from({ length: n }, (_, i) => ({ text: inline(String(r[i] ?? ''), { fontSize: 10 }), alignment: isNum[i] ? 'right' : 'left' })));
    return {
        table: { headerRows: 1, widths, body: [head, ...body], dontBreakRows: true },
        layout: {
            fillColor: (row: number) => (row === 0 ? THEME.navy : row % 2 === 0 ? THEME.zebra : null),
            hLineWidth: () => 0.5,
            vLineWidth: () => 0.5,
            hLineColor: () => THEME.border,
            vLineColor: () => THEME.border,
            paddingLeft: () => 6,
            paddingRight: () => 6,
            paddingTop: () => 4,
            paddingBottom: () => 4,
        },
        margin: [0, 4, 0, 12],
    };
}

function barBox(content: any[], fill: string, bar: string): any {
    return {
        table: { widths: ['*'], body: [[{ stack: content }]] },
        layout: {
            fillColor: () => fill,
            hLineWidth: () => 0,
            vLineWidth: (i: number) => (i === 0 ? 3 : 0),
            vLineColor: () => bar,
            paddingLeft: () => 12,
            paddingRight: () => 12,
            paddingTop: () => 8,
            paddingBottom: () => 8,
        },
        margin: [0, 0, 0, 14],
    };
}

export async function renderPdf(spec: DocSpec, warnings: string[]): Promise<Buffer> {
    const content: any[] = [];
    content.push({ text: pdfSafe(spec.title), fontSize: 26, bold: true, color: THEME.navy, margin: [0, 0, 0, 4] });
    if (spec.subtitle) content.push({ text: inline(spec.subtitle, { fontSize: 14, color: THEME.accent }), margin: [0, 0, 0, 4] });
    const meta = [spec.author, spec.date].filter(Boolean).join('   |   ');
    if (meta) content.push({ text: pdfSafe(meta), fontSize: 10, color: THEME.muted, margin: [0, 0, 0, 6] });
    content.push({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: CONTENT_W, y2: 0, lineWidth: 2, lineColor: THEME.accent }], margin: [0, 4, 0, 14] });
    if (spec.summary) {
        content.push(
            barBox(
                [
                    { text: 'Summary', bold: true, fontSize: 12, color: THEME.navy, margin: [0, 0, 0, 3] },
                    ...spec.summary.split(/\n{2,}/).map((p) => ({ text: inline(p, { fontSize: 10.5 }), margin: [0, 0, 0, 3] })),
                ],
                THEME.light,
                THEME.accent,
            ),
        );
    }
    for (const s of spec.sections) {
        if (s.heading) {
            const size = s.level === 3 ? 12 : s.level === 2 ? 14 : 18;
            const color = s.level === 3 ? THEME.teal : s.level === 2 ? THEME.accent : THEME.navy;
            content.push({ text: pdfSafe(s.heading), fontSize: size, bold: true, color, margin: [0, s.level === 1 || !s.level ? 14 : 10, 0, 6], headlineLevel: s.level ?? 1 });
        }
        for (const p of s.paragraphs ?? []) content.push({ text: inline(p, { fontSize: 11 }), lineHeight: 1.25, margin: [0, 0, 0, 7] });
        if (s.bullets?.length) content.push({ ul: s.bullets.map((b) => ({ text: inline(b, { fontSize: 11 }) })), markerColor: THEME.accent, margin: [10, 0, 0, 8] });
        if (s.numbered?.length) content.push({ ol: s.numbered.map((b) => ({ text: inline(b, { fontSize: 11 }) })), margin: [10, 0, 0, 8] });
        if (s.table) content.push(table(s.table));
        if (s.chart) {
            try {
                const png = chartPng(s.chart, 800, 480);
                content.push({ image: 'data:image/png;base64,' + png.toString('base64'), width: 440, alignment: 'center', margin: [0, 4, 0, 12] });
            } catch (e) {
                warnings.push(`chart could not be rendered: ${(e as Error).message}`);
            }
        }
        if (s.quote) {
            content.push({
                table: { widths: ['*'], body: [[{ text: inline(s.quote, { fontSize: 11.5, italics: true, color: THEME.muted }) }]] },
                layout: { hLineWidth: () => 0, vLineWidth: (i: number) => (i === 0 ? 3 : 0), vLineColor: () => THEME.teal, paddingLeft: () => 12, paddingTop: () => 4, paddingBottom: () => 4, paddingRight: () => 0 },
                margin: [20, 4, 20, 12],
            });
        }
    }
    if (!content.length) content.push({ text: ' ' });

    const docDef = {
        pageSize: 'A4',
        pageMargins: [50, 60, 50, 60],
        info: { title: pdfSafe(spec.title), author: pdfSafe(spec.author ?? 'Agent Office'), creator: 'Agent Office' },
        defaultStyle: { font: 'Helvetica', fontSize: 11, color: THEME.body },
        header: (page: number) => (page === 1 ? null : { text: pdfSafe(spec.title), alignment: 'right', fontSize: 8, color: THEME.muted, margin: [50, 24, 50, 0] }),
        footer: (page: number, pages: number) => ({
            columns: [
                { text: pdfSafe(spec.author ?? ''), fontSize: 8, color: THEME.muted, width: '*' },
                { text: `Page ${page} of ${pages}`, alignment: 'right', fontSize: 8, color: THEME.muted, width: '*' },
            ],
            margin: [50, 20, 50, 0],
        }),
        content,
    };

    const printer = new PdfPrinter(FONTS);
    const pdf = printer.createPdfKitDocument(docDef);
    return await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        pdf.on('data', (c: Buffer) => chunks.push(c));
        pdf.on('end', () => resolve(Buffer.concat(chunks)));
        pdf.on('error', reject);
        pdf.end();
    });
}

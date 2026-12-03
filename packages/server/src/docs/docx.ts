import {
    AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, Packer, PageNumber, Paragraph, ShadingType,
    Table, TableCell, TableRow, TextRun, WidthType,
} from 'docx';
import type { DocSpec, TableSpec } from './specs';
import { THEME, hex } from './theme';
import { chartPng } from './charts';
import { parseInline } from './util';

const FONT = THEME.fontOffice;
const PAGE_W = 11906; // A4 twips
const MARGIN = 1200;
const CONTENT_W = PAGE_W - MARGIN * 2;

function runs(text: string, base: { size?: number; color?: string; bold?: boolean; italics?: boolean } = {}): TextRun[] {
    return parseInline(text).map(
        (r) =>
            new TextRun({
                text: r.text,
                font: r.code ? 'Consolas' : FONT,
                size: base.size,
                color: base.color ? hex(base.color) : undefined,
                bold: base.bold || r.bold,
                italics: base.italics || r.italic,
            }),
    );
}

const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

function buildTable(t: TableSpec): Table {
    const n = t.columns.length;
    const weights = t.columns.map((c, i) => {
        const maxLen = Math.max(String(c).length, ...t.rows.map((r) => String(r[i] ?? '').length));
        return Math.min(40, Math.max(8, maxLen));
    });
    const sum = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => Math.floor((w / sum) * CONTENT_W));
    const border = { style: BorderStyle.SINGLE, size: 4, color: hex(THEME.border) };
    const isNum = t.columns.map((_, i) => t.rows.length > 0 && t.rows.every((r) => r[i] === '' || typeof r[i] === 'number' || /^[-+($]?[\d,.]+%?\)?$/.test(String(r[i]))));
    const mk = (text: string, i: number, header: boolean, fill?: string) =>
        new TableCell({
            width: { size: widths[i], type: WidthType.DXA },
            shading: fill ? { type: ShadingType.CLEAR, fill: hex(fill), color: 'auto' } : undefined,
            margins: { top: 70, bottom: 70, left: 110, right: 110 },
            children: [
                new Paragraph({
                    alignment: isNum[i] && !header ? AlignmentType.RIGHT : AlignmentType.LEFT,
                    spacing: { after: 0 },
                    children: runs(text, { size: 20, bold: header, color: header ? THEME.white : THEME.body }),
                }),
            ],
        });
    const rows = [
        new TableRow({ tableHeader: true, cantSplit: true, children: t.columns.map((c, i) => mk(String(c), i, true, THEME.navy)) }),
        ...t.rows.map(
            (r, ri) => new TableRow({ cantSplit: true, children: Array.from({ length: n }, (_, i) => mk(String(r[i] ?? ''), i, false, ri % 2 === 1 ? THEME.zebra : undefined)) }),
        ),
    ];
    return new Table({
        width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
        columnWidths: widths,
        borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
        rows,
    });
}

function leftBarBox(children: Paragraph[], fill: string, bar: string): Table {
    return new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [CONTENT_W],
        borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
        rows: [
            new TableRow({
                children: [
                    new TableCell({
                        width: { size: CONTENT_W, type: WidthType.DXA },
                        shading: { type: ShadingType.CLEAR, fill: hex(fill), color: 'auto' },
                        borders: { top: NONE, bottom: NONE, right: NONE, left: { style: BorderStyle.SINGLE, size: 24, color: hex(bar) } },
                        margins: { top: 140, bottom: 140, left: 220, right: 220 },
                        children,
                    }),
                ],
            }),
        ],
    });
}

export async function renderDocx(spec: DocSpec, warnings: string[]): Promise<Buffer> {
    const body: (Paragraph | Table)[] = [];
    const spacer = (after = 120) => new Paragraph({ spacing: { after }, children: [] });

    body.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: spec.title, font: FONT })] }));
    if (spec.subtitle) body.push(new Paragraph({ spacing: { after: 80 }, children: runs(spec.subtitle, { size: 28, color: THEME.accent }) }));
    const meta = [spec.author, spec.date].filter(Boolean).join('  |  ');
    if (meta) body.push(new Paragraph({ spacing: { after: 80 }, children: runs(meta, { size: 20, color: THEME.muted }) }));
    body.push(
        new Paragraph({
            spacing: { after: 240 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: hex(THEME.accent), space: 4 } },
            children: [],
        }),
    );
    if (spec.summary) {
        const paras = spec.summary.split(/\n{2,}/);
        body.push(
            leftBarBox(
                [
                    new Paragraph({ spacing: { after: 60 }, children: runs('Summary', { size: 24, bold: true, color: THEME.navy }) }),
                    ...paras.map((p) => new Paragraph({ spacing: { after: 60 }, children: runs(p, { size: 22 }) })),
                ],
                THEME.light,
                THEME.accent,
            ),
        );
        body.push(spacer(200));
    }

    let numInstance = 0;
    for (const s of spec.sections) {
        if (s.heading) {
            const lvl = s.level === 3 ? HeadingLevel.HEADING_3 : s.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1;
            body.push(new Paragraph({ heading: lvl, children: [new TextRun({ text: s.heading, font: FONT })] }));
        }
        for (const p of s.paragraphs ?? []) body.push(new Paragraph({ spacing: { after: 140, line: 288 }, children: runs(p, { size: 22 }) }));
        for (const b of s.bullets ?? []) body.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 70 }, children: runs(b, { size: 22 }) }));
        if (s.numbered?.length) {
            numInstance++;
            for (const b of s.numbered) body.push(new Paragraph({ numbering: { reference: 'numbers', level: 0, instance: numInstance }, spacing: { after: 70 }, children: runs(b, { size: 22 }) }));
        }
        if (s.table) {
            body.push(spacer(60));
            body.push(buildTable(s.table));
            body.push(spacer(160));
        }
        if (s.chart) {
            try {
                const png = chartPng(s.chart, 800, 480);
                body.push(
                    new Paragraph({
                        alignment: AlignmentType.CENTER,
                        spacing: { before: 120, after: 160 },
                        children: [
                            new ImageRun({
                                type: 'png',
                                data: png,
                                transformation: { width: 560, height: 336 },
                                altText: { title: s.chart.title ?? 'Chart', description: `${s.chart.type} chart${s.chart.title ? ': ' + s.chart.title : ''}`, name: 'chart' },
                            }),
                        ],
                    }),
                );
            } catch (e) {
                warnings.push(`chart could not be rendered: ${(e as Error).message}`);
            }
        }
        if (s.quote) {
            body.push(
                new Paragraph({
                    spacing: { before: 120, after: 160 },
                    indent: { left: 720, right: 720 },
                    border: { left: { style: BorderStyle.SINGLE, size: 18, color: hex(THEME.teal), space: 12 } },
                    children: runs(s.quote, { size: 23, italics: true, color: THEME.muted }),
                }),
            );
        }
    }
    if (!spec.sections.length) body.push(spacer());

    const doc = new Document({
        creator: spec.author ?? 'Agent Office',
        title: spec.title,
        description: spec.subtitle,
        styles: {
            default: {
                document: { run: { font: FONT, size: 22, color: hex(THEME.body) } },
                title: { run: { font: FONT, size: 52, bold: true, color: hex(THEME.navy) }, paragraph: { spacing: { after: 100 } } },
                heading1: { run: { font: FONT, size: 34, bold: true, color: hex(THEME.navy) }, paragraph: { spacing: { before: 360, after: 120 }, keepNext: true } },
                heading2: { run: { font: FONT, size: 28, bold: true, color: hex(THEME.accent) }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true } },
                heading3: { run: { font: FONT, size: 24, bold: true, color: hex(THEME.teal) }, paragraph: { spacing: { before: 220, after: 80 }, keepNext: true } },
            },
        },
        numbering: {
            config: [
                {
                    reference: 'bullets',
                    levels: [
                        { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } }, run: { color: hex(THEME.accent) } } },
                    ],
                },
                {
                    reference: 'numbers',
                    levels: [
                        { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } }, run: { color: hex(THEME.accent), bold: true } } },
                    ],
                },
            ],
        },
        sections: [
            {
                properties: { page: { size: { width: PAGE_W, height: 16838 }, margin: { top: 1300, bottom: 1200, left: MARGIN, right: MARGIN, header: 560, footer: 560 } } },
                headers: {
                    default: new Header({
                        children: [
                            new Paragraph({
                                alignment: AlignmentType.RIGHT,
                                border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: hex(THEME.border), space: 4 } },
                                children: [new TextRun({ text: spec.title, font: FONT, size: 18, color: hex(THEME.muted) })],
                            }),
                        ],
                    }),
                },
                footers: {
                    default: new Footer({
                        children: [
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                    new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], font: FONT, size: 18, color: hex(THEME.muted) }),
                                ],
                            }),
                        ],
                    }),
                },
                children: body,
            },
        ],
    });
    return Buffer.from(await Packer.toBuffer(doc));
}

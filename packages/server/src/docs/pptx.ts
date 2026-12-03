import PptxGenJS from 'pptxgenjs';
import type { ChartSpec, DeckSpec, Slide, SlideLayout } from './specs';
import { THEME, hex, paletteHex } from './theme';
import { stripInline } from './util';

const FONT = THEME.fontOffice;
const NAVY = hex(THEME.navy), ACCENT = hex(THEME.accent), BODY = hex(THEME.body), MUTED = hex(THEME.muted), LIGHT = hex(THEME.light);
const MAX_BULLETS = 7;
const SW = 13.33;

export function inferLayout(s: Slide): SlideLayout {
    if (s.layout) return s.layout;
    if (s.table) return 'table';
    if (s.chart) return 'chart';
    if (s.quote && !s.bullets?.length) return 'quote';
    if (s.left?.length || s.right?.length) return 'two-column';
    if (s.bullets?.length) return 'bullets';
    return 'section';
}

function titleSize(t: string): number {
    return t.length > 90 ? 20 : t.length > 60 ? 24 : t.length > 40 ? 28 : 32;
}

/** Font size so that `items` fit in a box of the given height (inches). */
export function bulletFontSize(items: string[], widthIn: number, heightIn: number, max = 22): number {
    for (let size = max; size >= 11; size--) {
        const charsPerLine = Math.max(10, (widthIn * 72 - 30) / (size * 0.5));
        const lines = items.reduce((a, t) => a + Math.max(1, Math.ceil(t.length / charsPerLine)), 0);
        const needed = (lines * size * 1.2 + items.length * size * 0.55) / 72;
        if (needed <= heightIn) return size;
    }
    return 11;
}

function bulletRuns(items: string[], size: number, color = BODY): any[] {
    return items.map((t, i) => ({
        text: stripInline(t),
        options: { bullet: { indent: 18 }, breakLine: i < items.length - 1, fontSize: size, color, fontFace: FONT, paraSpaceAfter: Math.round(size * 0.5) },
    }));
}

export async function renderPptx(deck: DeckSpec, warnings: string[]): Promise<Buffer> {
    const pres = new PptxGenJS();
    pres.layout = 'LAYOUT_WIDE';
    pres.title = deck.title;
    if (deck.author) pres.author = deck.author;
    pres.company = 'Agent Office';

    pres.defineSlideMaster({
        title: 'CONTENT',
        background: { color: 'FFFFFF' },
        objects: [
            { rect: { x: 0, y: 0, w: SW, h: 0.14, fill: { color: NAVY } } },
            { rect: { x: 0, y: 7.12, w: SW, h: 0.38, fill: { color: LIGHT } } },
            { text: { text: deck.title, options: { x: 0.6, y: 7.12, w: 9, h: 0.38, fontSize: 10, color: MUTED, fontFace: FONT, valign: 'middle' } } },
        ],
        slideNumber: { x: 12.1, y: 7.12, w: 0.7, h: 0.38, fontSize: 10, color: MUTED, fontFace: FONT, align: 'right' },
    });

    const slides = [...deck.slides];
    let first = slides[0];
    let titleText = deck.title, subText = deck.subtitle;
    if (first?.layout === 'title') {
        titleText = first.title || deck.title;
        subText = first.subtitle ?? deck.subtitle;
        if (first.notes) first = { ...first };
    }
    const hasTitleSlide = first?.layout === 'title';
    const rest = hasTitleSlide ? slides.slice(1) : slides;

    // title slide
    {
        const s = pres.addSlide();
        s.background = { color: NAVY };
        s.addShape(pres.ShapeType.rect, { x: 0.8, y: 3.05, w: 1.6, h: 0.08, fill: { color: ACCENT }, line: { color: ACCENT, width: 0 } });
        s.addText(titleText, { x: 0.8, y: 1.2, w: 11.7, h: 1.8, fontSize: titleText.length > 60 ? 34 : 44, bold: true, color: 'FFFFFF', fontFace: FONT, valign: 'bottom', margin: 0 });
        if (subText) s.addText(subText, { x: 0.8, y: 3.3, w: 11.7, h: 1.2, fontSize: subText.length > 90 ? 18 : 24, color: 'CBD5E1', fontFace: FONT, valign: 'top', margin: 0 });
        const by = [deck.author].filter(Boolean).join('');
        if (by) s.addText(by, { x: 0.8, y: 6.4, w: 11.7, h: 0.5, fontSize: 16, color: '94A3B8', fontFace: FONT, margin: 0 });
        if (hasTitleSlide && first?.notes) s.addNotes(first.notes);
    }

    const addHeader = (s: any, title: string) => {
        s.addText(title, { x: 0.6, y: 0.35, w: 12.1, h: 0.85, fontSize: titleSize(title), bold: true, color: NAVY, fontFace: FONT, valign: 'middle', margin: 0 });
        s.addShape(pres.ShapeType.rect, { x: 0.6, y: 1.22, w: 1.2, h: 0.06, fill: { color: ACCENT }, line: { color: ACCENT, width: 0 } });
    };

    const addChart = (s: any, chart: ChartSpec, x: number, y: number, w: number, h: number) => {
        const labels = chart.labels;
        const data = chart.series.map((se) => ({ name: se.name, labels, values: se.values }));
        const common: any = {
            x, y, w, h, showLegend: chart.series.length > 1 || chart.type === 'pie', legendPos: chart.type === 'pie' ? 'r' : 'b', legendFontSize: 12, legendFontFace: FONT, legendColor: BODY,
            showTitle: !!chart.title, title: chart.title, titleFontSize: 16, titleColor: NAVY, titleFontFace: FONT,
            dataLabelFontSize: 11, dataLabelColor: BODY, dataLabelFontFace: FONT,
            catAxisLabelFontSize: 12, valAxisLabelFontSize: 11, catAxisLabelColor: BODY, valAxisLabelColor: MUTED, catAxisLabelFontFace: FONT, valAxisLabelFontFace: FONT,
            valGridLine: { color: 'E2E8F0', size: 0.75 }, catGridLine: { style: 'none' },
        };
        if (chart.yLabel) Object.assign(common, { showValAxisTitle: true, valAxisTitle: chart.yLabel, valAxisTitleFontSize: 11, valAxisTitleColor: MUTED });
        const many = chart.labels.length * chart.series.length > 24;
        if (chart.type === 'pie') {
            s.addChart(pres.ChartType.pie, [data[0]], {
                ...common, showPercent: true, showValue: false, showLabel: false, showLegend: true, legendPos: 'r',
                chartColors: chart.labels.map((_, i) => paletteHex[i % paletteHex.length]), dataLabelColor: 'FFFFFF', dataLabelFontBold: true, dataLabelFontSize: 13, dataBorder: { pt: 1.5, color: 'FFFFFF' },
            });
        } else if (chart.type === 'line') {
            s.addChart(pres.ChartType.line, data, { ...common, showValue: !many, dataLabelPosition: 't', lineSize: 3, lineDataSymbol: 'circle', lineDataSymbolSize: 8, chartColors: paletteHex });
        } else {
            s.addChart(pres.ChartType.bar, data, { ...common, barDir: 'col', barGrouping: 'clustered', barGapWidthPct: 60, showValue: !many, dataLabelPosition: 'outEnd', chartColors: chart.series.length > 1 ? paletteHex : [paletteHex[0]] });
        }
    };

    const chunk = <T,>(arr: T[], n: number): T[][] => {
        const out: T[][] = [];
        for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
        return out;
    };

    for (const sl of rest) {
        const layout = inferLayout(sl);
        const title = sl.title;
        try {
            if (layout === 'title') {
                const s = pres.addSlide();
                s.background = { color: NAVY };
                s.addText(title, { x: 0.8, y: 2.2, w: 11.7, h: 1.6, fontSize: 40, bold: true, color: 'FFFFFF', fontFace: FONT, valign: 'bottom', margin: 0 });
                if (sl.subtitle) s.addText(sl.subtitle, { x: 0.8, y: 3.95, w: 11.7, h: 1, fontSize: 22, color: 'CBD5E1', fontFace: FONT, valign: 'top', margin: 0 });
                if (sl.notes) s.addNotes(sl.notes);
            } else if (layout === 'section') {
                const s = pres.addSlide();
                s.background = { color: hex(THEME.accent) };
                s.addText(title, { x: 0.9, y: 2.4, w: 11.5, h: 1.6, fontSize: title.length > 50 ? 36 : 44, bold: true, color: 'FFFFFF', fontFace: FONT, valign: 'bottom', margin: 0 });
                s.addShape(pres.ShapeType.rect, { x: 0.9, y: 4.15, w: 1.4, h: 0.07, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF', width: 0 } });
                const sub = sl.subtitle ?? sl.bullets?.join('  •  ');
                if (sub) s.addText(stripInline(sub), { x: 0.9, y: 4.4, w: 11.5, h: 1.2, fontSize: 20, color: 'DBEAFE', fontFace: FONT, valign: 'top', margin: 0 });
                if (sl.notes) s.addNotes(sl.notes);
            } else if (layout === 'bullets') {
                const items = sl.bullets ?? [];
                const parts = items.length ? chunk(items, MAX_BULLETS) : [[]];
                parts.forEach((part, pi) => {
                    const s = pres.addSlide({ masterName: 'CONTENT' });
                    addHeader(s, pi === 0 ? title : `${title} (cont.)`);
                    if (sl.subtitle && pi === 0) s.addText(sl.subtitle, { x: 0.6, y: 1.4, w: 12.1, h: 0.45, fontSize: 16, italic: true, color: MUTED, fontFace: FONT, margin: 0 });
                    const top = sl.subtitle && pi === 0 ? 2.0 : 1.6;
                    if (part.length) {
                        const size = bulletFontSize(part, 12.1, 6.9 - top);
                        s.addText(bulletRuns(part, size), { x: 0.6, y: top, w: 12.1, h: 6.9 - top, valign: 'top', margin: [4, 4, 4, 4] });
                    }
                    if (pi === 0 && sl.notes) s.addNotes(sl.notes);
                });
            } else if (layout === 'two-column') {
                const s = pres.addSlide({ masterName: 'CONTENT' });
                addHeader(s, title);
                let left = sl.left ?? [], right = sl.right ?? [];
                if (!left.length && !right.length && sl.bullets?.length) {
                    const half = Math.ceil(sl.bullets.length / 2);
                    left = sl.bullets.slice(0, half);
                    right = sl.bullets.slice(half);
                }
                const colW = 5.9;
                const cols: [string[], string | undefined, number][] = [[left.slice(0, 9), sl.leftTitle, 0.6], [right.slice(0, 9), sl.rightTitle, 6.83]];
                if (left.length > 9 || right.length > 9) warnings.push(`slide "${title}": more than 9 items in a column, extra items dropped`);
                for (const [items, head, x] of cols) {
                    let y = 1.6;
                    if (head) {
                        s.addShape(pres.ShapeType.rect, { x, y, w: colW, h: 0.5, fill: { color: LIGHT }, line: { color: LIGHT, width: 0 } });
                        s.addText(head, { x: x + 0.15, y, w: colW - 0.3, h: 0.5, fontSize: 18, bold: true, color: NAVY, fontFace: FONT, valign: 'middle', margin: 0 });
                        y += 0.65;
                    }
                    if (items.length) s.addText(bulletRuns(items, bulletFontSize(items, colW, 6.9 - y, 20)), { x, y, w: colW, h: 6.9 - y, valign: 'top', margin: [4, 4, 4, 4] });
                }
                if (sl.notes) s.addNotes(sl.notes);
            } else if (layout === 'table') {
                const t = sl.table;
                const s = pres.addSlide({ masterName: 'CONTENT' });
                addHeader(s, title);
                if (t) {
                    const n = t.columns.length;
                    const dense = n > 6 || t.rows.length > 12;
                    const fs = dense ? 11 : n > 4 ? 13 : 14;
                    const border = { type: 'solid' as const, pt: 0.75, color: hex(THEME.border) };
                    const isNum = t.columns.map((_, i) => t.rows.length > 0 && t.rows.every((r) => r[i] === '' || typeof r[i] === 'number' || /^[-+($]?[\d,.]+%?\)?$/.test(String(r[i]))));
                    const rows: any[][] = [
                        t.columns.map((c) => ({ text: stripInline(String(c)), options: { bold: true, color: 'FFFFFF', fill: { color: NAVY }, fontSize: fs, fontFace: FONT, valign: 'middle', border } })),
                        ...t.rows.map((r, ri) =>
                            Array.from({ length: n }, (_, i) => ({
                                text: stripInline(String(r[i] ?? '')),
                                options: { fontSize: fs, color: BODY, fontFace: FONT, align: isNum[i] ? 'right' : 'left', valign: 'middle', border, fill: { color: ri % 2 === 1 ? hex(THEME.zebra) : 'FFFFFF' } },
                            })),
                        ),
                    ];
                    const weights = t.columns.map((c, i) => Math.min(36, Math.max(6, Math.max(String(c).length, ...t.rows.map((r) => String(r[i] ?? '').length)))));
                    const sum = weights.reduce((a, b) => a + b, 0);
                    s.addTable(rows, { x: 0.6, y: 1.6, w: 12.1, colW: weights.map((w) => (w / sum) * 12.1), rowH: 0.42, margin: [0.04, 0.1, 0.04, 0.1], autoPage: true, autoPageRepeatHeader: true, autoPageHeaderRows: 1, newSlideStartY: 1.5 } as any);
                }
                if (sl.notes) s.addNotes(sl.notes);
            } else if (layout === 'chart') {
                const s = pres.addSlide({ masterName: 'CONTENT' });
                addHeader(s, title);
                if (sl.chart) {
                    const withText = !!sl.bullets?.length;
                    addChart(s, sl.chart, 0.6, 1.5, withText ? 7.6 : 12.1, 5.45);
                    if (withText) {
                        const items = sl.bullets!.slice(0, MAX_BULLETS);
                        s.addText(bulletRuns(items, bulletFontSize(items, 4.2, 5.2, 18)), { x: 8.5, y: 1.7, w: 4.2, h: 5.2, valign: 'top', margin: [4, 4, 4, 4] });
                    }
                } else {
                    warnings.push(`slide "${title}": chart layout without chart data`);
                    if (sl.bullets?.length) s.addText(bulletRuns(sl.bullets.slice(0, MAX_BULLETS), 20), { x: 0.6, y: 1.6, w: 12.1, h: 5.2, valign: 'top' });
                }
                if (sl.notes) s.addNotes(sl.notes);
            } else {
                // quote
                const s = pres.addSlide({ masterName: 'CONTENT' });
                const q = stripInline(sl.quote ?? sl.bullets?.join(' ') ?? title);
                const dash = q.lastIndexOf(' — ');
                const main = dash > 0 && q.length - dash < 60 ? q.slice(0, dash) : q;
                const who = dash > 0 && q.length - dash < 60 ? q.slice(dash + 3) : sl.quote ? title : '';
                s.addShape(pres.ShapeType.rect, { x: 0.9, y: 1.7, w: 0.09, h: 4.2, fill: { color: hex(THEME.teal) }, line: { color: hex(THEME.teal), width: 0 } });
                s.addText('“', { x: 1.2, y: 0.9, w: 1.2, h: 1.2, fontSize: 80, bold: true, color: hex(THEME.teal), fontFace: 'Georgia', margin: 0 });
                const size = main.length > 260 ? 20 : main.length > 160 ? 24 : main.length > 90 ? 28 : 34;
                s.addText(main, { x: 1.3, y: 1.9, w: 10.9, h: 3.4, fontSize: size, italic: true, color: NAVY, fontFace: FONT, valign: 'middle', margin: 0 });
                if (who) s.addText('— ' + who, { x: 1.3, y: 5.4, w: 10.9, h: 0.5, fontSize: 18, color: MUTED, fontFace: FONT, margin: 0 });
                if (sl.notes) s.addNotes(sl.notes);
            }
        } catch (e) {
            warnings.push(`slide "${title}" could not be rendered: ${(e as Error).message}`);
        }
    }

    const out = await pres.write({ outputType: 'nodebuffer' } as any);
    return Buffer.from(out as any);
}

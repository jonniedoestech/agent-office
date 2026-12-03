/**
 * Lenient coercion of messy model output into the strict spec types.
 * Nothing in here throws on a missing optional field; problems go to `warnings`.
 */
import type {
    ChartSpec, ColumnFormat, DeckSpec, DiagramSpec, DocSpec, Section, SheetSpec, Slide, SlideLayout, TableSpec, WorkbookSpec,
} from './specs';
import { docSpecFromMarkdown, deckSpecFromMarkdown } from './markdown';
import { cleanText } from './util';

export type Obj = Record<string, any>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function pick(o: Obj, ...keys: string[]): any {
    for (const k of keys) {
        if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
    }
    // case-insensitive fallback
    const lower = new Map(Object.keys(o).map((k) => [k.toLowerCase().replace(/[\s_-]/g, ''), k]));
    for (const k of keys) {
        const real = lower.get(k.toLowerCase().replace(/[\s_-]/g, ''));
        if (real && o[real] !== undefined && o[real] !== null && o[real] !== '') return o[real];
    }
    return undefined;
}

export function toStr(v: unknown): string | undefined {
    if (typeof v === 'string') {
        const t = cleanText(v).trim();
        return t ? t : undefined;
    }
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) {
        const parts = v.map(toStr).filter((x): x is string => !!x);
        return parts.length ? parts.join('\n') : undefined;
    }
    if (isObj(v)) {
        const t = pick(v, 'text', 'content', 'value', 'title', 'label', 'name');
        return t !== undefined ? toStr(t) : undefined;
    }
    return undefined;
}

const BULLET_PREFIX = /^\s*(?:[-*•▪●]|\d+[.)])\s+/;

function itemToStr(v: unknown): string | undefined {
    if (isObj(v)) {
        const head = toStr(pick(v, 'title', 'heading', 'label', 'name', 'point', 'text', 'item'));
        const tail = toStr(pick(v, 'description', 'detail', 'details', 'body', 'content', 'value'));
        if (head && tail && head !== tail) return `${head}: ${tail}`;
        return head ?? tail;
    }
    return toStr(v);
}

/** string | string[] | anything → string[] (one entry per list item / line). */
export function toStrArr(v: unknown): string[] {
    if (v === undefined || v === null) return [];
    if (typeof v === 'string') {
        return cleanText(v)
            .split(/\r?\n/)
            .map((l) => l.replace(BULLET_PREFIX, '').trim())
            .filter(Boolean);
    }
    if (Array.isArray(v)) {
        const out: string[] = [];
        for (const it of v) {
            if (Array.isArray(it)) out.push(...toStrArr(it));
            else {
                const s = itemToStr(it);
                if (s) out.push(s.replace(BULLET_PREFIX, '').trim());
            }
        }
        return out.filter(Boolean);
    }
    const s = itemToStr(v);
    return s ? [s] : [];
}

/** Paragraph text: blank-line separated blocks, inner newlines joined. */
export function toParas(v: unknown): string[] {
    if (v === undefined || v === null) return [];
    if (typeof v === 'string') {
        return cleanText(v)
            .split(/\r?\n\s*\r?\n/)
            .map((p) => p.replace(/\s*\r?\n\s*/g, ' ').trim())
            .filter(Boolean);
    }
    if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'string' ? toParas(x) : toParas(itemToStr(x))));
    const s = itemToStr(v);
    return s ? toParas(s) : [];
}

const NUM_RE = /^\(?[-+]?\s*[$€£¥]?\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d+)?\s*(?:%|[kKmMbB])?\)?$/;

export function toNum(v: unknown): number | undefined {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v !== 'string') return undefined;
    let s = v.trim();
    if (!s || !/\d/.test(s) || !NUM_RE.test(s)) return undefined;
    const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /^[$€£¥]\s*-/.test(s);
    let mult = 1;
    const suf = s.match(/[kKmMbB]\)?$/);
    if (suf) mult = { k: 1e3, m: 1e6, b: 1e9 }[suf[0][0].toLowerCase() as 'k' | 'm' | 'b'];
    s = s.replace(/[()$€£¥%,\s+kKmMbB-]/g, (c) => (c === 'e' ? c : ''));
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return undefined;
    return (neg ? -1 : 1) * n * mult;
}

export const isPercentStr = (v: unknown) => typeof v === 'string' && /%\s*\)?$/.test(v.trim()) && toNum(v) !== undefined;
export const isCurrencyStr = (v: unknown) => typeof v === 'string' && /^\(?[-+]?\s*[$€£¥]/.test(v.trim()) && toNum(v) !== undefined;

function toNumArr(v: unknown, warnings: string[], what: string): number[] {
    let arr: unknown[] = [];
    if (Array.isArray(v)) arr = v;
    else if (typeof v === 'string') arr = v.split(/[,;\s]+/).filter(Boolean);
    else if (typeof v === 'number') arr = [v];
    let bad = 0;
    const out = arr.map((x) => {
        if (isObj(x)) x = pick(x, 'value', 'y', 'v');
        const n = toNum(x);
        if (n === undefined) {
            bad++;
            return 0;
        }
        return n;
    });
    if (bad) warnings.push(`${what}: ${bad} non-numeric value(s) replaced with 0`);
    return out;
}

function toLabelArr(v: unknown): string[] {
    if (typeof v === 'string') return v.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
    if (Array.isArray(v)) return v.map((x) => toStr(x) ?? '');
    return [];
}

const wrapper = (o: Obj, ...keys: string[]): Obj => {
    for (const k of keys) if (isObj(o[k])) return o[k];
    return o;
};

export function looksLikeChart(o: Obj): boolean {
    return (
        o.series !== undefined || o.labels !== undefined || o.categories !== undefined ||
        (typeof o.type === 'string' && /^(bar|line|pie|column|donut|doughnut|area)/i.test(o.type) && (o.data !== undefined || o.values !== undefined))
    );
}

export function normChart(v: unknown, warnings: string[] = [], where = 'chart'): ChartSpec | undefined {
    if (!isObj(v)) return undefined;
    const o = looksLikeChart(v) ? v : wrapper(v, 'chart', 'spec');
    const rawType = String(pick(o, 'type', 'chartType', 'kind') ?? 'bar').toLowerCase();
    const type: ChartSpec['type'] = /pie|donut|doughnut/.test(rawType) ? 'pie' : /line|area|trend/.test(rawType) ? 'line' : 'bar';
    let labels = toLabelArr(pick(o, 'labels', 'categories', 'x', 'xAxis', 'xLabels'));
    const series: { name: string; values: number[] }[] = [];
    const rawSeries = pick(o, 'series', 'datasets', 'data', 'values');

    const addPairs = (pairs: Obj[]) => {
        const vals: number[] = [];
        const labs: string[] = [];
        pairs.forEach((p, i) => {
            labs.push(toStr(pick(p, 'label', 'name', 'category', 'x')) ?? String(i + 1));
            vals.push(toNum(pick(p, 'value', 'y', 'count', 'amount')) ?? 0);
        });
        if (!labels.length) labels = labs;
        series.push({ name: toStr(pick(o, 'yLabel', 'title')) ?? 'Series 1', values: vals });
    };

    if (Array.isArray(rawSeries)) {
        if (rawSeries.length && rawSeries.every((x) => isObj(x) && pick(x, 'values', 'data', 'y') === undefined && pick(x, 'value') !== undefined)) {
            addPairs(rawSeries as Obj[]);
        } else if (rawSeries.length && rawSeries.every((x) => typeof x === 'number' || (typeof x === 'string' && toNum(x) !== undefined))) {
            series.push({ name: toStr(pick(o, 'yLabel', 'title')) ?? 'Series 1', values: toNumArr(rawSeries, warnings, where) });
        } else {
            rawSeries.forEach((s, i) => {
                if (isObj(s)) {
                    const name = toStr(pick(s, 'name', 'label', 'title', 'series')) ?? `Series ${i + 1}`;
                    series.push({ name, values: toNumArr(pick(s, 'values', 'data', 'y', 'value'), warnings, `${where} series "${name}"`) });
                } else if (Array.isArray(s)) {
                    series.push({ name: `Series ${i + 1}`, values: toNumArr(s, warnings, where) });
                }
            });
        }
    } else if (isObj(rawSeries)) {
        for (const [name, vals] of Object.entries(rawSeries)) {
            if (name === 'labels' || name === 'categories') continue;
            series.push({ name, values: toNumArr(vals, warnings, `${where} series "${name}"`) });
        }
    } else if (typeof rawSeries === 'string') {
        series.push({ name: 'Series 1', values: toNumArr(rawSeries, warnings, where) });
    }

    const usable = series.filter((s) => s.values.length > 0);
    if (!usable.length) {
        warnings.push(`${where}: no numeric data, chart skipped`);
        return undefined;
    }
    const n = Math.max(labels.length, ...usable.map((s) => s.values.length));
    while (labels.length < n) labels.push(String(labels.length + 1));
    for (const s of usable) while (s.values.length < n) s.values.push(0);
    const out: ChartSpec = { type, labels, series: usable };
    const title = toStr(pick(o, 'title', 'name'));
    const yLabel = toStr(pick(o, 'yLabel', 'yAxis', 'yAxisLabel', 'unit'));
    if (title) out.title = title;
    if (yLabel) out.yLabel = yLabel;
    return out;
}

export function normDiagram(v: unknown, warnings: string[] = []): DiagramSpec | undefined {
    if (!isObj(v)) return undefined;
    const o = Array.isArray(v.nodes) ? v : wrapper(v, 'diagram', 'spec');
    const rawNodes: unknown[] = Array.isArray(o.nodes) ? o.nodes : isObj(o.nodes) ? Object.entries(o.nodes).map(([id, label]) => ({ id, label })) : [];
    const nodes: { id: string; label: string }[] = [];
    const seen = new Set<string>();
    rawNodes.forEach((n, i) => {
        let id: string | undefined, label: string | undefined;
        if (isObj(n)) {
            id = toStr(pick(n, 'id', 'key', 'name', 'label'));
            label = toStr(pick(n, 'label', 'name', 'title', 'text', 'id'));
        } else {
            id = label = toStr(n);
        }
        id = id ?? `n${i + 1}`;
        if (seen.has(id)) return;
        seen.add(id);
        nodes.push({ id, label: label ?? id });
    });
    const edges: DiagramSpec['edges'] = [];
    const rawEdges: unknown[] = Array.isArray(o.edges) ? o.edges : Array.isArray(o.links) ? o.links : Array.isArray(o.connections) ? o.connections : [];
    for (const e of rawEdges) {
        let from: string | undefined, to: string | undefined, label: string | undefined;
        if (Array.isArray(e)) {
            from = toStr(e[0]);
            to = toStr(e[1]);
            label = toStr(e[2]);
        } else if (isObj(e)) {
            from = toStr(pick(e, 'from', 'source', 'src', 'start'));
            to = toStr(pick(e, 'to', 'target', 'dst', 'end'));
            label = toStr(pick(e, 'label', 'text', 'name'));
        }
        if (!from || !to) {
            warnings.push('diagram: edge without from/to ignored');
            continue;
        }
        for (const id of [from, to]) {
            if (!seen.has(id)) {
                seen.add(id);
                nodes.push({ id, label: id });
            }
        }
        edges.push(label ? { from, to, label } : { from, to });
    }
    if (!nodes.length) {
        warnings.push('diagram: no nodes');
        return undefined;
    }
    const dir = String(pick(o, 'direction', 'dir', 'orientation') ?? 'LR').toUpperCase();
    const out: DiagramSpec = { kind: 'diagram', nodes, edges, direction: /^(TB|TD|BT|VERTICAL|DOWN)/.test(dir) ? 'TB' : 'LR' };
    const title = toStr(pick(o, 'title', 'name'));
    if (title) out.title = title;
    return out;
}

export function normTable(v: unknown, warnings: string[] = [], where = 'table'): TableSpec | undefined {
    let cols: string[] = [];
    let rawRows: unknown[] = [];
    if (Array.isArray(v)) {
        if (v.length && v.every(isObj)) {
            cols = [];
            for (const r of v as Obj[]) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
            rawRows = v;
        } else if (v.length && v.every(Array.isArray)) {
            cols = (v[0] as unknown[]).map((c) => toStr(c) ?? '');
            rawRows = v.slice(1);
        } else return undefined;
    } else if (isObj(v)) {
        const o = Array.isArray(v.rows) || Array.isArray(v.columns) || Array.isArray(v.headers) || Array.isArray(v.data) ? v : wrapper(v, 'table');
        const c = pick(o, 'columns', 'headers', 'header', 'cols');
        if (Array.isArray(c)) cols = c.map((x) => (isObj(x) ? toStr(pick(x, 'header', 'name', 'title', 'label', 'key')) ?? '' : toStr(x) ?? ''));
        else if (typeof c === 'string') cols = c.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
        const r = pick(o, 'rows', 'data', 'body', 'values');
        if (Array.isArray(r)) rawRows = r;
        else if (typeof r === 'string') rawRows = r.split(/\r?\n/).filter(Boolean).map((l) => l.split(/\t|\s*\|\s*/).map((s) => s.trim()));
        if (!cols.length && rawRows.length && rawRows.every(isObj)) {
            for (const row of rawRows as Obj[]) for (const k of Object.keys(row)) if (!cols.includes(k)) cols.push(k);
        }
    } else return undefined;

    const keysForObjRows = Array.isArray(v) || !isObj(v) ? cols : cols;
    const rows: (string | number)[][] = rawRows.map((r) => {
        if (Array.isArray(r)) return r.map(cell);
        if (isObj(r)) return keysForObjRows.map((k) => cell(r[k] ?? r[k.toLowerCase()]));
        return [cell(r)];
    });
    const width = Math.max(cols.length, ...rows.map((r) => r.length), 0);
    if (width === 0) {
        warnings.push(`${where}: empty, skipped`);
        return undefined;
    }
    while (cols.length < width) cols.push(`Column ${cols.length + 1}`);
    cols = cols.map((c, i) => c || `Column ${i + 1}`);
    for (const r of rows) while (r.length < width) r.push('');
    return { columns: cols, rows };
}

function cell(v: unknown): string | number {
    if (typeof v === 'number') return Number.isFinite(v) ? v : '';
    if (typeof v === 'string') return cleanText(v);
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (Array.isArray(v)) return v.map(cell).join(', ');
    return toStr(v) ?? JSON.stringify(v);
}

export function normQuote(v: unknown): string | undefined {
    if (isObj(v)) {
        const t = toStr(pick(v, 'text', 'quote', 'content'));
        const a = toStr(pick(v, 'author', 'by', 'source', 'attribution'));
        return t ? (a ? `${t} — ${a}` : t) : undefined;
    }
    return toStr(v);
}

function clampLevel(v: unknown): 1 | 2 | 3 {
    const n = Math.round(toNum(v) ?? 1);
    return (n <= 1 ? 1 : n >= 3 ? 3 : 2) as 1 | 2 | 3;
}

export function normSection(v: unknown, warnings: string[], idx = 0): Section[] {
    if (typeof v === 'string') {
        const t = toStr(v);
        return t ? [{ paragraphs: toParas(t) }] : [];
    }
    if (!isObj(v)) return [];
    const sec: Section = {};
    const heading = toStr(pick(v, 'heading', 'title', 'name', 'header', 'section'));
    if (heading) sec.heading = heading;
    if (heading) sec.level = clampLevel(pick(v, 'level', 'depth'));
    const paras = toParas(pick(v, 'paragraphs', 'paragraph', 'text', 'body', 'content', 'description', 'summary'));
    if (paras.length) sec.paragraphs = paras;
    const bullets = toStrArr(pick(v, 'bullets', 'bullet', 'items', 'points', 'list', 'keyPoints'));
    if (bullets.length) sec.bullets = bullets;
    const numbered = toStrArr(pick(v, 'numbered', 'steps', 'numberedList', 'ordered'));
    if (numbered.length) sec.numbered = numbered;
    const tv = pick(v, 'table');
    if (tv !== undefined) {
        const t = normTable(tv, warnings, `section ${idx + 1} table`);
        if (t) sec.table = t;
    }
    const cv = pick(v, 'chart');
    if (cv !== undefined) {
        const c = normChart(cv, warnings, `section ${idx + 1} chart`);
        if (c) sec.chart = c;
    }
    const q = normQuote(pick(v, 'quote', 'callout'));
    if (q) sec.quote = q;
    const out: Section[] = [sec];
    const subs = pick(v, 'subsections', 'sections', 'children');
    if (Array.isArray(subs)) {
        const base = sec.level ?? 1;
        for (const s of subs) {
            for (const ss of normSection(s, warnings, idx)) {
                if (ss.heading) ss.level = Math.min(3, Math.max(ss.level ?? 1, base + 1)) as 1 | 2 | 3;
                out.push(ss);
            }
        }
    }
    const empty = !sec.heading && !sec.paragraphs && !sec.bullets && !sec.numbered && !sec.table && !sec.chart && !sec.quote;
    return empty ? out.slice(1) : out;
}

function unwrapSpec(v: Obj, ...keys: string[]): Obj {
    const keysSet = ['title', 'sections', 'slides', 'sheets', 'columns', 'rows', 'nodes', 'series', 'labels'];
    if (keysSet.some((k) => v[k] !== undefined)) return v;
    for (const k of keys) if (isObj(v[k])) return v[k];
    return v;
}

export function normDoc(input: unknown, warnings: string[] = [], fallbackTitle?: string): DocSpec {
    if (typeof input === 'string') return docSpecFromMarkdown(input, fallbackTitle);
    if (!isObj(input)) throw new Error('Document spec must be an object');
    const v = unwrapSpec(input, 'spec', 'document', 'doc', 'report');
    let title = toStr(pick(v, 'title', 'name', 'heading'));
    const sections: Section[] = [];
    let secs = pick(v, 'sections', 'chapters', 'parts');
    if (isObj(secs)) secs = Object.entries(secs).map(([k, val]) => (isObj(val) ? { heading: k, ...val } : { heading: k, paragraphs: val }));
    if (typeof secs === 'string') {
        const md = docSpecFromMarkdown(secs, title);
        sections.push(...md.sections);
    } else if (Array.isArray(secs)) {
        secs.forEach((s, i) => sections.push(...normSection(s, warnings, i)));
    }
    const mdText = typeof pick(v, 'markdown', 'md') === 'string' ? pick(v, 'markdown', 'md') : undefined;
    if (mdText) {
        const md = docSpecFromMarkdown(mdText, title);
        if (!title && md.title && md.title !== 'Untitled Document') title = md.title;
        sections.push(...md.sections);
    }
    if (!sections.length) {
        // The object itself may be a single section (paragraphs/bullets/... at top level).
        const bodyKeys = { ...v };
        delete bodyKeys.title;
        delete bodyKeys.name;
        const self = normSection(bodyKeys, warnings, 0).filter((s) => !s.heading || s.paragraphs || s.bullets || s.numbered || s.table || s.chart || s.quote);
        sections.push(...self);
    }
    if (!title) {
        warnings.push('missing title, used a default');
        title = fallbackTitle ?? 'Untitled Document';
    }
    if (!sections.length) warnings.push('document has no sections');
    const doc: DocSpec = { title, sections };
    const subtitle = toStr(pick(v, 'subtitle', 'tagline'));
    const author = toStr(pick(v, 'author', 'authors', 'by', 'preparedBy'));
    const date = toStr(pick(v, 'date', 'createdAt'));
    const summary = toParas(pick(v, 'summary', 'abstract', 'executiveSummary', 'overview', 'tldr')).join('\n\n');
    if (subtitle) doc.subtitle = subtitle;
    if (author) doc.author = author;
    if (date) doc.date = date;
    if (summary) doc.summary = summary;
    return doc;
}

const LAYOUTS: Record<string, SlideLayout> = {
    title: 'title', cover: 'title', titleslide: 'title',
    section: 'section', divider: 'section', sectionheader: 'section',
    bullets: 'bullets', bullet: 'bullets', content: 'bullets', list: 'bullets', text: 'bullets',
    twocolumn: 'two-column', twocol: 'two-column', columns: 'two-column', comparison: 'two-column', split: 'two-column',
    table: 'table', chart: 'chart', graph: 'chart', quote: 'quote',
};

export function normSlide(v: unknown, idx: number, warnings: string[]): Slide | undefined {
    if (typeof v === 'string') {
        const t = toStr(v);
        return t ? { title: t } : undefined;
    }
    if (!isObj(v)) return undefined;
    const title = toStr(pick(v, 'title', 'heading', 'name', 'header')) ?? (warnings.push(`slide ${idx + 1}: missing title`), `Slide ${idx + 1}`);
    const s: Slide = { title };
    const subtitle = toStr(pick(v, 'subtitle', 'subheading', 'tagline'));
    if (subtitle) s.subtitle = subtitle;
    const lay = String(pick(v, 'layout', 'type') ?? '').toLowerCase().replace(/[\s_-]/g, '');
    if (LAYOUTS[lay]) s.layout = LAYOUTS[lay];
    const bullets = toStrArr(pick(v, 'bullets', 'points', 'items', 'content', 'body', 'text', 'list'));
    if (bullets.length) s.bullets = bullets;
    const left = toStrArr(pick(v, 'left', 'leftColumn', 'leftBullets', 'column1'));
    const right = toStrArr(pick(v, 'right', 'rightColumn', 'rightBullets', 'column2'));
    if (left.length) s.left = left;
    if (right.length) s.right = right;
    const lt = toStr(pick(v, 'leftTitle', 'leftHeading'));
    const rt = toStr(pick(v, 'rightTitle', 'rightHeading'));
    if (lt) s.leftTitle = lt;
    if (rt) s.rightTitle = rt;
    const tv = pick(v, 'table');
    if (tv !== undefined) {
        const t = normTable(tv, warnings, `slide ${idx + 1} table`);
        if (t) s.table = t;
    }
    const cv = pick(v, 'chart');
    if (cv !== undefined) {
        const c = normChart(cv, warnings, `slide ${idx + 1} chart`);
        if (c) s.chart = c;
    }
    const q = normQuote(pick(v, 'quote'));
    if (q) s.quote = q;
    const notes = toStr(pick(v, 'notes', 'speakerNotes', 'speaker_notes', 'note'));
    if (notes) s.notes = notes;
    return s;
}

export function normDeck(input: unknown, warnings: string[] = [], fallbackTitle?: string): DeckSpec {
    if (typeof input === 'string') return deckSpecFromMarkdown(input, fallbackTitle);
    if (!isObj(input)) throw new Error('Deck spec must be an object');
    const v = unwrapSpec(input, 'spec', 'deck', 'presentation');
    let title = toStr(pick(v, 'title', 'name'));
    let raw = pick(v, 'slides', 'sections', 'pages');
    if (typeof raw === 'string') raw = deckSpecFromMarkdown(raw, title).slides;
    if (isObj(raw)) raw = [raw];
    const slides: Slide[] = [];
    (Array.isArray(raw) ? raw : []).forEach((s, i) => {
        const sl = normSlide(s, i, warnings);
        if (sl) slides.push(sl);
    });
    if (!title) {
        title = slides[0]?.layout === 'title' ? slides[0].title : fallbackTitle ?? 'Untitled Presentation';
        warnings.push('missing deck title, used a default');
    }
    if (!slides.length) warnings.push('deck has no slides');
    const deck: DeckSpec = { title, slides };
    const subtitle = toStr(pick(v, 'subtitle', 'tagline'));
    const author = toStr(pick(v, 'author', 'presenter', 'by'));
    if (subtitle) deck.subtitle = subtitle;
    if (author) deck.author = author;
    return deck;
}

const FORMATS: Record<string, ColumnFormat> = {
    text: 'text', string: 'text', number: 'number', numeric: 'number', integer: 'number', int: 'number', float: 'number', decimal: 'number',
    currency: 'currency', money: 'currency', usd: 'currency', dollar: 'currency', percent: 'percent', percentage: 'percent', pct: 'percent',
    date: 'date', datetime: 'date',
};

export function normSheet(v: unknown, idx: number, warnings: string[]): SheetSpec | undefined {
    if (!isObj(v) && !Array.isArray(v)) return undefined;
    const o: Obj = Array.isArray(v) ? { rows: v } : v;
    const name = toStr(pick(o, 'name', 'title', 'sheet', 'sheetName')) ?? `Sheet${idx + 1}`;
    const tbl = normTable(Array.isArray(v) ? v : { columns: pick(o, 'columns', 'headers', 'header'), rows: pick(o, 'rows', 'data') }, warnings, `sheet "${name}"`);
    if (!tbl) {
        warnings.push(`sheet "${name}": no data`);
        return { name, columns: ['Column 1'], rows: [] };
    }
    const rawCols = pick(o, 'columns', 'headers', 'header');
    const columns: SheetSpec['columns'] = tbl.columns.map((c, i) => {
        const rc = Array.isArray(rawCols) ? rawCols[i] : undefined;
        if (isObj(rc)) {
            const w = toNum(pick(rc, 'width', 'w'));
            const f = FORMATS[String(pick(rc, 'format', 'type', 'numFmt') ?? '').toLowerCase()];
            const col: { header: string; width?: number; format?: ColumnFormat } = { header: c };
            if (w) col.width = w;
            if (f) col.format = f;
            return col;
        }
        return c;
    });
    const rows = tbl.rows.map((r) => r.map((x) => (x === '' ? null : x)));
    const t = pick(o, 'totals', 'total', 'totalRow');
    const sheet: SheetSpec = { name, columns, rows };
    if (t === true || (typeof t === 'string' && /^(true|yes|1|sum)$/i.test(t.trim())) || t === 1) sheet.totals = true;
    const cv = pick(o, 'chart');
    if (cv !== undefined) {
        const c = normChart(cv, warnings, `sheet "${name}" chart`);
        if (c) sheet.chart = c;
    }
    return sheet;
}

export function normWorkbook(input: unknown, warnings: string[] = []): WorkbookSpec {
    if (!isObj(input) && !Array.isArray(input)) throw new Error('Workbook spec must be an object');
    const v: Obj = Array.isArray(input) ? { rows: input } : unwrapSpec(input, 'spec', 'workbook');
    let raw = pick(v, 'sheets', 'worksheets', 'tabs');
    if (isObj(raw)) raw = Object.entries(raw).map(([name, s]) => (isObj(s) ? { name, ...s } : { name, rows: s }));
    const sheets: SheetSpec[] = [];
    if (Array.isArray(raw)) {
        raw.forEach((s, i) => {
            const sh = normSheet(s, i, warnings);
            if (sh) sheets.push(sh);
        });
    } else {
        const sh = normSheet(isObj(v.sheet) ? v.sheet : v, 0, warnings);
        if (sh) sheets.push(sh);
    }
    if (!sheets.length) {
        warnings.push('workbook has no sheets, created an empty one');
        sheets.push({ name: 'Sheet1', columns: ['Column 1'], rows: [] });
    }
    return { sheets };
}

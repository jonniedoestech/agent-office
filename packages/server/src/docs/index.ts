import { renderChartSvg, renderDiagramSvg, svgToPng } from './charts';
import { renderDocx } from './docx';
import { extractText } from './extract';
import { docSpecFromMarkdown, deckSpecFromMarkdown } from './markdown';
import { isObj, looksLikeChart, normChart, normDeck, normDiagram, normDoc, normTable, normWorkbook } from './normalize';
import { renderPdf } from './pdf';
import { renderPptx } from './pptx';
import { renderCsv, renderHtml, renderMarkdown } from './textformats';
import { fileExt, validateDocument } from './validate';
import { renderXlsx } from './xlsx';
import type { TableSpec } from './specs';

export type {
    ChartSpec, ColumnFormat, DeckSpec, DiagramSpec, DocSpec, Section, SheetSpec, Slide, SlideLayout, TableSpec, WorkbookSpec,
} from './specs';
export { THEME } from './theme';
export { renderChartSvg, renderDiagramSvg, docSpecFromMarkdown, deckSpecFromMarkdown, extractText, validateDocument };

export interface RenderResult {
    buffer: Buffer;
    warnings: string[];
}

function titleFromFileName(fileName: string): string {
    const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Untitled';
}

/** Accept objects, JSON strings (optionally fenced) or plain text. Anything else is unusable. */
function prepare(spec: unknown): unknown {
    if (typeof spec === 'string') {
        const t = spec.trim().replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/, '').trim();
        if (/^[[{]/.test(t)) {
            try {
                return JSON.parse(t);
            } catch {
                /* fall through to plain text */
            }
        }
        if (!t) throw new Error('Document spec is empty');
        return spec;
    }
    if (isObj(spec) || Array.isArray(spec)) return spec;
    throw new Error(`Document spec must be an object, got ${spec === null ? 'null' : typeof spec}`);
}

function parseCsvLine(line: string): string[] {
    const out: string[] = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) {
            if (ch === '"' && line[i + 1] === '"') {
                cur += '"';
                i++;
            } else if (ch === '"') q = false;
            else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') {
            out.push(cur.trim());
            cur = '';
        } else cur += ch;
    }
    out.push(cur.trim());
    return out;
}

function tableFromText(s: string): TableSpec {
    const md = docSpecFromMarkdown(s).sections.find((x) => x.table)?.table;
    if (md) return md;
    const lines = s.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    if (lines.length && lines.every((l) => l.includes(','))) {
        const t = normTable(lines.map(parseCsvLine));
        if (t) return t;
    }
    throw new Error('Text could not be interpreted as a table');
}

function asTable(v: unknown, warnings: string[]): TableSpec {
    if (typeof v === 'string') return tableFromText(v);
    if (isObj(v) && (Array.isArray(v.sheets) || isObj(v.sheets) || Array.isArray(v.worksheets))) {
        const sh = normWorkbook(v, warnings).sheets[0];
        return { columns: sh.columns.map((c) => (typeof c === 'string' ? c : c.header)), rows: sh.rows.map((r) => r.map((x) => x ?? '')) };
    }
    const t = normTable(v, warnings);
    if (!t) throw new Error('No tabular data found (expected columns and rows)');
    return t;
}

export async function renderDocument(fileName: string, spec: unknown): Promise<RenderResult> {
    const ext = fileExt(fileName);
    const warnings: string[] = [];
    const known = ['docx', 'pptx', 'xlsx', 'pdf', 'md', 'html', 'csv', 'png', 'svg'];
    if (!known.includes(ext)) throw new Error(`Unsupported document type ".${ext}" (supported: ${known.join(', ')})`);
    const fallbackTitle = titleFromFileName(fileName);
    const input = prepare(spec);
    const text = (s: string) => Buffer.from(s, 'utf8');

    switch (ext) {
        case 'docx':
            return { buffer: await renderDocx(normDoc(input, warnings, fallbackTitle), warnings), warnings };
        case 'pdf':
            return { buffer: await renderPdf(normDoc(input, warnings, fallbackTitle), warnings), warnings };
        case 'md':
            return { buffer: text(renderMarkdown(normDoc(input, warnings, fallbackTitle))), warnings };
        case 'html':
            return { buffer: text(renderHtml(normDoc(input, warnings, fallbackTitle))), warnings };
        case 'pptx':
            return { buffer: await renderPptx(normDeck(input, warnings, fallbackTitle), warnings), warnings };
        case 'xlsx': {
            if (typeof input === 'string') {
                const t = tableFromText(input);
                return { buffer: await renderXlsx({ sheets: [{ name: 'Sheet1', columns: t.columns, rows: t.rows }] }, warnings), warnings };
            }
            return { buffer: await renderXlsx(normWorkbook(input, warnings), warnings), warnings };
        }
        case 'csv': {
            const t = asTable(input, warnings);
            return { buffer: text(renderCsv(t.columns, t.rows)), warnings };
        }
        case 'png':
        case 'svg': {
            let svg: string;
            if (typeof input === 'string') {
                if (!/^\s*(<\?xml|<svg)/.test(input)) throw new Error('Chart/diagram spec must be an object');
                svg = input;
            } else if (isObj(input) && (input.kind === 'diagram' || Array.isArray(input.nodes) || (isObj(input.diagram) && Array.isArray(input.diagram.nodes)))) {
                const d = normDiagram(input, warnings);
                if (!d) throw new Error('Diagram has no nodes');
                svg = renderDiagramSvg(d);
            } else {
                const c = normChart(input, warnings);
                if (!c) throw new Error('Chart has no usable data (need labels and series)');
                svg = renderChartSvg(c);
            }
            return { buffer: ext === 'svg' ? text(svg) : svgToPng(svg), warnings };
        }
    }
    throw new Error(`Unsupported document type ".${ext}"`);
}

void looksLikeChart;

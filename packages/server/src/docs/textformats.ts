import type { ChartSpec, DocSpec, TableSpec } from './specs';
import { THEME } from './theme';
import { renderChartSvg } from './charts';
import { cleanText, esc, parseInline } from './util';

// ---------- Markdown ----------
const mdCell = (v: unknown) => cleanText(String(v ?? '')).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function mdTable(t: TableSpec): string {
    const head = `| ${t.columns.map(mdCell).join(' | ')} |`;
    const sep = `| ${t.columns.map(() => '---').join(' | ')} |`;
    const rows = t.rows.map((r) => `| ${t.columns.map((_, i) => mdCell(r[i])).join(' | ')} |`);
    return [head, sep, ...rows].join('\n');
}

function chartNote(c: ChartSpec): string {
    const lines = [`Chart: ${c.title ?? c.type + ' chart'} (${c.type}${c.yLabel ? ', ' + c.yLabel : ''})`];
    const table: TableSpec = {
        columns: ['', ...c.series.map((s) => s.name)],
        rows: c.labels.map((l, i) => [l, ...c.series.map((s) => s.values[i] ?? '')]),
    };
    return '```\n' + lines.join('\n') + '\n```\n\n' + mdTable(table);
}

export function renderMarkdown(d: DocSpec): string {
    const out: string[] = [`# ${d.title}`];
    if (d.subtitle) out.push(`*${d.subtitle}*`);
    const meta = [d.author && `**Author:** ${d.author}`, d.date && `**Date:** ${d.date}`].filter(Boolean).join('  \n');
    if (meta) out.push(meta);
    if (d.summary) out.push(`> **Summary**\n${d.summary.split(/\r?\n/).map((l) => `> ${l}`).join('\n')}`);
    for (const s of d.sections) {
        if (s.heading) out.push(`${'#'.repeat(Math.min(4, (s.level ?? 1) + 1))} ${s.heading}`);
        for (const p of s.paragraphs ?? []) out.push(p);
        if (s.bullets?.length) out.push(s.bullets.map((b) => `- ${b}`).join('\n'));
        if (s.numbered?.length) out.push(s.numbered.map((b, i) => `${i + 1}. ${b}`).join('\n'));
        if (s.table) out.push(mdTable(s.table));
        if (s.chart) out.push(chartNote(s.chart));
        if (s.quote) out.push(s.quote.split(/\r?\n/).map((l) => `> ${l}`).join('\n'));
    }
    return out.join('\n\n') + '\n';
}

// ---------- HTML ----------
function inlineHtml(text: string): string {
    return parseInline(text)
        .map((r) => (r.bold ? `<strong>${esc(r.text)}</strong>` : r.italic ? `<em>${esc(r.text)}</em>` : r.code ? `<code>${esc(r.text)}</code>` : esc(r.text)))
        .join('');
}

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:${THEME.light};color:${THEME.body};font-family:Calibri,"Segoe UI",Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6}
.page{max-width:880px;margin:32px auto;padding:48px 56px;background:#fff;border-radius:10px;box-shadow:0 2px 14px rgba(15,23,42,.08)}
header.doc{border-bottom:3px solid ${THEME.accent};padding-bottom:16px;margin-bottom:28px}
h1.title{margin:0 0 6px;color:${THEME.navy};font-size:2.2rem;line-height:1.2}
.subtitle{color:${THEME.accent};font-size:1.25rem;margin:0 0 6px}
.meta{color:${THEME.muted};font-size:.9rem}
h2{color:${THEME.navy};font-size:1.55rem;margin:2rem 0 .6rem}
h3{color:${THEME.accent};font-size:1.25rem;margin:1.6rem 0 .5rem}
h4{color:${THEME.teal};font-size:1.05rem;margin:1.3rem 0 .4rem}
p{margin:.6rem 0}
ul,ol{padding-left:1.5rem}li{margin:.3rem 0}
.summary{background:${THEME.light};border-left:5px solid ${THEME.accent};padding:14px 20px;border-radius:4px;margin:0 0 24px}
.summary h2{margin:0 0 .3rem;font-size:1.1rem}
blockquote{margin:1.2rem 0;padding:.4rem 1.2rem;border-left:4px solid ${THEME.teal};color:${THEME.muted};font-style:italic}
.table-wrap{overflow-x:auto;margin:1rem 0}
table{border-collapse:collapse;width:100%;font-size:.95rem}
th{background:${THEME.navy};color:#fff;text-align:left;padding:8px 12px;border:1px solid ${THEME.navy}}
td{padding:7px 12px;border:1px solid ${THEME.border}}
tbody tr:nth-child(even){background:${THEME.zebra}}
td.num,th.num{text-align:right}
figure{margin:1.2rem 0;text-align:center}figure svg{max-width:100%;height:auto}
code{background:${THEME.light};padding:1px 5px;border-radius:3px;font-family:Consolas,monospace;font-size:.92em}
@media (max-width:640px){.page{margin:0;padding:24px 18px;border-radius:0}h1.title{font-size:1.7rem}}
@media print{body{background:#fff}.page{box-shadow:none;margin:0;max-width:none}}
`;

export function htmlTable(t: TableSpec): string {
    const isNum = t.columns.map((_, i) => t.rows.length > 0 && t.rows.every((r) => r[i] === '' || typeof r[i] === 'number' || /^[-+($]?[\d,.]+%?\)?$/.test(String(r[i] ?? ''))));
    const th = t.columns.map((c, i) => `<th${isNum[i] ? ' class="num"' : ''}>${esc(c)}</th>`).join('');
    const body = t.rows.map((r) => `<tr>${t.columns.map((_, i) => `<td${isNum[i] ? ' class="num"' : ''}>${inlineHtml(String(r[i] ?? ''))}</td>`).join('')}</tr>`).join('\n');
    return `<div class="table-wrap"><table><thead><tr>${th}</tr></thead><tbody>\n${body}\n</tbody></table></div>`;
}

export function renderHtml(d: DocSpec): string {
    const parts: string[] = [];
    parts.push(`<header class="doc"><h1 class="title">${esc(d.title)}</h1>`);
    if (d.subtitle) parts.push(`<p class="subtitle">${inlineHtml(d.subtitle)}</p>`);
    const meta = [d.author, d.date].filter(Boolean).map((x) => esc(x)).join(' &middot; ');
    if (meta) parts.push(`<div class="meta">${meta}</div>`);
    parts.push('</header>');
    if (d.summary) parts.push(`<div class="summary"><h2>Summary</h2>${d.summary.split(/\n{2,}/).map((p) => `<p>${inlineHtml(p)}</p>`).join('')}</div>`);
    d.sections.forEach((s, si) => {
        if (s.heading) {
            const tag = s.level === 3 ? 'h4' : s.level === 2 ? 'h3' : 'h2';
            parts.push(`<${tag}>${esc(s.heading)}</${tag}>`);
        }
        for (const p of s.paragraphs ?? []) parts.push(`<p>${inlineHtml(p)}</p>`);
        if (s.bullets?.length) parts.push(`<ul>${s.bullets.map((b) => `<li>${inlineHtml(b)}</li>`).join('')}</ul>`);
        if (s.numbered?.length) parts.push(`<ol>${s.numbered.map((b) => `<li>${inlineHtml(b)}</li>`).join('')}</ol>`);
        if (s.table) parts.push(htmlTable(s.table));
        if (s.chart) parts.push(`<figure>${renderChartSvg(s.chart, 760, 440).replace(' xmlns="http://www.w3.org/2000/svg"', '')}</figure>`);
        if (s.quote) parts.push(`<blockquote>${inlineHtml(s.quote)}</blockquote>`);
        void si;
    });
    return (
        `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
        `<title>${esc(d.title)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n<div class="page">\n${parts.join('\n')}\n</div>\n</body>\n</html>\n`
    );
}

// ---------- CSV ----------
export function csvField(v: unknown): string {
    const s = v === null || v === undefined ? '' : cleanText(String(v));
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function renderCsv(columns: unknown[], rows: unknown[][]): string {
    const lines = [columns.map(csvField).join(','), ...rows.map((r) => r.map(csvField).join(','))];
    return '﻿' + lines.join('\r\n') + '\r\n';
}

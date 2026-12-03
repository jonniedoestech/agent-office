import ExcelJS from 'exceljs';
import type { ColumnFormat, SheetSpec, WorkbookSpec } from './specs';
import { THEME, hex } from './theme';
import { chartPng } from './charts';
import { safeSheetName, stripInline } from './util';
import { isCurrencyStr, isPercentStr, toNum } from './normalize';

const FMT: Record<Exclude<ColumnFormat, 'text'>, string> = {
    currency: '"$"#,##0.00',
    percent: '0.0%',
    number: '#,##0.##',
    date: 'yyyy-mm-dd',
};
const argb = (c: string) => 'FF' + hex(c);
const THIN = { style: 'thin' as const, color: { argb: argb(THEME.border) } };
const TEXT_HEADER = /(^|\b)(year|id|zip|postcode|phone|code|sku|version|quarter|q[1-4])(\b|$)/i;

function parseDate(v: unknown): Date | undefined {
    if (v instanceof Date) return v;
    if (typeof v !== 'string') return undefined;
    const s = v.trim();
    if (!/^\d{4}-\d{1,2}-\d{1,2}([T ].*)?$|^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s)) return undefined;
    const d = new Date(/^\d{4}-\d{1,2}-\d{1,2}$/.test(s) ? s + 'T00:00:00Z' : s);
    return Number.isNaN(d.getTime()) ? undefined : d;
}

function colName(i: number): string {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}

export async function renderXlsx(wbSpec: WorkbookSpec, warnings: string[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Agent Office';
    wb.created = new Date();
    const used = new Set<string>();

    wbSpec.sheets.forEach((sh: SheetSpec, si) => {
        let name = safeSheetName(sh.name || `Sheet${si + 1}`);
        let k = 2;
        const base = name;
        while (used.has(name.toLowerCase())) name = base.slice(0, 31 - String(k).length - 1) + ' ' + k++;
        used.add(name.toLowerCase());
        const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });

        const cols = sh.columns.map((c) => (typeof c === 'string' ? { header: c } : (c as { header: string; width?: number; format?: ColumnFormat })));
        const nCols = Math.max(cols.length, ...sh.rows.map((r) => r.length), 1);
        while (cols.length < nCols) cols.push({ header: `Column ${cols.length + 1}` });

        // decide column types
        const types: ColumnFormat[] = cols.map((c, ci) => {
            if (c.format) return c.format;
            const cells = sh.rows.map((r) => r[ci]).filter((v) => v !== null && v !== undefined && v !== '');
            if (!cells.length) return 'text';
            if (cells.every((v) => parseDate(v))) return 'date';
            if (TEXT_HEADER.test(c.header)) return 'text';
            const numeric = cells.filter((v) => toNum(v) !== undefined).length;
            if (numeric / cells.length < 0.8) return 'text';
            if (cells.filter(isPercentStr).length / cells.length >= 0.5) return 'percent';
            if (cells.filter(isCurrencyStr).length / cells.length >= 0.5) return 'currency';
            return 'number';
        });

        const data: (string | number | Date | null)[][] = sh.rows.map((r) =>
            Array.from({ length: nCols }, (_, ci) => {
                const v = r[ci];
                if (v === null || v === undefined || v === '') return null;
                const t = types[ci];
                if (t === 'text') return typeof v === 'string' ? stripInline(v) : v;
                if (t === 'date') return parseDate(v) ?? (typeof v === 'string' ? v : null);
                const n = toNum(v);
                if (n === undefined) return String(v);
                if (t === 'percent') return typeof v === 'string' && isPercentStr(v) ? n / 100 : Math.abs(n) > 1 ? n / 100 : n;
                return n;
            }),
        );
        // percent column: if some cells were >1 numerics they were divided above; keep consistent
        const header = ws.addRow(cols.map((c) => stripInline(c.header)));
        header.height = 22;
        header.eachCell((cell) => {
            cell.font = { name: THEME.fontOffice, bold: true, color: { argb: argb('#FFFFFF') }, size: 11 };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(THEME.navy) } };
            cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
            cell.border = { top: THIN, bottom: THIN, left: THIN, right: THIN };
        });
        data.forEach((r, ri) => {
            const row = ws.addRow(r);
            row.eachCell({ includeEmpty: true }, (cell, ci) => {
                const t = types[ci - 1];
                cell.font = { name: THEME.fontOffice, size: 11, color: { argb: argb(THEME.body) } };
                cell.border = { top: THIN, bottom: THIN, left: THIN, right: THIN };
                if (ri % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(THEME.zebra) } };
                if (t && t !== 'text') cell.numFmt = FMT[t];
                cell.alignment = { vertical: 'top', horizontal: t === 'text' ? 'left' : t === 'date' ? 'center' : 'right', wrapText: t === 'text' };
            });
        });

        const lastData = data.length + 1;
        let withTotals = false;
        if (sh.totals && data.length) {
            const tr = ws.addRow(cols.map((_, ci) => (ci === 0 ? 'Total' : null)));
            cols.forEach((_, ci) => {
                const t = types[ci];
                if (ci === 0 && (t === 'number' || t === 'currency')) {
                    // first column numeric: still label it, sum in place not possible
                }
                if (ci > 0 && (t === 'number' || t === 'currency')) {
                    const col = colName(ci);
                    const result = data.reduce((a, r) => a + (typeof r[ci] === 'number' ? (r[ci] as number) : 0), 0);
                    tr.getCell(ci + 1).value = { formula: `SUM(${col}2:${col}${lastData})`, result };
                }
            });
            tr.eachCell({ includeEmpty: true }, (cell, ci) => {
                const t = types[ci - 1];
                cell.font = { name: THEME.fontOffice, bold: true, size: 11, color: { argb: argb(THEME.navy) } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb('#E2E8F0') } };
                cell.border = { top: { style: 'medium', color: { argb: argb(THEME.navy) } }, bottom: THIN, left: THIN, right: THIN };
                if (t === 'number' || t === 'currency') cell.numFmt = FMT[t];
                cell.alignment = { horizontal: ci === 1 ? 'left' : 'right' };
            });
            withTotals = true;
        } else if (sh.totals) warnings.push(`sheet "${name}": totals requested but no data rows`);

        // widths
        cols.forEach((c, ci) => {
            let w: number;
            if (c.width && c.width > 0) w = c.width;
            else {
                const lens = data.map((r) => {
                    const v = r[ci];
                    if (v === null || v === undefined) return 0;
                    if (v instanceof Date) return 10;
                    if (typeof v === 'number') return (types[ci] === 'currency' ? 4 : 1) + (Math.abs(v) >= 1000 ? v.toFixed(2).length + 3 : String(v).length + 1);
                    return String(v).length;
                });
                w = Math.max(c.header.length + 3, ...lens) + 2;
            }
            ws.getColumn(ci + 1).width = Math.min(60, Math.max(10, w));
        });
        if (data.length || cols.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, withTotals ? lastData : lastData), column: nCols } };

        if (sh.chart) {
            try {
                const png = chartPng(sh.chart, 800, 480);
                const id = wb.addImage({ buffer: png as any, extension: 'png' });
                ws.addImage(id, { tl: { col: nCols + 1, row: 1 }, ext: { width: 640, height: 384 } });
            } catch (e) {
                warnings.push(`sheet "${name}": chart could not be rendered: ${(e as Error).message}`);
            }
        }
    });
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf as ArrayBuffer);
}

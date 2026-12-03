/** Our own SVG renderer for charts and diagrams (+ PNG via resvg). */
import { Resvg } from '@resvg/resvg-js';
import type { ChartSpec, DiagramSpec } from './specs';
import { THEME, paletteColor } from './theme';
import { esc, fmtNum, textWidth, truncate, wrapText } from './util';

const FONT = THEME.fontSvg;

function text(x: number, y: number, s: string, opts: { size?: number; fill?: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; italic?: boolean; rotate?: number } = {}): string {
    const { size = 12, fill = THEME.body, anchor = 'start', bold = false, italic = false, rotate } = opts;
    const tr = rotate !== undefined ? ` transform="rotate(${rotate} ${r(x)} ${r(y)})"` : '';
    return `<text x="${r(x)}" y="${r(y)}" font-family="${FONT}" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${bold ? ' font-weight="bold"' : ''}${italic ? ' font-style="italic"' : ''}${tr}>${esc(s)}</text>`;
}
const r = (n: number) => Math.round(n * 100) / 100;

// ---------- nice scale ----------
function niceNum(range: number, round: boolean): number {
    const exp = Math.floor(Math.log10(range));
    const f = range / Math.pow(10, exp);
    let nf: number;
    if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
    else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * Math.pow(10, exp);
}

export function niceScale(min: number, max: number, target = 5): { min: number; max: number; step: number; ticks: number[] } {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        min = 0;
        max = 1;
    }
    if (min === max) {
        if (min === 0) max = 1;
        else if (min > 0) min = 0;
        else max = 0;
    }
    const range = niceNum(max - min, false);
    const step = niceNum(range / (target - 1), true);
    const nmin = Math.floor(min / step + 1e-9) * step;
    const nmax = Math.ceil(max / step - 1e-9) * step;
    const ticks: number[] = [];
    for (let t = nmin; t <= nmax + step / 2; t += step) ticks.push(Number(t.toFixed(10)));
    return { min: nmin, max: nmax, step, ticks };
}

function fmtTick(n: number, step: number): string {
    const a = Math.abs(n);
    if (a >= 1e9) return fmtNum(n);
    if (a >= 1e6) return fmtNum(n);
    const dec = step < 1 ? Math.min(4, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
    return n.toLocaleString('en-US', { maximumFractionDigits: dec, minimumFractionDigits: 0 });
}

function frame(w: number, h: number, body: string, label?: string): string {
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"${label ? ` aria-label="${esc(label)}"` : ''}>` +
        `<rect width="${w}" height="${h}" fill="#FFFFFF"/>${body}</svg>`
    );
}

function legendRow(names: string[], cx: number, y: number, maxW: number): { svg: string; height: number } {
    const items = names.map((n, i) => ({ n: truncate(n, 24), i, w: 16 + textWidth(truncate(n, 24), 12) + 22 }));
    const rows: (typeof items)[] = [[]];
    let cur = 0;
    for (const it of items) {
        if (cur + it.w > maxW && rows[rows.length - 1].length) {
            rows.push([]);
            cur = 0;
        }
        rows[rows.length - 1].push(it);
        cur += it.w;
    }
    let svg = '';
    rows.forEach((row, ri) => {
        const total = row.reduce((a, b) => a + b.w, 0) - 22;
        let x = cx - total / 2;
        const yy = y + ri * 20;
        for (const it of row) {
            svg += `<rect x="${r(x)}" y="${yy - 10}" width="12" height="12" rx="2" fill="${paletteColor(it.i)}"/>`;
            svg += text(x + 17, yy, it.n, { size: 12, fill: THEME.body });
            x += it.w;
        }
    });
    return { svg, height: rows.length * 20 };
}

export function renderChartSvg(chart: ChartSpec, width = 800, height = 480): string {
    const W = Math.max(240, Math.round(width));
    const H = Math.max(160, Math.round(height));
    const series = (chart.series ?? []).filter((s) => s && Array.isArray(s.values));
    const labels = chart.labels ?? [];
    const n = Math.max(labels.length, ...series.map((s) => s.values.length), 0);
    if (!series.length || n === 0) {
        return frame(W, H, text(W / 2, H / 2, 'No data', { size: 18, fill: THEME.muted, anchor: 'middle' }), chart.title);
    }
    const cat = (i: number) => labels[i] ?? String(i + 1);
    let body = '';
    let top = 18;
    if (chart.title) {
        body += text(W / 2, 34, truncate(chart.title, Math.floor(W / 10)), { size: 20, fill: THEME.navy, anchor: 'middle', bold: true });
        top = 54;
    }

    if (chart.type === 'pie') {
        const s = series[0];
        const items = Array.from({ length: n }, (_, i) => ({ label: cat(i), v: Math.max(0, Number(s.values[i]) || 0), i })).filter((x) => x.v > 0);
        const total = items.reduce((a, b) => a + b.v, 0);
        if (!total) return frame(W, H, body + text(W / 2, H / 2, 'No data', { size: 18, fill: THEME.muted, anchor: 'middle' }), chart.title);
        const legendW = Math.min(260, W * 0.34);
        const areaW = W - legendW - 30;
        const cx = 20 + areaW / 2;
        const cy = top + (H - top - 16) / 2;
        const rad = Math.max(40, Math.min(areaW / 2 - 10, (H - top - 24) / 2));
        let a0 = -Math.PI / 2;
        for (const it of items) {
            const frac = it.v / total;
            const a1 = a0 + frac * Math.PI * 2;
            const col = paletteColor(it.i);
            if (items.length === 1) body += `<circle cx="${r(cx)}" cy="${r(cy)}" r="${r(rad)}" fill="${col}" stroke="#fff" stroke-width="2"/>`;
            else {
                const x0 = cx + rad * Math.cos(a0), y0 = cy + rad * Math.sin(a0);
                const x1 = cx + rad * Math.cos(a1), y1 = cy + rad * Math.sin(a1);
                body += `<path d="M${r(cx)},${r(cy)} L${r(x0)},${r(y0)} A${r(rad)},${r(rad)} 0 ${frac > 0.5 ? 1 : 0} 1 ${r(x1)},${r(y1)} Z" fill="${col}" stroke="#fff" stroke-width="2"/>`;
            }
            const mid = (a0 + a1) / 2;
            const pct = (frac * 100).toFixed(frac < 0.1 ? 1 : 0) + '%';
            if (frac >= 0.06) body += text(cx + rad * 0.64 * Math.cos(mid), cy + rad * 0.64 * Math.sin(mid) + 5, pct, { size: 14, fill: '#FFFFFF', anchor: 'middle', bold: true });
            else body += text(cx + (rad + 10) * Math.cos(mid), cy + (rad + 10) * Math.sin(mid) + 4, pct, { size: 12, fill: THEME.body, anchor: Math.cos(mid) >= 0 ? 'start' : 'end' });
            a0 = a1;
        }
        // legend, right side
        const lx = W - legendW;
        const rowH = 24;
        const maxRows = Math.max(1, Math.floor((H - top - 10) / rowH));
        const shown = items.slice(0, maxRows);
        const ly = Math.max(top + 10, cy - (shown.length * rowH) / 2);
        shown.forEach((it, k) => {
            const y = ly + k * rowH;
            const lab = truncate(`${it.label} (${((it.v / total) * 100).toFixed(1)}%)`, Math.floor((legendW - 24) / 7));
            body += `<rect x="${r(lx)}" y="${r(y)}" width="12" height="12" rx="2" fill="${paletteColor(it.i)}"/>`;
            body += text(lx + 18, y + 11, lab, { size: 13 });
        });
        return frame(W, H, body, chart.title);
    }

    // ---- bar / line ----
    const multi = series.length > 1;
    if (multi) {
        const lg = legendRow(series.map((s) => s.name), W / 2, top + 4, W - 60);
        body += lg.svg;
        top += lg.height + 12;
    }
    const all = series.flatMap((s) => s.values.map((v) => Number(v) || 0));
    let dmin = Math.min(...all), dmax = Math.max(...all);
    if (chart.type === 'bar') {
        dmin = Math.min(dmin, 0);
        dmax = Math.max(dmax, 0);
    } else if (dmin >= 0 && dmin <= dmax * 0.4) dmin = 0;
    const pad = chart.type === 'line' && dmax !== dmin ? (dmax - dmin) * 0.05 : 0;
    const sc = niceScale(dmin, dmax + pad, 6);
    const tickLabels = sc.ticks.map((t) => fmtTick(t, sc.step));
    const maxTickW = Math.max(...tickLabels.map((t) => textWidth(t, 12)));
    const left = 22 + (chart.yLabel ? 20 : 0) + maxTickW + 10;
    const right = 24;
    const plotW = W - left - right;

    // x label sizing
    const slot = plotW / n;
    const maxLab = Math.max(...Array.from({ length: n }, (_, i) => textWidth(cat(i), 12)));
    const rotate = maxLab > slot - 6;
    const labChars = rotate ? 22 : Math.max(4, Math.floor((slot - 6) / 6.5));
    const bottom = rotate ? 14 + Math.min(110, Math.max(...Array.from({ length: n }, (_, i) => textWidth(truncate(cat(i), labChars), 12))) * 0.72) + 10 : 36;
    const plotH = H - top - bottom;
    const y = (v: number) => top + plotH - ((v - sc.min) / (sc.max - sc.min)) * plotH;

    sc.ticks.forEach((t, i) => {
        const yy = y(t);
        body += `<line x1="${r(left)}" y1="${r(yy)}" x2="${r(left + plotW)}" y2="${r(yy)}" stroke="${t === 0 ? '#94A3B8' : '#E2E8F0'}" stroke-width="${t === 0 ? 1.4 : 1}"/>`;
        body += text(left - 8, yy + 4, tickLabels[i], { size: 12, fill: THEME.muted, anchor: 'end' });
    });
    if (chart.yLabel) body += text(18, top + plotH / 2, truncate(chart.yLabel, 40), { size: 12, fill: THEME.muted, anchor: 'middle', rotate: -90 });
    body += `<line x1="${r(left)}" y1="${r(top)}" x2="${r(left)}" y2="${r(top + plotH)}" stroke="#94A3B8" stroke-width="1"/>`;

    for (let i = 0; i < n; i++) {
        const cx = left + slot * (i + 0.5);
        const lab = truncate(cat(i), labChars);
        const by = top + plotH + 18;
        body += rotate ? text(cx + 4, by - 4, lab, { size: 12, fill: THEME.body, anchor: 'end', rotate: -35 }) : text(cx, by, lab, { size: 12, fill: THEME.body, anchor: 'middle' });
    }

    const showVals = n * series.length <= 14;
    if (chart.type === 'bar') {
        const groupW = Math.min(slot * 0.78, series.length * 70);
        const bw = groupW / series.length;
        series.forEach((s, si) => {
            for (let i = 0; i < n; i++) {
                const v = Number(s.values[i]) || 0;
                const x0 = left + slot * (i + 0.5) - groupW / 2 + si * bw;
                const y0 = y(0), y1 = y(v);
                const hh = Math.abs(y1 - y0);
                const bwi = Math.max(2, bw - (series.length > 1 ? 3 : 0));
                body += `<rect x="${r(x0 + (bw - bwi) / 2)}" y="${r(Math.min(y0, y1))}" width="${r(bwi)}" height="${r(Math.max(hh, 0.5))}" rx="2" fill="${paletteColor(si)}"/>`;
                if (showVals) body += text(x0 + bw / 2, v >= 0 ? y1 - 6 : y1 + 15, fmtNum(v), { size: 11, fill: THEME.muted, anchor: 'middle' });
            }
        });
    } else {
        series.forEach((s, si) => {
            const col = paletteColor(si);
            const pts = Array.from({ length: n }, (_, i) => [left + slot * (i + 0.5), y(Number(s.values[i]) || 0)] as const);
            body += `<polyline points="${pts.map((p) => `${r(p[0])},${r(p[1])}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
            pts.forEach((p, i) => {
                body += `<circle cx="${r(p[0])}" cy="${r(p[1])}" r="4.5" fill="${col}" stroke="#fff" stroke-width="1.5"/>`;
                if (showVals) body += text(p[0], p[1] - 10, fmtNum(Number(s.values[i]) || 0), { size: 11, fill: THEME.muted, anchor: 'middle' });
            });
        });
    }
    return frame(W, H, body, chart.title);
}

// ---------- diagram ----------
export function renderDiagramSvg(d: DiagramSpec): string {
    const dir = d.direction === 'TB' ? 'TB' : 'LR';
    const nodes = (d.nodes ?? []).filter((n) => n && n.id !== undefined);
    const ids = new Set(nodes.map((n) => String(n.id)));
    const edges = (d.edges ?? []).filter((e) => e && ids.has(String(e.from)) && ids.has(String(e.to)));
    if (!nodes.length) return frame(400, 120, text(200, 64, 'Empty diagram', { size: 16, fill: THEME.muted, anchor: 'middle' }), d.title);

    const index = new Map(nodes.map((n, i) => [String(n.id), i]));
    const N = nodes.length;
    // forward edges only (drop self loops and back edges found by DFS)
    const out: number[][] = nodes.map(() => []);
    for (const e of edges) {
        const a = index.get(String(e.from))!, b = index.get(String(e.to))!;
        if (a !== b) out[a].push(b);
    }
    const state = new Array<number>(N).fill(0);
    const back = new Set<string>();
    const dfs = (u: number) => {
        state[u] = 1;
        for (const v of out[u]) {
            if (state[v] === 1) back.add(`${u}>${v}`);
            else if (state[v] === 0) dfs(v);
        }
        state[u] = 2;
    };
    for (let i = 0; i < N; i++) if (state[i] === 0) dfs(i);
    const fwd: [number, number][] = [];
    out.forEach((vs, u) => vs.forEach((v) => !back.has(`${u}>${v}`) && fwd.push([u, v])));
    const rank = new Array<number>(N).fill(0);
    for (let pass = 0; pass < N; pass++) {
        let changed = false;
        for (const [u, v] of fwd) if (rank[v] < rank[u] + 1) { rank[v] = rank[u] + 1; changed = true; }
        if (!changed) break;
    }
    const maxRank = Math.max(...rank);
    const layers: number[][] = Array.from({ length: maxRank + 1 }, () => []);
    rank.forEach((rk, i) => layers[rk].push(i));
    // barycenter ordering, two sweeps
    const pos = new Array<number>(N).fill(0);
    layers.forEach((l) => l.forEach((n, k) => (pos[n] = k)));
    for (let sweep = 0; sweep < 2; sweep++) {
        for (let li = 1; li < layers.length; li++) {
            const bc = (n: number) => {
                const ps = fwd.filter(([, v]) => v === n).map(([u]) => pos[u]);
                return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : pos[n];
            };
            layers[li].sort((a, b) => bc(a) - bc(b));
            layers[li].forEach((n, k) => (pos[n] = k));
        }
    }

    // node sizes
    const size = nodes.map((n) => {
        const lines = wrapText(String(n.label ?? n.id), 22, 3);
        const w = Math.min(230, Math.max(120, Math.max(...lines.map((l) => textWidth(l, 14, true))) + 36));
        return { lines, w, h: Math.max(52, 24 + lines.length * 18) };
    });
    const hasEdgeLabels = edges.some((e) => e.label);
    const gapMain = hasEdgeLabels ? 120 : 84; // between ranks
    const gapCross = 34;
    const margin = 28;
    const titleH = d.title ? 40 : 0;
    const P: { x: number; y: number }[] = nodes.map(() => ({ x: 0, y: 0 }));

    if (dir === 'LR') {
        let x = margin;
        const colH = layers.map((l) => l.reduce((a, n) => a + size[n].h, 0) + gapCross * (l.length - 1));
        const maxH = Math.max(...colH);
        layers.forEach((l, li) => {
            const colW = Math.max(...l.map((n) => size[n].w));
            let y = margin + titleH + (maxH - colH[li]) / 2;
            for (const n of l) {
                P[n] = { x: x + (colW - size[n].w) / 2, y };
                y += size[n].h + gapCross;
            }
            x += colW + gapMain;
        });
    } else {
        let y = margin + titleH;
        const rowW = layers.map((l) => l.reduce((a, n) => a + size[n].w, 0) + gapCross * (l.length - 1));
        const maxW = Math.max(...rowW);
        layers.forEach((l, li) => {
            const rowH = Math.max(...l.map((n) => size[n].h));
            let x = margin + (maxW - rowW[li]) / 2;
            for (const n of l) {
                P[n] = { x, y: y + (rowH - size[n].h) / 2 };
                x += size[n].w + gapCross;
            }
            y += rowH + gapMain * 0.8;
        });
    }
    const hasBack = edges.some((e) => {
        const a = index.get(String(e.from))!, b = index.get(String(e.to))!;
        return a === b || back.has(`${a}>${b}`) || rank[a] === rank[b];
    });
    let maxX = Math.max(...nodes.map((_, i) => P[i].x + size[i].w));
    let maxY = Math.max(...nodes.map((_, i) => P[i].y + size[i].h));
    const nodesBottom = maxY;
    const extra = hasBack ? 56 : 0;
    maxX += margin + (dir === 'TB' ? extra : 0);
    maxY += margin + (dir === 'LR' ? extra : 0);
    const W = Math.max(Math.ceil(maxX), 360);
    const H = Math.max(Math.ceil(maxY), 160);

    let body = `<defs><marker id="arrow" viewBox="0 0 12 10" refX="11" refY="5" markerWidth="12" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L12,5 L0,10 z" fill="#64748B"/></marker></defs>`;
    if (d.title) body += text(W / 2, 34, d.title, { size: 20, fill: THEME.navy, anchor: 'middle', bold: true });

    let labels = '';
    for (const e of edges) {
        const a = index.get(String(e.from))!, b = index.get(String(e.to))!;
        const A = { ...P[a], ...size[a] }, B = { ...P[b], ...size[b] };
        let path: string;
        let mid: [number, number];
        const isBack = back.has(`${a}>${b}`) || (a !== b && rank[a] === rank[b]) || a === b;
        if (a === b) {
            const x = A.x + A.w - 24, y = A.y;
            path = `M${r(x)},${r(y)} C${r(x)},${r(y - 40)} ${r(x + 44)},${r(y - 40)} ${r(x + 40)},${r(y + 6)}`;
            mid = [x + 22, y - 30];
        } else if (isBack) {
            if (dir === 'LR') {
                const x1 = A.x + A.w / 2, y1 = A.y + A.h, x2 = B.x + B.w / 2, y2 = B.y + B.h;
                const yb = nodesBottom + 44;
                path = `M${r(x1)},${r(y1)} C${r(x1)},${r(yb)} ${r(x2)},${r(yb)} ${r(x2)},${r(y2)}`;
                mid = [(x1 + x2) / 2, 0.75 * yb + (y1 + y2) / 8];
            } else {
                const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x + B.w, y2 = B.y + B.h / 2;
                const dx = Math.max(x1, x2) + 46 - Math.min(x1, x2);
                path = `M${r(x1)},${r(y1)} C${r(x1 + dx * 0.9)},${r(y1)} ${r(x2 + dx * 0.9)},${r(y2)} ${r(x2)},${r(y2)}`;
                mid = [(x1 + x2) / 2 + dx * 0.675, (y1 + y2) / 2];
            }
        } else if (dir === 'LR') {
            const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x, y2 = B.y + B.h / 2;
            const dx = Math.max(30, (x2 - x1) / 2);
            path = `M${r(x1)},${r(y1)} C${r(x1 + dx)},${r(y1)} ${r(x2 - dx)},${r(y2)} ${r(x2)},${r(y2)}`;
            mid = [(x1 + x2) / 2, (y1 + y2) / 2];
        } else {
            const x1 = A.x + A.w / 2, y1 = A.y + A.h, x2 = B.x + B.w / 2, y2 = B.y;
            const dy = Math.max(24, (y2 - y1) / 2);
            path = `M${r(x1)},${r(y1)} C${r(x1)},${r(y1 + dy)} ${r(x2)},${r(y2 - dy)} ${r(x2)},${r(y2)}`;
            mid = [(x1 + x2) / 2, (y1 + y2) / 2];
        }
        body += `<path d="${path}" fill="none" stroke="#64748B" stroke-width="1.8" marker-end="url(#arrow)"/>`;
        if (e.label) {
            const lab = truncate(String(e.label), 28);
            const tw = textWidth(lab, 12) + 12;
            labels += `<rect x="${r(mid[0] - tw / 2)}" y="${r(mid[1] - 10)}" width="${r(tw)}" height="20" rx="4" fill="#FFFFFF" stroke="#E2E8F0"/>`;
            labels += text(mid[0], mid[1] + 4, lab, { size: 12, fill: THEME.muted, anchor: 'middle' });
        }
    }
    nodes.forEach((n, i) => {
        const { x, y } = P[i];
        const { w, h, lines } = size[i];
        const root = rank[i] === 0 && out[i].length > 0;
        body += `<rect x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="10" ry="10" fill="${root ? THEME.accent : THEME.light}" stroke="${root ? THEME.navy : THEME.accent}" stroke-width="1.5"/>`;
        const startY = y + h / 2 - ((lines.length - 1) * 18) / 2 + 5;
        lines.forEach((l, k) => {
            body += text(x + w / 2, startY + k * 18, l, { size: 14, fill: root ? '#FFFFFF' : THEME.navy, anchor: 'middle', bold: true });
        });
    });
    return frame(W, H, body + labels, d.title);
}

export function svgToPng(svg: string, minWidth = 0): Buffer {
    const m = svg.match(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/);
    const w = m ? parseFloat(m[1]) : 800;
    const target = Math.min(3200, Math.max(minWidth, Math.round(w * 2)));
    const resvg = new Resvg(svg, {
        font: { loadSystemFonts: true, defaultFontFamily: 'Arial' },
        fitTo: { mode: 'width', value: target },
    });
    return Buffer.from(resvg.render().asPng());
}

export function chartPng(chart: ChartSpec, width = 800, height = 480): Buffer {
    return svgToPng(renderChartSvg(chart, width, height));
}

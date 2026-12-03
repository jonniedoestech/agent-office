/** Small shared helpers: XML escaping, text measuring, inline markdown. */

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function cleanText(s: unknown): string {
    return String(s ?? '').replace(INVALID_XML, '');
}

export function esc(s: unknown): string {
    return cleanText(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function unescapeXml(s: string): string {
    return s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&amp;/g, '&');
}

/** Rough text width in px for Arial-like fonts. */
export function textWidth(s: string, size: number, bold = false): number {
    let w = 0;
    for (const ch of s) {
        if ('iljI.,:;!|\'`'.includes(ch)) w += 0.28;
        else if ('fFtr()[]-/ '.includes(ch)) w += 0.36;
        else if ('mwMW@%'.includes(ch)) w += 0.85;
        else if (ch >= 'A' && ch <= 'Z') w += 0.66;
        else if (ch.charCodeAt(0) > 0x2e80) w += 1;
        else w += 0.54;
    }
    return w * size * (bold ? 1.06 : 1);
}

export function truncate(s: string, maxChars: number): string {
    if (s.length <= maxChars) return s;
    return s.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
}

export function wrapText(s: string, maxChars: number, maxLines = 3): string[] {
    const words = s.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
        if (!cur) cur = w;
        else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
        else {
            lines.push(cur);
            cur = w;
        }
    }
    if (cur) lines.push(cur);
    if (lines.length === 0) return [''];
    if (lines.length > maxLines) {
        const keep = lines.slice(0, maxLines);
        keep[maxLines - 1] = truncate(lines.slice(maxLines - 1).join(' '), maxChars);
        return keep;
    }
    return lines.map((l) => (l.length > maxChars + 6 ? truncate(l, maxChars + 6) : l));
}

export interface InlineRun {
    text: string;
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
}

const INLINE_RE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*[^*\s][^*\n]*?\*|`[^`\n]+`)/g;

/** Parse **bold**, *italic* and `code` into runs. Everything else is plain text. */
export function parseInline(text: string): InlineRun[] {
    const out: InlineRun[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    INLINE_RE.lastIndex = 0;
    while ((m = INLINE_RE.exec(text))) {
        if (m.index > last) out.push({ text: text.slice(last, m.index) });
        const tok = m[0];
        if (tok.startsWith('**') || tok.startsWith('__')) out.push({ text: tok.slice(2, -2), bold: true });
        else if (tok.startsWith('`')) out.push({ text: tok.slice(1, -1), code: true });
        else out.push({ text: tok.slice(1, -1), italic: true });
        last = m.index + tok.length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out.length ? out : [{ text }];
}

export function stripInline(text: string): string {
    return parseInline(text)
        .map((r) => r.text)
        .join('');
}

/** Make text safe for the PDF standard (WinAnsi) Helvetica font. */
const WIN_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split(''));
export function pdfSafe(s: string): string {
    return cleanText(s)
        .replace(/→/g, '->')
        .replace(/←/g, '<-')
        .replace(/≤/g, '<=')
        .replace(/≥/g, '>=')
        .replace(/[−]/g, '-')
        .replace(/[   ]/g, ' ')
        .replace(/[✓✔]/g, 'v')
        .replace(/[●▪◦]/g, '•')
        .replace(/[​-‍﻿]/g, '')
        .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')
        .replace(/[^\n -~¡-ÿ]/g, (c) => (WIN_EXTRA.has(c) ? c : ''));
}

export function fmtNum(n: number): string {
    if (!Number.isFinite(n)) return '0';
    const a = Math.abs(n);
    if (a >= 1e9) return trimZ((n / 1e9).toFixed(2)) + 'B';
    if (a >= 1e6) return trimZ((n / 1e6).toFixed(2)) + 'M';
    return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function trimZ(s: string): string {
    return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

export function safeSheetName(s: string): string {
    const cleaned = cleanText(s).replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '');
    return (cleaned || 'Sheet').slice(0, 31);
}

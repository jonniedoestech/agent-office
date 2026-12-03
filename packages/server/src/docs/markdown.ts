/** Plain-markdown fallbacks: turn text into DocSpec / DeckSpec. */
import type { DeckSpec, DocSpec, Section, Slide, TableSpec } from './specs';
import { cleanText } from './util';

type Block =
    | { t: 'h'; level: number; text: string }
    | { t: 'p'; text: string }
    | { t: 'ul'; items: string[] }
    | { t: 'ol'; items: string[] }
    | { t: 'quote'; text: string }
    | { t: 'table'; table: TableSpec };

const splitRow = (line: string): string[] => {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
};
const isSep = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');

function parseBlocks(md: string): Block[] {
    const lines = cleanText(md).replace(/^﻿/, '').split(/\r?\n/);
    const blocks: Block[] = [];
    let para: string[] = [];
    const flush = () => {
        if (para.length) blocks.push({ t: 'p', text: para.join(' ').trim() });
        para = [];
    };
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
            flush();
            inFence = !inFence;
            continue;
        }
        if (inFence) {
            if (line.trim()) blocks.push({ t: 'p', text: line.trim() });
            continue;
        }
        if (!line.trim()) {
            flush();
            continue;
        }
        const h = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (h) {
            flush();
            blocks.push({ t: 'h', level: h[1].length, text: h[2] });
            continue;
        }
        const ul = line.match(/^\s*[-*+•]\s+(.*)$/);
        if (ul && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            flush();
            const last = blocks[blocks.length - 1];
            if (last && last.t === 'ul') last.items.push(ul[1].trim());
            else blocks.push({ t: 'ul', items: [ul[1].trim()] });
            continue;
        }
        const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (ol) {
            flush();
            const last = blocks[blocks.length - 1];
            if (last && last.t === 'ol') last.items.push(ol[1].trim());
            else blocks.push({ t: 'ol', items: [ol[1].trim()] });
            continue;
        }
        const q = line.match(/^\s*>\s?(.*)$/);
        if (q) {
            flush();
            const last = blocks[blocks.length - 1];
            if (last && last.t === 'quote') last.text += ' ' + q[1].trim();
            else blocks.push({ t: 'quote', text: q[1].trim() });
            continue;
        }
        if (line.trim().startsWith('|') && i + 1 < lines.length && isSep(lines[i + 1])) {
            flush();
            const columns = splitRow(line);
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) {
                const r = splitRow(lines[i]);
                while (r.length < columns.length) r.push('');
                rows.push(r.slice(0, Math.max(columns.length, r.length)));
                i++;
            }
            i--;
            blocks.push({ t: 'table', table: { columns, rows } });
            continue;
        }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
            flush();
            continue;
        }
        para.push(line.trim());
    }
    flush();
    return blocks;
}

export function docSpecFromMarkdown(md: string, title?: string): DocSpec {
    const blocks = parseBlocks(typeof md === 'string' ? md : String(md ?? ''));
    let docTitle = title?.trim() || '';
    let titleFromMd = false;
    const sections: Section[] = [];
    let cur: Section | null = null;
    let curOrder = -1;
    const ORDER = { p: 0, ul: 1, ol: 2, table: 3, quote: 4 } as const;
    let sawHeadingOrContent = false;

    const ensure = (kind: keyof typeof ORDER): Section => {
        if (!cur || ORDER[kind] < curOrder || (ORDER[kind] === curOrder && kind !== 'p')) {
            cur = {};
            sections.push(cur);
            curOrder = -1;
        }
        curOrder = Math.max(curOrder, ORDER[kind]);
        return cur;
    };

    for (const b of blocks) {
        if (b.t === 'h') {
            if (b.level === 1 && !sawHeadingOrContent && !titleFromMd) {
                docTitle = b.text;
                titleFromMd = true;
                sawHeadingOrContent = true;
                continue;
            }
            sawHeadingOrContent = true;
            const level = (b.level === 1 || b.level === 2 ? 1 : b.level === 3 ? 2 : 3) as 1 | 2 | 3;
            cur = { heading: b.text, level };
            sections.push(cur);
            curOrder = -1;
            continue;
        }
        sawHeadingOrContent = true;
        if (b.t === 'p') (ensure('p').paragraphs ??= []).push(b.text);
        else if (b.t === 'ul') ensure('ul').bullets = b.items;
        else if (b.t === 'ol') ensure('ol').numbered = b.items;
        else if (b.t === 'table') ensure('table').table = b.table;
        else if (b.t === 'quote') ensure('quote').quote = b.text;
    }
    if (!docTitle) docTitle = 'Untitled Document';
    return { title: docTitle, sections };
}

export function deckSpecFromMarkdown(md: string, title?: string): DeckSpec {
    const blocks = parseBlocks(typeof md === 'string' ? md : String(md ?? ''));
    let deckTitle = title?.trim() || '';
    let subtitle: string | undefined;
    const slides: Slide[] = [];
    let cur: Slide | null = null;
    let seenTitle = false;
    let loose: Block[] = [];

    const add = (s: Slide, b: Block) => {
        if (b.t === 'p') {
            const m = b.text.match(/^(?:speaker\s+)?notes?:\s*(.*)$/i);
            if (m) s.notes = (s.notes ? s.notes + ' ' : '') + m[1];
            else (s.bullets ??= []).push(b.text);
        } else if (b.t === 'ul' || b.t === 'ol') (s.bullets ??= []).push(...b.items);
        else if (b.t === 'quote') s.quote = b.text;
        else if (b.t === 'table') s.table = b.table;
        else if (b.t === 'h') (s.bullets ??= []).push(b.text);
    };

    for (const b of blocks) {
        if (b.t === 'h' && b.level === 1) {
            if (!seenTitle && slides.length === 0 && !cur) {
                deckTitle = b.text;
                seenTitle = true;
            } else {
                cur = { title: b.text, layout: 'section' };
                slides.push(cur);
            }
            continue;
        }
        if (b.t === 'h' && b.level === 2) {
            cur = { title: b.text };
            slides.push(cur);
            continue;
        }
        if (!cur) {
            if (seenTitle && !subtitle && b.t === 'p') subtitle = b.text;
            else loose.push(b);
            continue;
        }
        add(cur, b);
    }
    if (!slides.length && loose.length) {
        const s: Slide = { title: 'Overview' };
        for (const b of loose) add(s, b);
        slides.push(s);
        loose = [];
    }
    for (const s of slides) {
        if (s.layout === 'section' && (s.bullets || s.table || s.quote)) delete s.layout;
        if (s.quote && !s.bullets && !s.table) s.layout = 'quote';
    }
    const deck: DeckSpec = { title: deckTitle || 'Presentation', slides };
    if (subtitle) deck.subtitle = subtitle;
    return deck;
}

import fs from 'fs';
import path from 'path';
import {
    renderDocument, validateDocument, extractText, docSpecFromMarkdown, deckSpecFromMarkdown, renderChartSvg, renderDiagramSvg,
} from '../docs';

jest.setTimeout(60000);

const OUT = path.resolve(__dirname, '../../.test-files/docs');
beforeAll(() => fs.mkdirSync(OUT, { recursive: true }));

async function build(name: string, spec: unknown) {
    const { buffer, warnings } = await renderDocument(name, spec);
    fs.writeFileSync(path.join(OUT, name), buffer);
    const v = await validateDocument(name, buffer);
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    return { buffer, warnings, file: path.join(OUT, name) };
}

const barChart = {
    type: 'bar',
    title: 'Revenue by region ($M)',
    labels: ['North America', 'Europe', 'Asia Pacific', 'Latin America'],
    series: [
        { name: '2024', values: [120, 95, 80, 30] },
        { name: '2025', values: [140, 105, 110, 42] },
    ],
    yLabel: 'USD millions',
};

const reportSpec = {
    title: 'Global Widget Market Report 2025',
    subtitle: 'Size, growth and competitive landscape',
    author: 'Research Team',
    date: '2025-11-30',
    summary: 'The widget market grew **12%** in 2025, led by Asia Pacific.',
    sections: [
        {
            heading: 'Market overview',
            paragraphs: ['The global widget market reached $350M in 2025.', 'Growth is driven by *automation* demand.'],
            bullets: ['Asia Pacific grew fastest', 'Europe stable', 'Latin America emerging'],
        },
        {
            heading: 'Regional performance',
            level: 1,
            table: {
                columns: ['Region', '2024', '2025', 'Growth'],
                rows: [['North America', 120, 140, '16.7%'], ['Europe', 95, 105, '10.5%'], ['Asia Pacific', 80, 110, '37.5%']],
            },
            chart: barChart,
        },
        {
            heading: 'Outlook',
            level: 2,
            numbered: ['Expand in APAC', 'Defend share in NA', 'Invest in R&D'],
            quote: 'The best way to predict the future is to build it.',
        },
    ],
};

const deckSpec = {
    title: 'Widget Strategy 2026',
    subtitle: 'Board update',
    author: 'Strategy Team',
    slides: [
        { title: 'Agenda', bullets: ['Market', 'Performance', 'Plan'], notes: 'Keep it short.' },
        { title: 'Revenue by region', layout: 'chart', chart: barChart },
        { title: 'Regional table', table: { columns: ['Region', 'Revenue', 'Growth'], rows: [['NA', '$140M', '16.7%'], ['EU', '$105M', '10.5%'], ['APAC', '$110M', '37.5%']] } },
        { title: 'Strengths and risks', leftTitle: 'Strengths', left: ['Brand', 'Distribution'], rightTitle: 'Risks', right: ['FX exposure', 'Supply chain'] },
        { title: 'Voice of the customer', quote: 'These widgets changed how we work. - Customer, ACME' },
        {
            title: 'Twelve things we learned this year with a rather long slide title that keeps going',
            bullets: Array.from({ length: 12 }, (_, i) => `Learning number ${i + 1}: a reasonably descriptive bullet about what happened and why it matters`),
        },
        { title: 'Share of revenue', chart: { type: 'pie', labels: ['NA', 'EU', 'APAC'], series: [{ name: 'Share', values: [40, 30, 30] }] } },
        { title: 'Next steps', layout: 'section', subtitle: 'Execution plan' },
    ],
};

const workbookSpec = {
    sheets: [
        {
            name: 'Sales: Q1/Q2?',
            columns: [{ header: 'Product', width: 24 }, { header: 'Revenue', format: 'currency' }, { header: 'Margin', format: 'percent' }, { header: 'Units', format: 'number' }],
            rows: [['Widget A', 12000.5, 0.25, 300], ['Widget B', 8000, 0.31, 150], ['Widget C', 15500.75, 0.18, 410]],
            totals: true,
            chart: { type: 'bar', title: 'Revenue', labels: ['A', 'B', 'C'], series: [{ name: 'Revenue', values: [12000.5, 8000, 15500.75] }] },
        },
        {
            name: 'Costs',
            columns: ['Item', 'Cost', 'Share'],
            rows: [['Rent', '$1,200', '40%'], ['Salaries', '$1,500', '50%'], ['Misc', '$300', '10%']],
            totals: true,
        },
    ],
};

describe('document renderer: valid output for every type', () => {
    test('docx report', async () => {
        const r = await build('market-report.docx', reportSpec);
        expect(r.warnings).toEqual([]);
        const text = await extractText(r.file);
        expect(text).toContain('Global Widget Market Report 2025');
        expect(text).toContain('Regional performance');
        expect(text).toContain('North America\t'.trim());
    });

    test('pdf report', async () => {
        const r = await build('market-report.pdf', reportSpec);
        expect(r.buffer.subarray(0, 5).toString()).toBe('%PDF-');
        expect(await extractText(r.file)).toBeNull();
    });

    test('pptx deck', async () => {
        const r = await build('strategy-deck.pptx', deckSpec);
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(r.buffer);
        const slides = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
        // title + 7 content slides + 1 continuation for the 12 bullet slide + 0 (table fits)
        expect(slides.length).toBeGreaterThanOrEqual(9);
        expect(Object.keys(zip.files).some((f) => f.startsWith('ppt/charts/chart'))).toBe(true);
        expect(Object.keys(zip.files).some((f) => f.startsWith('ppt/notesSlides/'))).toBe(true);
    });

    test('xlsx workbook', async () => {
        const r = await build('sales.xlsx', workbookSpec);
        const ExcelJS = (await import('exceljs')).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(r.buffer as any);
        expect(wb.worksheets.map((w) => w.name)).toEqual(['Sales Q1 Q2', 'Costs']);
        const costs = wb.getWorksheet('Costs')!;
        expect(costs.getCell('B2').value).toBe(1200); // "$1,200" coerced
        expect(costs.getCell('C2').value).toBeCloseTo(0.4); // "40%" coerced
        const total = costs.getCell('B5').value as any;
        expect(total.formula).toBe('SUM(B2:B4)');
        expect(wb.getWorksheet('Sales Q1 Q2')!.getImages().length).toBe(1);
    });

    test('md, html, csv', async () => {
        const md = await build('market-report.md', reportSpec);
        const mdText = md.buffer.toString('utf8');
        expect(mdText).toContain('# Global Widget Market Report 2025');
        expect(mdText).toContain('| Region | 2024 | 2025 | Growth |');
        expect(mdText).toContain('Chart: Revenue by region');

        const html = await build('market-report.html', { ...reportSpec, title: 'A <b>&</b> B' });
        const h = html.buffer.toString('utf8');
        expect(h).toContain('<svg');
        expect(h).toContain('A &lt;b&gt;&amp;&lt;/b&gt; B');
        expect(h).not.toMatch(/<script|https?:\/\//);

        const csv = await build('table.csv', { columns: ['Name', 'Note'], rows: [['A, Inc', 'say "hi"'], ['B', 'line1\nline2']] });
        const raw = csv.buffer.toString('utf8');
        expect(raw.charCodeAt(0)).toBe(0xfeff);
        expect(raw).toBe('﻿Name,Note\r\n"A, Inc","say ""hi"""\r\nB,"line1\nline2"\r\n');
    });

    test('line chart PNG, pie SVG, diagram PNG', async () => {
        const line = await build('trend.png', {
            type: 'line', title: 'Monthly active users', labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
            series: [{ name: 'Web', values: [1200, 1500, 1700, 2100, 2600, 3100] }, { name: 'Mobile', values: [800, 1100, 1600, 2400, 3300, 4200] }],
        });
        expect(line.buffer.length).toBeGreaterThan(5000);

        const pie = await build('share.svg', { type: 'pie', title: 'Share <of> & market', labels: ['A', 'B', 'C & D'], series: [{ name: 's', values: [50, 30, 20] }] });
        const svg = pie.buffer.toString('utf8');
        expect(svg).toContain('50%');
        expect(svg).toContain('Share &lt;of&gt; &amp; market');

        await build('flow.png', {
            kind: 'diagram', title: 'Order pipeline', direction: 'LR',
            nodes: [{ id: 'a', label: 'Customer order' }, { id: 'b', label: 'Validate' }, { id: 'c', label: 'Pick & pack' }, { id: 'd', label: 'Ship' }, { id: 'e', label: 'Reject' }],
            edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', label: 'valid' }, { from: 'b', to: 'e', label: 'invalid' }, { from: 'c', to: 'd' }, { from: 'd', to: 'a', label: 'repeat' }],
        });
        const dsvg = renderDiagramSvg({ kind: 'diagram', nodes: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }], edges: [{ from: 'x', to: 'y' }], direction: 'TB' });
        expect(dsvg).toContain('marker-end');
        expect(renderChartSvg({ type: 'bar', labels: [], series: [] })).toContain('No data');
    });
});

describe('document renderer: lenient on messy input', () => {
    test('strings instead of arrays, numeric strings, missing titles', async () => {
        const doc = await build('messy.docx', {
            sections: [
                { heading: 'Intro', paragraphs: 'First para.\n\nSecond para.', bullets: '- one\n- two\n* three', numbered: '1. a\n2. b' },
                { title: 'Data', table: { headers: ['k', 'v'], data: [{ k: 'x', v: 1 }, { k: 'y', v: '2' }] }, chart: { labels: 'A, B, C', series: { Sales: '1, 2, 3' } } },
                { heading: 'Bad chart', chart: { labels: ['a'], series: [{ name: 'n', values: ['oops'] }] }, unknownKey: 123 },
            ],
        });
        expect(doc.warnings.join('|')).toMatch(/title/);
        for (const ext of ['pdf', 'md', 'html']) {
            const r = await build(`messy.${ext}`, { sections: [{ heading: 'H', bullets: 'a\nb' }] });
            expect(r.buffer.length).toBeGreaterThan(10);
        }

        await build('messy.pptx', { slides: [{ title: 'Only title' }, { bullets: 'a\nb\nc' }, 'Just a string slide', { title: 'T', table: [['a', 'b'], [1, 2]] }, { title: 'C', chart: { type: 'column', data: [{ label: 'x', value: '5' }, { label: 'y', value: '7' }] } }] });
        const x = await build('messy.xlsx', { columns: ['Year', 'Amount', 'Pct'], rows: [['2024', '1,000', '5%'], ['2025', '$2,500.50', '7.5%']], totals: 'yes' });
        const ExcelJS = (await import('exceljs')).default;
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(x.buffer as any);
        const ws = wb.worksheets[0];
        expect(ws.getCell('A2').value).toBe('2024'); // year-like header stays text
        expect(ws.getCell('B3').value).toBe(2500.5);
        expect(ws.getCell('C2').value).toBeCloseTo(0.05);

        const csv = await build('messy.csv', { sheets: [{ name: 'S', columns: ['a', 'b'], rows: [[1, 2]] }] });
        expect(csv.buffer.toString('utf8')).toContain('a,b\r\n1,2');
        await build('messy-wrapped.png', { chart: { type: 'pie', labels: ['x', 'y'], series: [{ name: 's', values: ['1', '3'] }] } });
        await build('messy-json.docx', JSON.stringify(reportSpec));
    });

    test('unusable input throws', async () => {
        await expect(renderDocument('a.docx', null)).rejects.toThrow();
        await expect(renderDocument('a.docx', 42)).rejects.toThrow();
        await expect(renderDocument('a.xyz', {})).rejects.toThrow(/Unsupported/);
        await expect(renderDocument('a.png', { nothing: true })).rejects.toThrow();
    });
});

describe('markdown fallbacks', () => {
    const md = [
        '# Quarterly Review',
        'Intro paragraph here.',
        '## Results',
        '- Revenue up',
        '- Costs flat',
        '1. First',
        '2. Second',
        '| Region | Sales |',
        '|---|---|',
        '| EU | 10 |',
        '| US | 20 |',
        '> Great quarter.',
        '### Details',
        'More text.',
        '## Plan',
        '* Hire',
        '* Ship',
    ].join('\n');

    test('docSpecFromMarkdown structure', () => {
        const d = docSpecFromMarkdown(md);
        expect(d.title).toBe('Quarterly Review');
        const results = d.sections.find((s) => s.heading === 'Results')!;
        expect(results.bullets).toEqual(['Revenue up', 'Costs flat']);
        expect(results.numbered).toEqual(['First', 'Second']);
        expect(results.table!.rows).toEqual([['EU', '10'], ['US', '20']]);
        expect(results.quote).toBe('Great quarter.');
        expect(d.sections.find((s) => s.heading === 'Details')!.level).toBe(2);
    });

    test('deckSpecFromMarkdown: each ## is a slide', () => {
        const deck = deckSpecFromMarkdown(md);
        expect(deck.title).toBe('Quarterly Review');
        expect(deck.slides.map((s) => s.title)).toEqual(['Results', 'Plan']);
    });

    test('plain text for docx and pptx renders valid files', async () => {
        await build('fallback.docx', md);
        await build('fallback.pptx', md);
        await build('fallback.pdf', md);
    });
});

describe('extractText round trip', () => {
    test('docx / pptx / xlsx text is recoverable', async () => {
        const d = await build('rt.docx', { title: 'Round & Trip <1>', sections: [{ heading: 'Alpha', paragraphs: ['Hello "world"'], bullets: ['bee', 'cee'] }] });
        const dt = (await extractText(d.file))!;
        expect(dt.split('\n')).toEqual(expect.arrayContaining(['Round & Trip <1>', 'Alpha', 'Hello "world"', 'bee', 'cee']));

        const p = await build('rt.pptx', { title: 'Deck R&T', slides: [{ title: 'First', bullets: ['x1', 'x2'] }, { title: 'Second', bullets: ['y1'] }] });
        const pt = (await extractText(p.file))!;
        expect(pt).toContain('Slide 1:');
        expect(pt).toContain('Deck R&T');
        expect(pt).toContain('Slide 3:');
        expect(pt).toContain('y1');

        const x = await build('rt.xlsx', { sheets: [{ name: 'Data', columns: ['n', 'v'], rows: [['a', 1], ['b', 2]] }] });
        const xt = (await extractText(x.file))!;
        expect(xt).toBe('Sheet: Data\nn\tv\na\t1\nb\t2');

        const pngPath = path.join(OUT, 'trend.png');
        if (fs.existsSync(pngPath)) expect(await extractText(pngPath)).toBeNull();
    });
});

describe('validateDocument rejects garbage', () => {
    const garbage = Buffer.from('this is not a document at all, just some text that is long enough');
    test.each(['a.docx', 'a.pptx', 'a.xlsx', 'a.pdf', 'a.png', 'a.svg', 'a.html'])('%s', async (name) => {
        const v = await validateDocument(name, garbage);
        expect(v.ok).toBe(false);
        expect(v.problems.length).toBeGreaterThan(0);
    });
    test('empty buffers and bad md/csv', async () => {
        expect((await validateDocument('a.md', Buffer.alloc(0))).ok).toBe(false);
        expect((await validateDocument('a.csv', Buffer.from([0xff, 0xfe, 0xfa]))).ok).toBe(false);
        expect((await validateDocument('a.docx', Buffer.alloc(0))).ok).toBe(false);
    });
});

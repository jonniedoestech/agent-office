export interface ChartSpec {
    type: 'bar' | 'line' | 'pie';
    title?: string;
    labels: string[];
    series: { name: string; values: number[] }[];
    yLabel?: string;
}

export interface DiagramSpec {
    kind: 'diagram';
    title?: string;
    nodes: { id: string; label: string }[];
    edges: { from: string; to: string; label?: string }[];
    direction?: 'LR' | 'TB';
}

export interface TableSpec {
    columns: string[];
    rows: (string | number)[][];
}

export interface Section {
    heading?: string;
    level?: 1 | 2 | 3;
    paragraphs?: string[];
    bullets?: string[];
    numbered?: string[];
    table?: TableSpec;
    chart?: ChartSpec;
    quote?: string;
}

export interface DocSpec {
    title: string;
    subtitle?: string;
    author?: string;
    date?: string;
    summary?: string;
    sections: Section[];
}

export type SlideLayout = 'title' | 'section' | 'bullets' | 'two-column' | 'table' | 'chart' | 'quote';

export interface Slide {
    title: string;
    subtitle?: string;
    layout?: SlideLayout;
    bullets?: string[];
    left?: string[];
    right?: string[];
    leftTitle?: string;
    rightTitle?: string;
    table?: TableSpec;
    chart?: ChartSpec;
    quote?: string;
    notes?: string;
}

export interface DeckSpec {
    title: string;
    subtitle?: string;
    author?: string;
    slides: Slide[];
}

export type ColumnFormat = 'text' | 'number' | 'currency' | 'percent' | 'date';

export interface SheetSpec {
    name: string;
    columns: (string | { header: string; width?: number; format?: ColumnFormat })[];
    rows: (string | number | null)[][];
    totals?: boolean;
    chart?: ChartSpec;
}

export interface WorkbookSpec {
    sheets: SheetSpec[];
}

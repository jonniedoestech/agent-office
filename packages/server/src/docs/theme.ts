export const THEME = {
    navy: '#1F3A5F',
    accent: '#2563EB',
    teal: '#0D9488',
    palette: ['#2563EB', '#0D9488', '#F59E0B', '#DC2626', '#7C3AED', '#64748B'],
    body: '#1E293B',
    muted: '#64748B',
    light: '#F1F5F9',
    border: '#CBD5E1',
    zebra: '#F8FAFC',
    white: '#FFFFFF',
    fontOffice: 'Calibri',
    fontPdf: 'Helvetica',
    fontSvg: 'Arial, Helvetica, sans-serif',
};

/** hex without the leading '#', as used by docx / pptxgenjs / exceljs (ARGB prefixed separately). */
export const hex = (c: string): string => c.replace('#', '').toUpperCase();
export const paletteHex = THEME.palette.map(hex);
export const paletteColor = (i: number): string => THEME.palette[i % THEME.palette.length];

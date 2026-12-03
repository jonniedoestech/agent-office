/**
 * Image helpers for the "Web Page Development" level (sharp).
 * Downloads images from a business's own website for a PRIVATE pitch preview,
 * processes them into web-ready assets, and generates placeholders.
 */
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';

export interface AssetRecord {
    /** Absolute path of the file on disk */
    file: string;
    /** Source URL (or 'generated' for placeholders) */
    source: string;
    origin: 'business-website' | 'generated-placeholder';
    licenseNote: string;
    flag?: string;
    width: number;
    height: number;
    role?: 'logo' | 'hero' | 'gallery';
    alt?: string;
}

export interface ImageCandidate {
    src: string;
    alt?: string;
    isLogo?: boolean;
}

const MAX_BYTES = 20 * 1024 * 1024;
const TYPE_EXT: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
};

export const BUSINESS_LICENSE_NOTE =
    "From the business's own website; used only in a private pitch preview. Confirm permission before any public use.";
export const BUSINESS_FLAG = 'copyright: confirm with owner';

async function readCapped(res: Response, cap: number): Promise<Buffer | null> {
    const len = Number(res.headers.get('content-length') || 0);
    if (len > cap) return null;
    if (!res.body) return null;
    const reader = res.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > cap) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
}

export async function downloadImages(
    cands: ImageCandidate[],
    destDir: string,
    max = 6,
): Promise<AssetRecord[]> {
    fs.mkdirSync(destDir, { recursive: true });
    const out: AssetRecord[] = [];
    const seen = new Set<string>();
    let n = 0;
    for (const c of cands) {
        if (out.length >= max) break;
        if (!c || typeof c.src !== 'string' || seen.has(c.src)) continue;
        seen.add(c.src);
        let url: URL;
        try {
            url = new URL(c.src);
        } catch {
            continue;
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
        try {
            const res = await fetch(url, {
                signal: AbortSignal.timeout(20000),
                redirect: 'follow',
                headers: { 'User-Agent': 'AgentOfficeBot/1.0 (+private preview)', Accept: 'image/*' },
            });
            if (!res.ok) continue;
            const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            const ext = TYPE_EXT[ct];
            if (!ext) continue;
            const buf = await readCapped(res, MAX_BYTES);
            if (!buf || buf.length === 0) continue;

            let width = 0;
            let height = 0;
            if (ext === 'svg') {
                if (!/<svg[\s>]/i.test(buf.subarray(0, 4096).toString('utf8'))) continue;
                try {
                    const m = await sharp(buf).metadata();
                    width = m.width || 0;
                    height = m.height || 0;
                } catch {
                    /* svg metadata is best-effort */
                }
            } else {
                try {
                    const m = await sharp(buf).metadata();
                    width = m.width || 0;
                    height = m.height || 0;
                } catch {
                    continue;
                }
                if (!width || !height) continue;
            }

            n++;
            const file = path.resolve(destDir, `source-${n}.${ext}`);
            fs.writeFileSync(file, buf);
            out.push({
                file,
                source: url.href,
                origin: 'business-website',
                licenseNote: BUSINESS_LICENSE_NOTE,
                flag: BUSINESS_FLAG,
                width,
                height,
                role: c.isLogo ? 'logo' : undefined,
                alt: c.alt,
            });
        } catch {
            continue; // timeout / network error: skip this image
        }
    }
    return out;
}

export async function processImages(records: AssetRecord[], outDir: string): Promise<AssetRecord[]> {
    fs.mkdirSync(outDir, { recursive: true });
    const results: AssetRecord[] = [];
    const carry = (r: AssetRecord, file: string, w: number, h: number, role: AssetRecord['role']): AssetRecord => ({
        file,
        source: r.source,
        origin: r.origin,
        licenseNote: r.licenseNote,
        flag: r.flag,
        width: w,
        height: h,
        role,
        alt: r.alt,
    });

    const logo = records.find((r) => r.role === 'logo');
    const others = records.filter((r) => r !== logo);
    const area = (r: AssetRecord) => r.width * r.height;
    const hero = [...others].sort((a, b) => area(b) - area(a))[0];

    if (logo) {
        try {
            const file = path.resolve(outDir, 'logo.png');
            const base = () => sharp(logo.file, { density: 192 }).rotate().resize({ width: 400, withoutEnlargement: true });
            const info = await base().png().toFile(file);
            await base().webp({ quality: 85 }).toFile(path.resolve(outDir, 'logo.webp'));
            results.push(carry(logo, file, info.width, info.height, 'logo'));
        } catch {
            /* skip unreadable logo */
        }
    }

    if (hero) {
        try {
            const file = path.resolve(outDir, 'hero.jpg');
            const base = () =>
                sharp(hero.file, { density: 192 })
                    .rotate()
                    .flatten({ background: '#ffffff' })
                    .resize(1600, 900, { fit: 'cover', position: sharp.strategy.attention });
            const info = await base().jpeg({ quality: 82, mozjpeg: true }).toFile(file);
            await base().webp({ quality: 82 }).toFile(path.resolve(outDir, 'hero.webp'));
            results.push(carry(hero, file, info.width, info.height, 'hero'));
        } catch {
            /* skip */
        }
    }

    const galleryPool = others.filter((r) => r !== hero);
    let g = 0;
    for (const r of galleryPool) {
        if (g >= 4) break;
        try {
            const idx = g + 1;
            const file = path.resolve(outDir, `gallery-${idx}.jpg`);
            const base = () =>
                sharp(r.file, { density: 192 })
                    .rotate()
                    .flatten({ background: '#ffffff' })
                    .resize(800, 600, { fit: 'cover', position: sharp.strategy.attention });
            const info = await base().jpeg({ quality: 82, mozjpeg: true }).toFile(file);
            await base().webp({ quality: 82 }).toFile(path.resolve(outDir, `gallery-${idx}.webp`));
            results.push(carry(r, file, info.width, info.height, 'gallery'));
            g++;
        } catch {
            continue;
        }
    }
    return results;
}

function escXml(s: string): string {
    return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
}

export function placeholderImage(
    label: string,
    w: number,
    h: number,
    outFile: string,
    palette: [string, string] = ['#e8eef7', '#c9d6ea'],
): AssetRecord {
    const width = Math.max(1, Math.round(w));
    const height = Math.max(1, Math.round(h));
    const text = escXml(`Photo placeholder — ${label}`);
    const fontSize = Math.max(12, Math.min(Math.round(width / 18), Math.round(height / 8), 48));
    const pillW = Math.min(width - 8, Math.round(text.length * fontSize * 0.58 + fontSize * 2));
    const pillH = Math.round(fontSize * 2.2);
    const svg =
        `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${text}">` +
        `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/></linearGradient>` +
        `<pattern id="p" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="24" height="2" fill="#ffffff" fill-opacity="0.35"/></pattern></defs>` +
        `<rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#p)"/>` +
        `<rect x="${Math.round((width - pillW) / 2)}" y="${Math.round((height - pillH) / 2)}" width="${pillW}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="#1f2937" fill-opacity="0.78"/>` +
        `<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="600" fill="#ffffff">${text}</text>` +
        `</svg>\n`;
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, svg, 'utf8');
    return {
        file: path.resolve(outFile),
        source: 'generated',
        origin: 'generated-placeholder',
        licenseNote: 'Generated placeholder (no copyright).',
        flag: "replace with the business's own photo",
        width,
        height,
    };
}

export interface EditOptions {
    width?: number;
    height?: number;
    /** e.g. '16:9' */
    aspect?: string;
    fit?: 'cover' | 'contain';
    brightness?: number;
    saturation?: number;
    format?: 'jpg' | 'png' | 'webp';
}

export async function editImage(src: string, dest: string, opts: EditOptions = {}): Promise<void> {
    const meta = await sharp(src).metadata();
    let width = opts.width;
    let height = opts.height;
    if (opts.aspect) {
        const m = /^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/.exec(opts.aspect.trim());
        if (!m) throw new Error(`Invalid aspect "${opts.aspect}" (expected e.g. 16:9)`);
        const ratio = parseFloat(m[1]) / parseFloat(m[2]);
        if (width && !height) height = Math.round(width / ratio);
        else if (height && !width) width = Math.round(height * ratio);
        else if (!width && !height) {
            const sw = meta.width || 1000;
            const sh = meta.height || 1000;
            if (sw / sh > ratio) {
                height = sh;
                width = Math.round(sh * ratio);
            } else {
                width = sw;
                height = Math.round(sw / ratio);
            }
        }
    }
    const fmt = opts.format || (/\.png$/i.test(dest) ? 'png' : /\.webp$/i.test(dest) ? 'webp' : 'jpg');
    let img = sharp(src).rotate();
    if (width || height) {
        const fit = opts.fit || 'cover';
        img = img.resize({
            width,
            height,
            fit,
            position: fit === 'cover' ? sharp.strategy.attention : undefined,
            background: fmt === 'png' ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 255, g: 255, b: 255, alpha: 1 },
        });
    }
    if (opts.brightness !== undefined || opts.saturation !== undefined) {
        img = img.modulate({ brightness: opts.brightness, saturation: opts.saturation });
    }
    if (fmt === 'jpg') img = img.flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true });
    else if (fmt === 'png') img = img.png();
    else img = img.webp({ quality: 82 });
    fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
    await img.toFile(dest);
}

import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import sharp from 'sharp';
import { downloadImages, processImages, placeholderImage, editImage } from '../levels/web/images';

jest.setTimeout(60000);

const OUT = path.resolve(__dirname, '../../.test-files/web/images');
let server: http.Server;
let base = '';

beforeAll(async () => {
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    const mk = (w: number, h: number, bg: string) => sharp({ create: { width: w, height: h, channels: 3, background: bg } });
    const jpg = await mk(2000, 1200, '#aa5533').jpeg().toBuffer();
    const jpg2 = await mk(1000, 1000, '#33aa55').jpeg().toBuffer();
    const jpg3 = await mk(900, 700, '#5533aa').jpeg().toBuffer();
    const logo = await sharp({ create: { width: 800, height: 400, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    server = http.createServer((req, res) => {
        const send = (type: string, body: Buffer | string) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
        switch (req.url) {
            case '/a.jpg': return send('image/jpeg', jpg);
            case '/b.jpg': return send('image/jpeg', jpg2);
            case '/c.jpg': return send('image/jpeg', jpg3);
            case '/logo.png': return send('image/png', logo);
            case '/note.txt': return send('text/plain', 'hello');
            case '/fake.png': return send('image/png', 'not really a png');
            case '/s.svg': return send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
            default: res.writeHead(404); res.end();
        }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
});

afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
});

describe('images', () => {
    it('downloads, filters and processes images', async () => {
        const recs = await downloadImages(
            [
                { src: `${base}/note.txt` },
                { src: `${base}/fake.png` },
                { src: 'ftp://example.com/x.jpg' },
                { src: `${base}/a.jpg`, alt: 'hero' },
                { src: `${base}/logo.png`, isLogo: true },
                { src: `${base}/b.jpg` },
                { src: `${base}/c.jpg` },
                { src: `${base}/s.svg` },
            ],
            path.join(OUT, 'src'),
        );
        expect(recs.map((r) => path.basename(r.file))).toEqual(['source-1.jpg', 'source-2.png', 'source-3.jpg', 'source-4.jpg', 'source-5.svg']);
        expect(recs[0].width).toBe(2000);
        expect(recs[0].origin).toBe('business-website');
        expect(recs[0].flag).toBe('copyright: confirm with owner');
        expect(recs[1].role).toBe('logo');

        const out = await processImages(recs, path.join(OUT, 'out'));
        const names = out.map((r) => path.basename(r.file));
        expect(names).toEqual(expect.arrayContaining(['logo.png', 'hero.jpg', 'gallery-1.jpg', 'gallery-2.jpg']));
        const dim = async (f: string) => { const m = await sharp(path.join(OUT, 'out', f)).metadata(); return [m.width, m.height, m.hasAlpha]; };
        expect((await dim('hero.jpg')).slice(0, 2)).toEqual([1600, 900]);
        expect((await dim('gallery-1.jpg')).slice(0, 2)).toEqual([800, 600]);
        expect(await dim('logo.png')).toEqual([400, 200, true]);
        for (const f of ['hero.webp', 'gallery-1.webp', 'logo.webp']) expect(fs.existsSync(path.join(OUT, 'out', f))).toBe(true);
        expect(out.find((r) => r.role === 'hero')!.source).toBe(`${base}/a.jpg`);
    });

    it('writes a placeholder svg', () => {
        const f = path.join(OUT, 'ph.svg');
        const rec = placeholderImage('Shopfront', 800, 600, f);
        expect(fs.readFileSync(f, 'utf8')).toContain('Photo placeholder');
        expect(rec.origin).toBe('generated-placeholder');
        expect(rec.licenseNote).toBe('Generated placeholder (no copyright).');
        expect(rec.flag).toContain('replace with');
    });

    it('edits images', async () => {
        const src = path.join(OUT, 'src', 'source-1.jpg');
        const dest = path.join(OUT, 'edit.webp');
        await editImage(src, dest, { width: 640, aspect: '16:9', brightness: 1.1, saturation: 0.8, format: 'webp' });
        const m = await sharp(dest).metadata();
        expect([m.format, m.width, m.height]).toEqual(['webp', 640, 360]);
        const d2 = path.join(OUT, 'edit.png');
        await editImage(src, d2, { width: 300, height: 300, fit: 'contain' });
        const m2 = await sharp(d2).metadata();
        expect([m2.format, m2.width, m2.height]).toEqual(['png', 300, 300]);
    });
});

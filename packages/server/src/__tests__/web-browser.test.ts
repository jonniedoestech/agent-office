import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import sharp from 'sharp';
import { auditSite, scoreAudit, qaSite, DEFAULT_AUDIT_RUBRIC, normalisePhoneSG, normaliseEmail, QaReport, QaFacts } from '../levels/web/browser';

jest.setTimeout(180000);

const OUT = path.resolve(__dirname, '../../.test-files/web');
const year = new Date().getFullYear();

const OLD_HTML = `<html><head><title>Old Bakery</title><script>window.jQuery={fn:{jquery:'1.12.4'}};</script></head>
<body bgcolor="#ffffcc"><center><font face="Arial" color="red">Welcome to Old Bakery</font></center>
<table width="800" cellspacing="0"><tr><td><table width="100%"><tr><td><table><tr><td><table><tr><td>
Best viewed in Internet Explorer. &copy; 2014 Old Bakery. Call 6123 4567 or mail old@bakery.sg
<a href="/missing">Menu</a> <a href="/about.html">About</a>
<img src="/img.png" width="100" height="50">
<form action="/post"><input name="x"></form>
</td></tr></table></td></tr></table></td></tr></table></td></tr></table></body></html>`;

const MODERN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Modern Cafe</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="A cafe">
<meta name="generator" content="Hand coded"><meta property="og:image" content="/img.png"><style>body{font-family:sans-serif;margin:0;padding:16px}</style></head>
<body><header><h1>Modern Cafe</h1><a href="/about.html">About</a> <a href="/contact">Contact us</a></header>
<main><p>Fresh coffee daily. Call <a href="tel:+6561234567">6123 4567</a> or <a href="mailto:hi@modern.sg">hi@modern.sg</a></p>
<img src="/img.png" alt="Latte art" width="400" height="300"><button>Book a table</button></main>
<footer>&copy; ${year} Modern Cafe</footer></body></html>`;

let server: http.Server;
let base = '';
let png: Buffer;

beforeAll(async () => {
    png = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3377aa' } }).png().toBuffer();
    server = http.createServer((req, res) => {
        const u = (req.url || '/').split('?')[0];
        const send = (code: number, type: string, body: string | Buffer) => {
            res.writeHead(code, { 'content-type': type });
            res.end(body);
        };
        if (u === '/old') return send(200, 'text/html', OLD_HTML);
        if (u === '/modern') return send(200, 'text/html', MODERN_HTML);
        if (u === '/about.html' || u === '/contact') return send(200, 'text/html', '<html><body>ok</body></html>');
        if (u === '/img.png') return send(200, 'image/png', png);
        if (u === '/favicon.ico') return send(204, 'image/x-icon', '');
        return send(404, 'text/plain', 'not found');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
    fs.mkdirSync(OUT, { recursive: true });
});

afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
});

describe('helpers', () => {
    it('normalises SG phones and emails', () => {
        expect(normalisePhoneSG('+65 6123 4567')).toBe('+6561234567');
        expect(normalisePhoneSG('9123-4567')).toBe('+6591234567');
        expect(normalisePhoneSG('1234 5678')).toBeNull();
        expect(normaliseEmail('mailto:Hi@Modern.SG?subject=x')).toBe('hi@modern.sg');
    });
});

describe('auditSite / scoreAudit', () => {
    it('rejects non-http urls', async () => {
        await expect(auditSite('file:///etc/passwd', path.join(OUT, 'x'))).rejects.toThrow();
    });

    it('audits an old site', async () => {
        const a = await auditSite(`${base}/old`, path.join(OUT, 'audit-old'));
        expect(a.ok).toBe(true);
        expect(a.https).toBe(false);
        expect(a.viewportMeta).toBe(false);
        expect(a.copyrightYear).toBe(2014);
        expect(a.oldTech.join(' ')).toMatch(/jQuery 1\.12\.4/);
        expect(a.oldTech.join(' ')).toMatch(/font/);
        expect(a.oldTech.join(' ')).toMatch(/table/);
        expect(a.oldTech.join(' ')).toMatch(/Best viewed/);
        expect(a.brokenLinks.map((b) => b.url)).toContain(`${base}/missing`);
        expect(a.checkedLinks).toBeGreaterThanOrEqual(2);
        expect(a.imgMissingAlt).toBe(1);
        expect(a.phones).toContain('+6561234567');
        expect(a.emails).toContain('old@bakery.sg');
        expect(fs.existsSync(path.join(OUT, 'audit-old', 'audit-desktop.png'))).toBe(true);
        expect(fs.existsSync(path.join(OUT, 'audit-old', 'audit-mobile.png'))).toBe(true);
        const s = scoreAudit(a, DEFAULT_AUDIT_RUBRIC);
        expect(s.score).toBeGreaterThan(0.35);
        expect(s.findings.find((f) => f.id === 'no_https')?.failed).toBe(true);
    });

    it('audits a modern site', async () => {
        const a = await auditSite(`${base}/modern`, path.join(OUT, 'audit-modern'));
        expect(a.ok).toBe(true);
        expect(a.viewportMeta).toBe(true);
        expect(a.mobileOverflow).toBe(false);
        expect(a.htmlLang).toBe('en');
        expect(a.copyrightYear).toBe(year);
        expect(a.hasTel).toBe(true);
        expect(a.hasMailto).toBe(true);
        expect(a.hasContactLink).toBe(true);
        expect(a.ctaTexts.join('|')).toMatch(/Book a table/);
        expect(a.generator).toBe('Hand coded');
        expect(a.ogImage).toBe(`${base}/img.png`);
        expect(a.images.length).toBe(1);
        expect(a.brokenLinks).toEqual([]);
        expect(a.oldTech).toEqual([]);
        const s = scoreAudit(a, DEFAULT_AUDIT_RUBRIC);
        expect(s.score).toBeLessThan(0.2);
    });

    it('does not throw for an unreachable site', async () => {
        const a = await auditSite('http://127.0.0.1:1/', path.join(OUT, 'audit-dead'));
        expect(a.ok).toBe(false);
        expect(a.consoleErrors.length).toBeGreaterThan(0);
        expect(scoreAudit(a, DEFAULT_AUDIT_RUBRIC).findings.find((f) => f.id === 'unreachable')?.failed).toBe(true);
    });
});

const facts: QaFacts = {
    businessName: 'Sunrise Bakery',
    phones: ['+65 6123 4567'],
    emails: ['hello@sunrise.sg'],
    allowedPrices: ['$30'],
    allowedClaims: [],
};

function writeSite(name: string, html: string, extra: Record<string, Buffer | string> = {}): string {
    const dir = path.join(OUT, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    for (const [f, c] of Object.entries(extra)) fs.writeFileSync(path.join(dir, f), c);
    return dir;
}

const byId = (r: QaReport, id: string) => r.checks.find((c) => c.id === id)!;

describe('qaSite', () => {
    it('passes a good site', async () => {
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sunrise Bakery - concept</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<style>
body{margin:0;font-family:sans-serif;color:#111;background:#fff}
.banner{background:#222;color:#fff;padding:10px}
.card{max-width:600px;padding:16px;animation:fade .6s ease both}
.pulse{animation:pulse 2s infinite;display:inline-block}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes pulse{50%{transform:scale(1.05)}}
img{max-width:100%;height:auto;width:600px}
@media (prefers-reduced-motion: reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<div class="banner" data-concept-banner>Concept preview - not the official website</div>
<main class="card"><h1>Sunrise Bakery</h1><p>Fresh bread daily. Loaves from $30 for the big box.</p>
<p><span class="pulse"><a href="tel:+6561234567">6123 4567</a></span> <a href="mailto:hello@sunrise.sg">hello@sunrise.sg</a></p>
<img src="hero.png" alt="Bread on a shelf" width="1200" height="800">
<p><a href="#contact">Contact</a> <a href="about.html">About</a></p><section id="contact">Visit us.</section></main></body></html>`;
        const img = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#cc9966' } }).png().toBuffer();
        const dir = writeSite('qa-good', html, { 'hero.png': img, 'about.html': '<html><body>about</body></html>' });
        const r = await qaSite(dir, facts, path.join(OUT, 'qa-good-shots'));
        const failing = r.checks.filter((c) => !c.pass && c.severity === 'error');
        expect(failing).toEqual([]);
        expect(r.pass).toBe(true);
        expect(r.externalRequests).toEqual([]);
        expect(r.screenshots.length).toBe(4);
        for (const s of r.screenshots) expect(fs.existsSync(s)).toBe(true);
        expect(r.fps).toBeGreaterThan(0);
    });

    it('fails a bad site on each check', async () => {
        const white = '<p class="ghost">hidden text one here</p>'.repeat(5);
        const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sunrise Bakery</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;background:#fff}.ghost{color:#fff}.wide{width:900px;height:20px;background:#eee}
.spin{width:50px;height:50px;background:red;animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}</style>
<script src="https://cdn.example.com/x.js"></script></head><body>
<h1>Sunrise Bakery</h1><p>Lorem ipsum dolor sit amet. Call +65 9123 4567. Loaves only $49.</p>
${white}<div class="wide">wide</div><div class="spin"></div>
<img src="nope.png"><a href="javascript:void(0)">x</a><a href="#nowhere">y</a><a href="gone.html">z</a>
<p>Rated best in Singapore by customers.</p></body></html>`;
        const dir = writeSite('qa-bad', html);
        const r = await qaSite(dir, facts, path.join(OUT, 'qa-bad-shots'));
        expect(r.pass).toBe(false);
        for (const id of ['mobile_layout', 'placeholders', 'contacts_match_facts', 'claims_match_facts', 'concept_banner', 'links', 'contrast', 'reduced_motion', 'images', 'local_only']) {
            expect(byId(r, id).pass).toBe(false);
            expect(byId(r, id).severity).toBe('error');
        }
        expect(byId(r, 'contacts_match_facts').detail).toContain('+6591234567');
        expect(byId(r, 'claims_match_facts').detail).toContain('$49');
        expect(byId(r, 'business_name').pass).toBe(true);
        expect(r.externalRequests.join(' ')).toContain('cdn.example.com');
    });
});

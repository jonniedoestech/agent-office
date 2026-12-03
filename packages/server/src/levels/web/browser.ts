/**
 * Browser helpers for the "Web Page Development" level.
 * Uses playwright-core with an already-installed Edge/Chrome (no browser download).
 * Web content is untrusted: audits only load http/https pages, QA blocks all non-file requests.
 */
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';

// ───────────────────────── Types ─────────────────────────

export interface AuditImage {
    src: string;
    width: number;
    height: number;
    alt: string;
    isLogo: boolean;
}

export interface BrokenLink {
    url: string;
    status: number;
}

export interface SiteAudit {
    url: string;
    finalUrl: string;
    ok: boolean;
    status: number;
    https: boolean;
    redirectsToHttps: boolean;
    loadMs: number;
    bytes: number;
    requests: number;
    viewportMeta: boolean;
    mobileOverflow: boolean;
    consoleErrors: string[];
    copyrightYear: number | null;
    generator: string | null;
    oldTech: string[];
    brokenLinks: BrokenLink[];
    checkedLinks: number;
    hasTel: boolean;
    hasMailto: boolean;
    hasContactLink: boolean;
    ctaTexts: string[];
    imgCount: number;
    imgMissingAlt: number;
    htmlLang: string;
    title: string;
    metaDescription: string;
    ogImage: string | null;
    textSample: string;
    emails: string[];
    phones: string[];
    images: AuditImage[];
    screenshots: { desktop: string | null; mobile: string | null };
}

export interface AuditRubricCheck {
    id: string;
    label: string;
    weight: number;
}

export interface AuditRubric {
    checks: AuditRubricCheck[];
    outdatedThreshold: number;
}

export interface AuditFinding {
    id: string;
    label: string;
    weight: number;
    failed: boolean;
    evidence: string;
}

export interface QaFacts {
    businessName: string;
    phones: string[];
    emails: string[];
    allowedPrices: string[];
    allowedClaims: string[];
}

export interface QaCheck {
    id: string;
    label: string;
    pass: boolean;
    severity: 'error' | 'warn';
    detail: string;
}

export interface QaReport {
    pass: boolean;
    checks: QaCheck[];
    screenshots: string[];
    fps: number;
    externalRequests: string[];
    consoleErrors: string[];
}

export const DEFAULT_AUDIT_RUBRIC: AuditRubric = {
    outdatedThreshold: 0.35,
    checks: [
        { id: 'no_https', label: 'Site is not served over HTTPS', weight: 2 },
        { id: 'not_mobile_friendly', label: 'Not mobile friendly', weight: 3 },
        { id: 'slow', label: 'Slow to load', weight: 1 },
        { id: 'heavy', label: 'Very heavy page', weight: 1 },
        { id: 'stale_copyright', label: 'Stale copyright year', weight: 1 },
        { id: 'dated_tech', label: 'Dated technology', weight: 2 },
        { id: 'broken_links', label: 'Broken links', weight: 1 },
        { id: 'unclear_contact', label: 'No clear contact route', weight: 2 },
        { id: 'no_cta', label: 'No call to action', weight: 1 },
        { id: 'poor_accessibility', label: 'Poor accessibility basics', weight: 1 },
        { id: 'console_errors', label: 'Console errors', weight: 1 },
        { id: 'unreachable', label: 'Site unreachable', weight: 3 },
    ],
};

// ───────────────────────── Helpers ─────────────────────────

export function normalisePhoneSG(s: string): string | null {
    if (!s) return null;
    let digits = String(s).replace(/[^\d]/g, '');
    if (digits.startsWith('0065')) digits = digits.slice(4);
    else if (digits.startsWith('65') && digits.length === 10) digits = digits.slice(2);
    if (digits.length === 8 && /^[3689]/.test(digits)) return '+65' + digits;
    return null;
}

export function normaliseEmail(s: string): string {
    return String(s || '')
        .trim()
        .replace(/^mailto:/i, '')
        .split('?')[0]
        .trim()
        .toLowerCase();
}

const PHONE_RE = /(?<!\d)(?:(?:\+|00)?65[\s\-.]?)?[3689]\d{3}[\s\-.]?\d{4}(?!\d)/g;
const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/g;

function errMsg(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
    return new Promise<T>((resolve) => {
        const t = setTimeout(() => resolve(fallback), ms);
        p.then(
            (v) => {
                clearTimeout(t);
                resolve(v);
            },
            () => {
                clearTimeout(t);
                resolve(fallback);
            },
        );
    });
}

// ───────────────────────── Browser launch ─────────────────────────

export async function launchBrowser(): Promise<Browser> {
    const envPath = process.env.AGENT_OFFICE_BROWSER_PATH;
    if (envPath) {
        return chromium.launch({ headless: true, executablePath: envPath, timeout: 30000 });
    }
    const errors: string[] = [];
    for (const channel of ['msedge', 'chrome']) {
        try {
            return await chromium.launch({ headless: true, channel, timeout: 30000 });
        } catch (e) {
            errors.push(`${channel}: ${errMsg(e).split('\n')[0]}`);
        }
    }
    try {
        return await chromium.launch({ headless: true, timeout: 30000 });
    } catch (e) {
        errors.push(`chromium: ${errMsg(e).split('\n')[0]}`);
    }
    throw new Error(
        `No usable browser found (${errors.join(' | ')}). Install Edge/Chrome or set AGENT_OFFICE_BROWSER_PATH.`,
    );
}

export async function withBrowser<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
    const browser = await launchBrowser();
    try {
        return await fn(browser);
    } finally {
        await withTimeout(browser.close(), 10000, undefined).catch(() => undefined);
    }
}

// ───────────────────────── Audit ─────────────────────────

function blankAudit(url: string): SiteAudit {
    return {
        url,
        finalUrl: url,
        ok: false,
        status: 0,
        https: false,
        redirectsToHttps: false,
        loadMs: 0,
        bytes: 0,
        requests: 0,
        viewportMeta: false,
        mobileOverflow: false,
        consoleErrors: [],
        copyrightYear: null,
        generator: null,
        oldTech: [],
        brokenLinks: [],
        checkedLinks: 0,
        hasTel: false,
        hasMailto: false,
        hasContactLink: false,
        ctaTexts: [],
        imgCount: 0,
        imgMissingAlt: 0,
        htmlLang: '',
        title: '',
        metaDescription: '',
        ogImage: null,
        textSample: '',
        emails: [],
        phones: [],
        images: [],
        screenshots: { desktop: null, mobile: null },
    };
}

function pushErr(a: SiteAudit, msg: string): void {
    if (a.consoleErrors.length < 20) a.consoleErrors.push(msg.slice(0, 500));
}

async function checkLink(ctx: BrowserContext, url: string): Promise<number> {
    const opts = { timeout: 8000, failOnStatusCode: false, maxRedirects: 5 };
    try {
        const r = await ctx.request.head(url, opts);
        if (r.status() < 400) return r.status();
    } catch {
        /* fall through to GET */
    }
    try {
        const r = await ctx.request.get(url, opts);
        return r.status();
    } catch {
        return 0;
    }
}

async function runAudit(browser: Browser, url: string, outDir: string, a: SiteAudit): Promise<void> {
    const dctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    try {
        const page = await dctx.newPage();
        page.setDefaultTimeout(15000);
        let bytes = 0;
        let requests = 0;
        const sizeJobs: Promise<void>[] = [];
        page.on('request', () => {
            requests++;
        });
        page.on('requestfinished', (req) => {
            sizeJobs.push(
                (async () => {
                    try {
                        const s = await req.sizes();
                        bytes += Math.max(0, s.responseBodySize);
                    } catch {
                        try {
                            const r = await req.response();
                            const cl = r ? Number(r.headers()['content-length']) : 0;
                            if (cl > 0) bytes += cl;
                        } catch {
                            /* ignore */
                        }
                    }
                })(),
            );
        });
        page.on('console', (m) => {
            if (m.type() === 'error') pushErr(a, m.text());
        });
        page.on('pageerror', (e) => pushErr(a, `pageerror: ${e.message}`));

        const t0 = Date.now();
        let resp = null;
        try {
            resp = await page.goto(url, { timeout: 25000, waitUntil: 'load' });
        } catch (e) {
            pushErr(a, `navigation failed: ${errMsg(e).split('\n')[0]}`);
            a.requests = requests;
            return;
        }
        a.loadMs = Date.now() - t0;
        a.status = resp ? resp.status() : 0;
        a.ok = !!resp && a.status < 400;
        await page.waitForTimeout(500);
        await withTimeout(Promise.allSettled(sizeJobs), 3000, []);
        a.finalUrl = page.url();
        a.https = a.finalUrl.startsWith('https:');
        a.redirectsToHttps = url.startsWith('http:') && a.https;
        a.bytes = bytes;
        a.requests = requests;

        fs.mkdirSync(outDir, { recursive: true });
        try {
            const p = path.join(outDir, 'audit-desktop.png');
            await page.screenshot({ path: p, fullPage: false, timeout: 15000 });
            a.screenshots.desktop = p;
        } catch (e) {
            pushErr(a, `desktop screenshot failed: ${errMsg(e).split('\n')[0]}`);
        }

        const data = await page.evaluate(() => {
            const vis = (el: Element): boolean => {
                const r = el.getBoundingClientRect();
                const cs = getComputedStyle(el);
                return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
            };
            const text = document.body ? document.body.innerText || '' : '';
            const meta = (n: string): string => {
                const m = document.querySelector(`meta[name="${n}" i]`);
                return m ? m.getAttribute('content') || '' : '';
            };
            const og = document.querySelector('meta[property="og:image" i]');
            const vp = document.querySelector('meta[name="viewport" i]');
            const vpc = vp ? vp.getAttribute('content') || '' : '';

            // old tech
            const oldTech: string[] = [];
            const jq = (window as any).jQuery?.fn?.jquery;
            if (typeof jq === 'string') {
                const major = parseInt(jq.split('.')[0], 10);
                if (!isNaN(major) && major < 3) oldTech.push(`jQuery ${jq}`);
            }
            if (document.querySelector('font')) oldTech.push('<font> tags');
            if (document.querySelector('center')) oldTech.push('<center> tags');
            if (document.querySelector('marquee')) oldTech.push('<marquee>');
            if (document.querySelector('frameset, frame')) oldTech.push('frames/framesets');
            if (
                document.querySelector(
                    'object[type*="flash" i], embed[type*="flash" i], embed[src$=".swf" i], object[data$=".swf" i], param[value$=".swf" i]',
                )
            ) {
                oldTech.push('Flash content');
            }
            const tables = Array.from(document.querySelectorAll('table'));
            const deepTable = tables.some((t) => {
                let d = 0;
                let p = t.parentElement;
                while (p) {
                    if (p.tagName === 'TABLE') d++;
                    p = p.parentElement;
                }
                return d >= 3;
            });
            if (deepTable || document.querySelector('table[width], table[cellspacing]')) {
                oldTech.push('table-based layout');
            }
            if (/best viewed (in|with|on)/i.test(text)) oldTech.push('"Best viewed in" notice');
            const forms = Array.from(document.querySelectorAll('form'));
            if (
                forms.length > 0 &&
                (location.protocol === 'http:' ||
                    forms.some((f) => /^http:/i.test(f.getAttribute('action') || '')))
            ) {
                oldTech.push('HTTP-only forms');
            }

            // links
            const anchors = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];
            const hrefs = anchors.map((x) => x.href);
            const contactRe = /contact|enquir|book|reserve|order|whatsapp/i;
            const hasContactLink = anchors.some((x) => {
                let pathPart = '';
                try {
                    pathPart = x.pathname + x.search + x.hash;
                } catch {
                    /* ignore */
                }
                const host = (x.hostname || '').toLowerCase();
                return (
                    contactRe.test(x.textContent || '') ||
                    contactRe.test(pathPart) ||
                    host === 'wa.me' ||
                    host.endsWith('whatsapp.com')
                );
            });
            const ctaRe = /call|book|order|reserve|enquire|contact|whatsapp|get quote|visit/i;
            const ctas: string[] = [];
            for (const el of Array.from(
                document.querySelectorAll('a, button, [role="button"], input[type="submit"]'),
            )) {
                if (ctas.length >= 10) break;
                if (!vis(el)) continue;
                const t = (
                    (el as HTMLElement).innerText ||
                    (el as HTMLInputElement).value ||
                    el.textContent ||
                    ''
                )
                    .replace(/\s+/g, ' ')
                    .trim();
                if (t && t.length <= 60 && ctaRe.test(t) && !ctas.includes(t)) ctas.push(t);
            }

            // images
            const imgs = Array.from(document.images);
            const imgMissingAlt = imgs.filter((i) => i.getAttribute('alt') === null).length;
            const cands: { src: string; width: number; height: number; alt: string; isLogo: boolean }[] = [];
            for (const i of imgs) {
                if (cands.length >= 12) break;
                const src = i.currentSrc || i.src;
                if (!src || src.startsWith('data:')) continue;
                const alt = i.getAttribute('alt') || '';
                const isLogo = /logo/i.test(`${src} ${alt} ${i.className} ${i.id}`);
                if (!isLogo && i.naturalWidth < 300) continue;
                if (cands.some((c) => c.src === src)) continue;
                cands.push({ src, width: i.naturalWidth, height: i.naturalHeight, alt, isLogo });
            }

            return {
                text: text.slice(0, 200000),
                viewportMeta: /width\s*=\s*device-width/i.test(vpc),
                generator: meta('generator') || null,
                oldTech,
                hrefs,
                telHrefs: anchors.filter((x) => /^tel:/i.test(x.getAttribute('href') || '')).map((x) => x.getAttribute('href') || ''),
                mailHrefs: anchors.filter((x) => /^mailto:/i.test(x.getAttribute('href') || '')).map((x) => x.getAttribute('href') || ''),
                hasContactLink,
                ctas,
                imgCount: imgs.length,
                imgMissingAlt,
                htmlLang: document.documentElement.getAttribute('lang') || '',
                title: document.title || '',
                metaDescription: meta('description'),
                ogImage: og ? og.getAttribute('content') : null,
                cands,
                origin: location.origin,
            };
        });

        a.viewportMeta = data.viewportMeta;
        a.generator = data.generator;
        a.oldTech = data.oldTech;
        a.hasTel = data.telHrefs.length > 0;
        a.hasMailto = data.mailHrefs.length > 0;
        a.hasContactLink = data.hasContactLink;
        a.ctaTexts = data.ctas;
        a.imgCount = data.imgCount;
        a.imgMissingAlt = data.imgMissingAlt;
        a.htmlLang = data.htmlLang;
        a.title = data.title;
        a.metaDescription = data.metaDescription;
        a.textSample = data.text.slice(0, 4000);
        a.images = data.cands;
        if (data.ogImage) {
            try {
                a.ogImage = new URL(data.ogImage, a.finalUrl).href;
            } catch {
                a.ogImage = data.ogImage;
            }
        }

        // copyright year
        let maxYear = 0;
        const cre = /(?:©|&copy;|copyright)\s*(?:\(c\)\s*)?((?:19|20)\d{2})(?:\s*[-–—]\s*((?:19|20)\d{2}))?/gi;
        let cm: RegExpExecArray | null;
        while ((cm = cre.exec(data.text))) {
            maxYear = Math.max(maxYear, parseInt(cm[1], 10), cm[2] ? parseInt(cm[2], 10) : 0);
        }
        a.copyrightYear = maxYear || null;

        // emails / phones
        const emails = new Set<string>();
        for (const m of data.text.match(EMAIL_RE) || []) emails.add(normaliseEmail(m));
        for (const h of data.mailHrefs) {
            const e = normaliseEmail(decodeURIComponent(h));
            if (e) emails.add(e);
        }
        a.emails = [...emails];
        const phones = new Set<string>();
        for (const m of data.text.match(PHONE_RE) || []) {
            const n = normalisePhoneSG(m);
            if (n) phones.add(n);
        }
        for (const h of data.telHrefs) {
            const n = normalisePhoneSG(decodeURIComponent(h.replace(/^tel:/i, '')));
            if (n) phones.add(n);
        }
        a.phones = [...phones];

        // links
        const toCheck: string[] = [];
        for (const h of data.hrefs) {
            if (toCheck.length >= 15) break;
            try {
                const u = new URL(h);
                if (!/^https?:$/.test(u.protocol) || u.origin !== data.origin) continue;
                u.hash = '';
                const s = u.href;
                if (s === a.finalUrl.split('#')[0] || toCheck.includes(s)) continue;
                toCheck.push(s);
            } catch {
                /* ignore */
            }
        }
        const results = await Promise.all(toCheck.map((l) => checkLink(dctx, l)));
        a.checkedLinks = toCheck.length;
        results.forEach((st, i) => {
            if (st === 0 || st >= 400) a.brokenLinks.push({ url: toCheck[i], status: st });
        });
    } finally {
        await withTimeout(dctx.close(), 8000, undefined);
    }

    // mobile
    const mctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
    });
    try {
        const mp = await mctx.newPage();
        mp.setDefaultTimeout(15000);
        await mp.goto(url, { timeout: 25000, waitUntil: 'load' });
        await mp.waitForTimeout(400);
        a.mobileOverflow = await mp.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth + 5,
        );
        const p = path.join(outDir, 'audit-mobile.png');
        await mp.screenshot({ path: p, fullPage: false, timeout: 15000 });
        a.screenshots.mobile = p;
    } catch (e) {
        pushErr(a, `mobile pass failed: ${errMsg(e).split('\n')[0]}`);
    } finally {
        await withTimeout(mctx.close(), 8000, undefined);
    }
}

export async function auditSite(url: string, outDir: string): Promise<SiteAudit> {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new Error(`Invalid URL: ${url}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Only http/https URLs can be audited (got ${parsed.protocol})`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const audit = blankAudit(url);
    try {
        await withBrowser((b) => withTimeout(runAudit(b, url, outDir, audit), 120000, undefined));
    } catch (e) {
        audit.ok = false;
        pushErr(audit, `audit failed: ${errMsg(e).split('\n')[0]}`);
    }
    return audit;
}

// ───────────────────────── Scoring ─────────────────────────

export function scoreAudit(
    a: SiteAudit,
    rubric: AuditRubric,
): { score: number; findings: AuditFinding[] } {
    const year = new Date().getFullYear();
    const evalCheck = (id: string): { failed: boolean; evidence: string } => {
        switch (id) {
            case 'no_https':
                return { failed: !a.https, evidence: a.https ? 'Served over HTTPS' : `Final URL is ${a.finalUrl.split(':')[0]}://` };
            case 'not_mobile_friendly': {
                const failed = !a.viewportMeta || a.mobileOverflow;
                const parts: string[] = [];
                if (!a.viewportMeta) parts.push('no responsive viewport meta');
                if (a.mobileOverflow) parts.push('horizontal overflow at 390px');
                return { failed, evidence: failed ? parts.join('; ') : 'Viewport meta present, no mobile overflow' };
            }
            case 'slow':
                return { failed: a.loadMs > 4000, evidence: `Load event after ${a.loadMs} ms` };
            case 'heavy':
                return { failed: a.bytes > 4_000_000, evidence: `${(a.bytes / 1_000_000).toFixed(2)} MB transferred` };
            case 'stale_copyright':
                return {
                    failed: a.copyrightYear !== null && a.copyrightYear <= year - 2,
                    evidence: a.copyrightYear === null ? 'No copyright year found' : `Copyright year ${a.copyrightYear}`,
                };
            case 'dated_tech':
                return { failed: a.oldTech.length > 0, evidence: a.oldTech.length ? a.oldTech.join(', ') : 'No dated technology found' };
            case 'broken_links':
                return {
                    failed: a.brokenLinks.length > 0,
                    evidence: a.brokenLinks.length
                        ? `${a.brokenLinks.length} of ${a.checkedLinks} links broken: ${a.brokenLinks.slice(0, 3).map((b) => `${b.url} (${b.status})`).join(', ')}`
                        : `${a.checkedLinks} links checked, none broken`,
                };
            case 'unclear_contact': {
                const failed = !a.hasTel && !a.hasMailto && !a.hasContactLink;
                return { failed, evidence: failed ? 'No tel:, mailto: or contact link found' : `tel=${a.hasTel} mailto=${a.hasMailto} contactLink=${a.hasContactLink}` };
            }
            case 'no_cta':
                return { failed: a.ctaTexts.length === 0, evidence: a.ctaTexts.length ? `CTAs: ${a.ctaTexts.slice(0, 3).join(' | ')}` : 'No call-to-action buttons or links found' };
            case 'poor_accessibility': {
                const ratio = a.imgCount > 0 ? a.imgMissingAlt / a.imgCount : 0;
                const failed = ratio > 0.3 || !a.htmlLang;
                return {
                    failed,
                    evidence: `${a.imgMissingAlt}/${a.imgCount} images missing alt; html lang ${a.htmlLang ? `"${a.htmlLang}"` : 'missing'}`,
                };
            }
            case 'console_errors':
                return { failed: a.consoleErrors.length > 0, evidence: `${a.consoleErrors.length} console errors` };
            case 'unreachable':
                return { failed: !a.ok, evidence: a.ok ? `HTTP ${a.status}` : `Not reachable (status ${a.status})` };
            default:
                return { failed: false, evidence: 'Unknown check id' };
        }
    };
    const findings: AuditFinding[] = rubric.checks.map((c) => {
        const r = evalCheck(c.id);
        return { id: c.id, label: c.label, weight: c.weight, failed: r.failed, evidence: r.evidence };
    });
    const total = findings.reduce((s, f) => s + f.weight, 0);
    const failedW = findings.filter((f) => f.failed).reduce((s, f) => s + f.weight, 0);
    return { score: total > 0 ? failedW / total : 0, findings };
}

// ───────────────────────── QA of a local generated site ─────────────────────────

async function newLocalOnlyContext(
    browser: Browser,
    external: Set<string>,
    opts: Parameters<Browser['newContext']>[0],
): Promise<BrowserContext> {
    const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block' });
    await ctx.route('**/*', async (route) => {
        const u = route.request().url();
        try {
            if (/^(file|data|blob|about):/i.test(u)) await route.continue();
            else {
                external.add(u);
                await route.abort();
            }
        } catch {
            /* ignore */
        }
    });
    return ctx;
}

function overflowInfo(page: Page, width: number): Promise<{ overflow: boolean; scrollWidth: number; offender: string }> {
    return page.evaluate((W) => {
        const sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
        let widest = 0;
        let offender = '';
        for (const el of Array.from(document.querySelectorAll('body *'))) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            if (r.right > W + 1 && r.right > widest) {
                widest = r.right;
                const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim().split(/\s+/)[0] : '';
                offender = `${el.tagName.toLowerCase()}${(el as HTMLElement).id ? '#' + (el as HTMLElement).id : ''}${cls ? '.' + cls : ''} (right edge ${Math.round(r.right)}px)`;
            }
        }
        return { overflow: sw > W + 1, scrollWidth: sw, offender };
    }, width);
}

function priceKey(s: string): string {
    const n = s.replace(/S\$|SGD|\$|,|\s/gi, '');
    const f = parseFloat(n);
    return isNaN(f) ? s.toLowerCase().trim() : String(f);
}

export async function qaSite(siteDir: string, facts: QaFacts, outDir: string): Promise<QaReport> {
    const indexPath = path.resolve(siteDir, 'index.html');
    if (!fs.existsSync(indexPath)) throw new Error(`index.html not found in ${siteDir}`);
    fs.mkdirSync(outDir, { recursive: true });
    const fileUrl = pathToFileURL(indexPath).href;

    return withBrowser(async (browser) => {
        const external = new Set<string>();
        const consoleErrors: string[] = [];
        const checks: QaCheck[] = [];
        const screenshots: string[] = [];
        const add = (id: string, label: string, pass: boolean, severity: 'error' | 'warn', detail: string) =>
            checks.push({ id, label, pass, severity, detail });

        const hookErrors = (page: Page) => {
            page.on('console', (m) => {
                if (m.type() !== 'error') return;
                const loc = m.location().url;
                if (loc && external.has(loc)) return; // caused by our own blocking
                if (/Failed to load resource/i.test(m.text()) && external.size > 0 && /ERR_FAILED/i.test(m.text())) return;
                consoleErrors.push(m.text().slice(0, 300));
            });
            page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
            page.on('request', (r) => {
                if (!/^(file|data|blob|about):/i.test(r.url())) external.add(r.url());
            });
        };

        // ── desktop pass ──
        const dctx = await newLocalOnlyContext(browser, external, { viewport: { width: 1440, height: 900 } });
        let fps = 0;
        let pageData: {
            text: string;
            lang: string;
            title: string;
            viewport: boolean;
            robots: string;
            banner: { found: boolean; visible: boolean; text: string };
            hrefs: string[];
            tels: string[];
            mails: string[];
            ids: string[];
        };
        let contrast: { checked: number; fails: { sel: string; ratio: number; threshold: number }[] };
        let images: { src: string; alt: string | null; loaded: boolean; nw: number; rw: number; svg: boolean }[];
        let desktopOverflow: Awaited<ReturnType<typeof overflowInfo>>;
        try {
            const page = await dctx.newPage();
            page.setDefaultTimeout(15000);
            hookErrors(page);
            await page.goto(fileUrl, { timeout: 20000, waitUntil: 'load' });

            pageData = await page.evaluate(() => {
                const text = document.body ? document.body.innerText || '' : '';
                const b = document.querySelector('[data-concept-banner]');
                let visible = false;
                let btext = '';
                if (b) {
                    const r = b.getBoundingClientRect();
                    const cs = getComputedStyle(b);
                    visible = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0;
                    btext = (b as HTMLElement).innerText || b.textContent || '';
                }
                const robots = document.querySelector('meta[name="robots" i]');
                const anchors = Array.from(document.querySelectorAll('a[href]'));
                return {
                    text,
                    lang: document.documentElement.getAttribute('lang') || '',
                    title: (document.title || '').trim(),
                    viewport: !!document.querySelector('meta[name="viewport" i]'),
                    robots: robots ? robots.getAttribute('content') || '' : '',
                    banner: { found: !!b, visible, text: btext },
                    hrefs: anchors.map((x) => x.getAttribute('href') || ''),
                    tels: anchors.map((x) => x.getAttribute('href') || '').filter((h) => /^tel:/i.test(h)),
                    mails: anchors.map((x) => x.getAttribute('href') || '').filter((h) => /^mailto:/i.test(h)),
                    ids: Array.from(document.querySelectorAll('[id],a[name]')).map((x) => x.getAttribute('id') || x.getAttribute('name') || ''),
                };
            });

            await page.waitForTimeout(400);
            desktopOverflow = await overflowInfo(page, 1440);

            // contrast
            contrast = await page.evaluate(() => {
                type RGBA = [number, number, number, number];
                const cv = document.createElement('canvas');
                cv.width = cv.height = 1;
                const cx = cv.getContext('2d', { willReadFrequently: true })!;
                const parse = (c: string): RGBA => {
                    const m = c.match(/^rgba?\(([^)]+)\)$/);
                    if (m) {
                        const raw = m[1].split(/[\s,\/]+/).filter(Boolean);
                        const p = raw.map((v) => parseFloat(v));
                        let al = raw.length > 3 ? p[3] : 1;
                        if (raw.length > 3 && raw[3].includes('%')) al = al / 100;
                        return [p[0], p[1], p[2], al];
                    }
                    cx.clearRect(0, 0, 1, 1);
                    cx.fillStyle = '#000';
                    cx.fillStyle = c;
                    cx.fillRect(0, 0, 1, 1);
                    const d = cx.getImageData(0, 0, 1, 1).data;
                    return [d[0], d[1], d[2], d[3] / 255];
                };
                const blend = (t: RGBA, b: [number, number, number]): [number, number, number] => [
                    t[0] * t[3] + b[0] * (1 - t[3]),
                    t[1] * t[3] + b[1] * (1 - t[3]),
                    t[2] * t[3] + b[2] * (1 - t[3]),
                ];
                const lin = (v: number) => {
                    const s = v / 255;
                    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
                };
                const lum = (c: [number, number, number]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
                const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE']);
                const fails: { sel: string; ratio: number; threshold: number }[] = [];
                let checked = 0;
                for (const el of Array.from(document.body.querySelectorAll('*'))) {
                    if (checked >= 200) break;
                    if (skipTags.has(el.tagName) || el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
                    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0);
                    if (!hasText) continue;
                    const r = el.getBoundingClientRect();
                    const cs = getComputedStyle(el);
                    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
                    checked++;
                    const layers: RGBA[] = [];
                    let skip = false;
                    let node: Element | null = el;
                    while (node) {
                        const ncs = getComputedStyle(node);
                        if (ncs.backgroundImage && ncs.backgroundImage !== 'none') {
                            skip = true;
                            break;
                        }
                        const bg = parse(ncs.backgroundColor);
                        if (bg[3] > 0) {
                            layers.push(bg);
                            if (bg[3] >= 1) break;
                        }
                        node = node.parentElement;
                    }
                    if (skip) continue;
                    let base: [number, number, number] = [255, 255, 255];
                    for (let i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base);
                    const fgRaw = parse(cs.color);
                    const fg = blend(fgRaw, base);
                    const l1 = lum(fg);
                    const l2 = lum(base);
                    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                    const fs = parseFloat(cs.fontSize);
                    const bold = parseInt(cs.fontWeight, 10) >= 700 || cs.fontWeight === 'bold';
                    const threshold = fs >= 24 || (fs >= 18.66 && bold) ? 3 : 4.5;
                    if (ratio < threshold) {
                        const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim().split(/\s+/)[0] : '';
                        fails.push({
                            sel: `${el.tagName.toLowerCase()}${(el as HTMLElement).id ? '#' + (el as HTMLElement).id : ''}${cls ? '.' + cls : ''}`,
                            ratio: Math.round(ratio * 100) / 100,
                            threshold,
                        });
                    }
                }
                return { checked, fails };
            });

            // smooth scroll / fps (also triggers lazy images)
            fps = await withTimeout(
                page.evaluate(
                    () =>
                        new Promise<number>((resolve) => {
                            const dur = 2000;
                            const start = performance.now();
                            let frames = 0;
                            const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                            const tick = (t: number) => {
                                frames++;
                                const p = Math.min(1, (t - start) / dur);
                                window.scrollTo(0, max * p);
                                if (t - start < dur) requestAnimationFrame(tick);
                                else resolve(frames / ((t - start) / 1000));
                            };
                            requestAnimationFrame(tick);
                        }),
                ),
                10000,
                0,
            );
            fps = Math.round(fps * 10) / 10;
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.waitForTimeout(300);

            images = await page.evaluate(() =>
                Array.from(document.images).map((i) => ({
                    src: (i.getAttribute('src') || '').slice(0, 120),
                    alt: i.getAttribute('alt'),
                    loaded: i.complete && i.naturalWidth > 0,
                    nw: i.naturalWidth,
                    rw: i.getBoundingClientRect().width,
                    svg: /\.svg($|\?)/i.test(i.currentSrc || i.src) || /^data:image\/svg/i.test(i.src),
                })),
            );

            const shot = async (p: Page, name: string, full: boolean) => {
                const f = path.join(outDir, name);
                try {
                    await p.screenshot({ path: f, fullPage: full, timeout: 20000 });
                    screenshots.push(f);
                } catch (e) {
                    consoleErrors.push(`screenshot ${name} failed: ${errMsg(e).split('\n')[0]}`);
                }
            };
            await shot(page, 'desktop.png', false);
            await shot(page, 'desktop-full.png', true);
        } finally {
            await withTimeout(dctx.close(), 8000, undefined);
        }

        // ── mobile pass ──
        let mobileOverflow: Awaited<ReturnType<typeof overflowInfo>> = { overflow: false, scrollWidth: 0, offender: '' };
        const mctx = await newLocalOnlyContext(browser, external, {
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
            deviceScaleFactor: 2,
        });
        try {
            const mp = await mctx.newPage();
            mp.setDefaultTimeout(15000);
            hookErrors(mp);
            await mp.goto(fileUrl, { timeout: 20000, waitUntil: 'load' });
            await mp.waitForTimeout(400);
            mobileOverflow = await overflowInfo(mp, 390);
            for (const [name, full] of [['mobile.png', false], ['mobile-full.png', true]] as const) {
                const f = path.join(outDir, name);
                try {
                    await mp.screenshot({ path: f, fullPage: full, timeout: 20000 });
                    screenshots.push(f);
                } catch (e) {
                    consoleErrors.push(`screenshot ${name} failed: ${errMsg(e).split('\n')[0]}`);
                }
            }
        } finally {
            await withTimeout(mctx.close(), 8000, undefined);
        }

        // ── reduced motion pass ──
        let rm: { running: string[]; hidden: string[] } = { running: [], hidden: [] };
        let rmError = '';
        const rctx = await newLocalOnlyContext(browser, external, {
            viewport: { width: 1440, height: 900 },
            reducedMotion: 'reduce',
        });
        try {
            const rp = await rctx.newPage();
            rp.setDefaultTimeout(15000);
            await rp.goto(fileUrl, { timeout: 20000, waitUntil: 'load' });
            await rp.waitForTimeout(1500);
            rm = await rp.evaluate(() => {
                const running: string[] = [];
                for (const an of document.getAnimations()) {
                    if (an.playState !== 'running') continue;
                    let dur = 0;
                    try {
                        const d = an.effect ? an.effect.getComputedTiming().duration : 0;
                        dur = typeof d === 'number' ? d : 0;
                    } catch {
                        /* ignore */
                    }
                    if (dur > 100) {
                        const t = (an.effect as KeyframeEffect | null)?.target as Element | null;
                        const name = (an as CSSAnimation).animationName || (an as CSSTransition).transitionProperty || 'animation';
                        running.push(`${name} on ${t ? t.tagName.toLowerCase() + (t.className && typeof t.className === 'string' ? '.' + t.className.trim().split(/\s+/)[0] : '') : '?'} (${Math.round(dur)}ms)`);
                    }
                }
                const hidden: string[] = [];
                for (const el of Array.from(document.body.querySelectorAll('*'))) {
                    if (hidden.length >= 10) break;
                    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || '').trim().length > 0);
                    if (!hasText) continue;
                    const r = el.getBoundingClientRect();
                    if (r.width < 4 || r.height < 4) continue;
                    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
                    const cs = getComputedStyle(el);
                    if (cs.display === 'none') continue;
                    let op = 1;
                    let n: Element | null = el;
                    while (n) {
                        op *= parseFloat(getComputedStyle(n).opacity);
                        n = n.parentElement;
                    }
                    if (op === 0 || cs.visibility === 'hidden') {
                        const cls = typeof (el as HTMLElement).className === 'string' ? (el as HTMLElement).className.trim().split(/\s+/)[0] : '';
                        hidden.push(`${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} "${(el.textContent || '').trim().slice(0, 30)}"`);
                    }
                }
                return { running, hidden };
            });
        } catch (e) {
            rmError = errMsg(e).split('\n')[0];
        } finally {
            await withTimeout(rctx.close(), 8000, undefined);
        }

        // ───── evaluate checks ─────
        const text = pageData.text;
        const textLower = text.toLowerCase();

        add('desktop_layout', 'No horizontal overflow at 1440px', !desktopOverflow.overflow, 'error',
            desktopOverflow.overflow ? `Page scroll width ${desktopOverflow.scrollWidth}px; widest: ${desktopOverflow.offender || 'unknown'}` : 'No horizontal overflow');
        add('mobile_layout', 'No horizontal overflow at 390px', !mobileOverflow.overflow, 'error',
            mobileOverflow.overflow ? `Page scroll width ${mobileOverflow.scrollWidth}px; widest: ${mobileOverflow.offender || 'unknown'}` : 'No horizontal overflow');

        // placeholders / leftovers
        const phs = text.match(/\[\[PLACEHOLDER[^\]]*\]?\]?/g) || [];
        const leftoverRe = /lorem ipsum|\bTODO\b|your business name|example\.com|555-|insert .* here/i;
        const leftover = text.match(leftoverRe);
        add('placeholders', 'Placeholders and template leftovers', !leftover, leftover ? 'error' : 'warn',
            (leftover ? `Leftover template text: "${leftover[0]}". ` : '') +
            (phs.length ? `${phs.length} intentional [[PLACEHOLDER]] marker(s) to flag to the user: ${[...new Set(phs)].slice(0, 8).join('; ')}` : 'No [[PLACEHOLDER]] markers'));

        // contacts
        const factPhones = new Set(facts.phones.map((p) => normalisePhoneSG(p) || p.replace(/\D/g, '')));
        const factEmails = new Set(facts.emails.map(normaliseEmail));
        const foundPhones = new Set<string>();
        for (const m of text.match(PHONE_RE) || []) {
            const n = normalisePhoneSG(m);
            if (n) foundPhones.add(n);
        }
        for (const h of pageData.tels) {
            const n = normalisePhoneSG(safeDecode(h.replace(/^tel:/i, '')));
            if (n) foundPhones.add(n);
        }
        const foundEmails = new Set<string>();
        for (const m of text.match(EMAIL_RE) || []) foundEmails.add(normaliseEmail(m));
        for (const h of pageData.mails) {
            const e = normaliseEmail(safeDecode(h));
            if (e) foundEmails.add(e);
        }
        const unknown = [
            ...[...foundPhones].filter((p) => !factPhones.has(p)).map((p) => `phone ${p}`),
            ...[...foundEmails].filter((e) => !factEmails.has(e)).map((e) => `email ${e}`),
        ];
        add('contacts_match_facts', 'Phones/emails match verified facts', unknown.length === 0, 'error',
            unknown.length ? `Not in facts: ${unknown.join(', ')}` : `${foundPhones.size} phone(s), ${foundEmails.size} email(s) all verified`);

        // claims
        const allowedPriceKeys = new Set(facts.allowedPrices.map(priceKey));
        const badPrices = [...new Set((text.match(/(?:S\$|SGD|\$)\s?\d[\d,]*(?:\.\d{2})?/g) || []).filter((p) => !allowedPriceKeys.has(priceKey(p))))];
        const claimRe = /testimonials?|\breviews?\b|\brated\b|\bawards?\b|★|\b5 stars?\b|best in singapore|\bno\.? ?1\b/i;
        const allowedClaims = facts.allowedClaims.map((c) => c.toLowerCase());
        const claimHits: string[] = [];
        for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
            const m = sentence.match(claimRe);
            if (!m) continue;
            const sl = sentence.toLowerCase();
            if (allowedClaims.some((c) => c && sl.includes(c))) continue;
            claimHits.push(`"${m[0]}" in "${sentence.trim().slice(0, 60)}"`);
        }
        const claimsPass = badPrices.length === 0 && claimHits.length === 0;
        add('claims_match_facts', 'Prices and claims match verified facts',
            claimsPass, badPrices.length ? 'error' : 'warn',
            [badPrices.length ? `Unverified prices: ${badPrices.join(', ')}` : '', claimHits.length ? `Unsupported claims: ${claimHits.slice(0, 5).join('; ')}` : ''].filter(Boolean).join(' | ') || 'No unverified prices or claims');

        const nameOk = !!facts.businessName && textLower.includes(facts.businessName.toLowerCase());
        add('business_name', 'Business name appears on page', nameOk, 'error', nameOk ? `Found "${facts.businessName}"` : `"${facts.businessName}" not found in page text`);

        // concept banner + noindex
        const b = pageData.banner;
        const bannerOk = b.found && b.visible && /concept/i.test(b.text);
        const noindexOk = /noindex/i.test(pageData.robots);
        const bannerProblems: string[] = [];
        if (!b.found) bannerProblems.push('no [data-concept-banner] element');
        else if (!b.visible) bannerProblems.push('concept banner not visible at load');
        else if (!/concept/i.test(b.text)) bannerProblems.push('banner text lacks the word "concept"');
        if (!noindexOk) bannerProblems.push('missing <meta name="robots" content="noindex">');
        add('concept_banner', 'Visible concept banner and noindex', bannerOk && noindexOk, 'error', bannerProblems.length ? bannerProblems.join('; ') : 'Banner visible, noindex present');

        // links
        const linkErrors: string[] = [];
        const externals: string[] = [];
        const idSet = new Set(pageData.ids);
        for (const raw of pageData.hrefs) {
            const h = raw.trim();
            if (!h) continue;
            if (/^javascript:/i.test(h)) linkErrors.push(`javascript: link "${h.slice(0, 40)}"`);
            else if (h.startsWith('#')) {
                const id = safeDecode(h.slice(1));
                if (id && id !== 'top' && !idSet.has(id)) linkErrors.push(`anchor ${h} has no target`);
            } else if (/^https?:\/\//i.test(h) || h.startsWith('//')) externals.push(h);
            else if (/^[a-z][a-z0-9+.-]*:/i.test(h)) continue; // mailto:, tel:, etc.
            else {
                const rel = safeDecode(h.split('#')[0].split('?')[0]);
                if (!rel) continue;
                const target = path.resolve(siteDir, rel.replace(/^[/\\]+/, ''));
                const root = path.resolve(siteDir);
                if (!(target + path.sep).startsWith(root + path.sep) || !fs.existsSync(target)) linkErrors.push(`missing file link ${h}`);
            }
        }
        const extU = [...new Set(externals)];
        add('links', 'Links resolve', linkErrors.length === 0, linkErrors.length ? 'error' : 'warn',
            (linkErrors.length ? `Problems: ${linkErrors.slice(0, 8).join('; ')}. ` : 'All internal links resolve. ') +
            (extU.length ? `${extU.length} external link(s) (warn): ${extU.slice(0, 5).join(', ')}` : 'No external links'));

        // contrast
        const cf = contrast.fails;
        const cfDetail = cf.slice(0, 4).map((f) => `${f.sel} ${f.ratio}:1 (need ${f.threshold})`).join('; ');
        add('contrast', 'Text contrast (WCAG AA)', cf.length === 0, cf.length > 3 ? 'error' : 'warn',
            cf.length ? `${cf.length} of ${contrast.checked} text elements fail: ${cfDetail}` : `${contrast.checked} text elements checked, all pass`);

        add('console_errors', 'No console errors', consoleErrors.length === 0, 'error',
            consoleErrors.length ? consoleErrors.slice(0, 5).join(' | ') : 'No console or page errors');

        add('animation_smoothness', 'Smooth scrolling (fps)', fps >= 45, 'warn', `${fps} fps while scrolling`);

        const rmProblems: string[] = [];
        if (rmError) rmProblems.push(`reduced-motion pass failed: ${rmError}`);
        if (rm.running.length) rmProblems.push(`animations still running: ${rm.running.slice(0, 4).join('; ')}`);
        if (rm.hidden.length) rmProblems.push(`content hidden under reduced motion: ${rm.hidden.slice(0, 4).join('; ')}`);
        add('reduced_motion', 'Respects prefers-reduced-motion', rmProblems.length === 0, 'error', rmProblems.length ? rmProblems.join(' | ') : 'No running animations, no hidden content');

        const imgProblems: string[] = [];
        let imgWarn = false;
        for (const i of images) {
            if (!i.loaded) imgProblems.push(`not loaded: ${i.src}`);
            if (i.alt === null) imgProblems.push(`missing alt: ${i.src}`);
        }
        const upscaled = images.filter((i) => i.loaded && !i.svg && i.rw > i.nw * 1.5).map((i) => `${i.src} (${i.nw}px shown at ${Math.round(i.rw)}px)`);
        if (!imgProblems.length && upscaled.length) imgWarn = true;
        add('images', 'Images load, have alt text, not upscaled', imgProblems.length === 0 && !imgWarn, imgProblems.length ? 'error' : 'warn',
            [imgProblems.length ? imgProblems.slice(0, 5).join('; ') : '', upscaled.length ? `Upscaled: ${upscaled.slice(0, 3).join('; ')}` : ''].filter(Boolean).join(' | ') || `${images.length} image(s) OK`);

        const ext = [...external];
        add('local_only', 'No external requests', ext.length === 0, 'error', ext.length ? `Blocked external requests: ${ext.slice(0, 5).join(', ')}` : 'Fully self-contained');

        const basicsMissing: string[] = [];
        if (!pageData.lang) basicsMissing.push('html lang');
        if (!pageData.title) basicsMissing.push('<title>');
        if (!pageData.viewport) basicsMissing.push('viewport meta');
        add('basics', 'html lang, title and viewport meta', basicsMissing.length === 0, 'error', basicsMissing.length ? `Missing: ${basicsMissing.join(', ')}` : 'All present');

        return {
            pass: !checks.some((c) => !c.pass && c.severity === 'error'),
            checks,
            screenshots,
            fps,
            externalRequests: ext,
            consoleErrors,
        };
    });
}

function safeDecode(s: string): string {
    try {
        return decodeURIComponent(s);
    } catch {
        return s;
    }
}

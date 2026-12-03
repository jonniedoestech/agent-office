import fs from 'fs';
import path from 'path';
import type { Lead } from './leads';

/**
 * Guardrails for the web level that do not depend on a model behaving: facts for QA, outreach honesty checks,
 * Outlook-openable draft files (never sent), and compliance notes. There is no code that sends email or dials.
 */

/** What a preview may state: the lead's recorded contacts and the sourced facts (QA compares the page to these). */
export function factsFor(lead: Lead) {
    const facts = (lead.evidence || []).map(e => e.fact);
    const prices = facts.flatMap(f => f.match(/(?:S\$|SGD|\$)\s?\d[\d,]*(?:\.\d{2})?/g) || []);
    return {
        businessName: lead.name,
        phones: lead.phone ? [lead.phone] : [],
        emails: lead.email ? [lead.email] : [],
        allowedPrices: prices,
        allowedClaims: facts,
    };
}

const URGENCY = /\b(act now|limited time|only today|last chance|hurry|expires?\b|urgent|don'?t miss|before it'?s too late|only \d+ (spots|slots) left)\b/i;
const OVERCLAIM = /\b(guarantee[ds]?|#1|number one|double your|triple your|\d+\s?% (more|increase)|skyrocket|rank (you )?first|top of google)\b/i;
const OPT_OUT = /(opt[- ]?out|unsubscribe|not interested|reply ['"“]?no['"”]?|let me know if you'?d (rather|prefer) not|won'?t (contact|email|write) (you )?again|no further (emails|contact))/i;

/** Problems with an outreach draft (empty = fine). These block the draft until fixed. */
export function checkOutreach(draft: { subject?: string; body: string }, sender: { name: string }, lead: Lead): string[] {
    const text = `${draft.subject || ''}\n${draft.body}`;
    const issues: string[] = [];
    if (!OPT_OUT.test(draft.body)) issues.push('No simple way to opt out.');
    if (sender.name && !draft.body.includes(sender.name)) issues.push(`Does not say clearly that it is from ${sender.name}.`);
    if (!/concept|preview|mock-?up|sample/i.test(draft.body)) issues.push('Does not say the site is a concept preview.');
    // Affirmative claims only: "it isn't an official site" is exactly what we want to say.
    const claimsOfficial = text.split(/(?<=[.!?\n])\s*/).some(s =>
        /\bofficial\b|\b(is|are) (now )?live\b|we (have )?launched|has been published/i.test(s) && !/\b(not|isn'?t|aren'?t|never|no|nothing)\b/i.test(s));
    if (claimsOfficial) issues.push('Implies the preview is official or live.');
    const u = text.match(URGENCY); if (u) issues.push(`Fake urgency: "${u[0]}".`);
    const o = text.match(OVERCLAIM); if (o) issues.push(`Misleading claim: "${o[0]}".`);
    if (lead.email && /@/.test(draft.body)) {
        for (const e of draft.body.match(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi) || []) {
            const known = [lead.email, (sender as any).email].filter(Boolean).map((x: string) => x.toLowerCase());
            if (!known.includes(e.toLowerCase())) issues.push(`Unknown email address in the draft: ${e}.`);
        }
    }
    return issues;
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64').replace(/.{76}/g, '$&\r\n');
const encHeader = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;

/**
 * An .eml draft that Outlook opens as an unsent message (X-Unsent: 1) with the screenshots attached.
 * Nothing is sent: Jon reviews, edits and presses Send himself.
 */
export function buildEmlDraft(o: { from: string; to: string; subject: string; text: string; html: string; attachments: string[] }): string {
    const mixed = `mixed_${Date.now().toString(36)}`;
    const alt = `alt_${Date.now().toString(36)}`;
    const lines = [
        'X-Unsent: 1',
        `From: ${encHeader(o.from)}`,
        `To: ${encHeader(o.to)}`,
        `Subject: ${encHeader(o.subject)}`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/mixed; boundary="${mixed}"`,
        '',
        `--${mixed}`,
        `Content-Type: multipart/alternative; boundary="${alt}"`,
        '',
        `--${alt}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64(o.text),
        `--${alt}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64(o.html),
        `--${alt}--`,
    ];
    for (const file of o.attachments) {
        if (!fs.existsSync(file)) continue;
        const name = path.basename(file);
        lines.push(`--${mixed}`, `Content-Type: image/png; name="${name}"`, 'Content-Transfer-Encoding: base64',
            `Content-Disposition: attachment; filename="${name}"`, '', b64(fs.readFileSync(file)));
    }
    lines.push(`--${mixed}--`, '');
    return lines.join('\r\n');
}

export function emailHtml(body: string, images: string[]): string {
    const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const paras = body.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n');
    const imgs = images.map(i => `<p><img src="${esc(i)}" alt="Screenshot of the concept preview" style="max-width:100%;border:1px solid #ddd;border-radius:8px"></p>`).join('\n');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Draft email</title></head><body style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;margin:24px auto;color:#1e293b;line-height:1.55">\n<p style="background:#fef3c7;padding:8px 12px;border-radius:6px"><b>DRAFT — not sent.</b> Review, edit and send it yourself.</p>\n${paras}\n${imgs}\n</body></html>`;
}

/** Shown with every draft and call task. Not legal advice. */
export function complianceNotes(channel: 'email' | 'call'): string {
    return [
        '# Before you send or call (not legal advice)',
        '',
        '- **PDPA (Singapore)**: use only business contact details the business published itself; keep only what you need; tell people how to opt out and honour it.',
        channel === 'email'
            ? '- **Spam Control Act**: rules apply to unsolicited commercial electronic messages, especially when sent in bulk. Send individually, be truthful in the subject and sender, include a working unsubscribe or opt-out, and check whether an "<ADV>" subject label is required for your situation.'
            : '- **Do Not Call (DNC) Registry**: marketing calls or texts to Singapore numbers may require a DNC check first, with business-to-business exceptions in some cases. Check the PDPC guidance for your situation before calling.',
        '- Say clearly who you are, that the website is a concept preview you made, and that there is no obligation.',
        '- Do not use the business\'s images or text publicly without permission; the preview is for a private pitch only.',
        '- If unsure, check the PDPC website or get advice.',
        '',
    ].join('\n');
}

/** Visible placeholder used everywhere for unknown facts, so nothing invented slips through. */
export const PLACEHOLDER_RE = /\[\[PLACEHOLDER:[^\]]*\]\]/g;

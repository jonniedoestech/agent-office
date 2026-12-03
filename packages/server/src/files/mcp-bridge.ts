/**
 * MCP stdio server started by `claude -p` for one agent call. It has NO file logic and no file access of its own:
 * each tool call is forwarded to the office server (OFFICE_FILES_URL) with this call's token, and the server decides.
 * Dependency-free: newline-delimited JSON-RPC 2.0 as used by MCP over stdio.
 */
import readline from 'readline';
import { FILE_TOOLS } from './fileTools';

const url = process.env.OFFICE_FILES_URL || '';
const token = process.env.OFFICE_FILES_TOKEN || '';
const allowed = new Set((process.env.OFFICE_FILES_TOOLS || '').split(',').filter(Boolean));

const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + '\n');
const reply = (id: unknown, result: unknown) => send({ jsonrpc: '2.0', id, result });

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg?.id === undefined || msg.id === null) return; // notifications need no answer
    try {
        if (msg.method === 'initialize') {
            return reply(msg.id, { protocolVersion: msg.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'office_files', version: '1.0.0' } });
        }
        if (msg.method === 'tools/list') {
            return reply(msg.id, { tools: FILE_TOOLS.filter(t => allowed.has(t.name)) });
        }
        if (msg.method === 'tools/call') {
            const name = String(msg.params?.name || '');
            if (!allowed.has(name)) return reply(msg.id, { content: [{ type: 'text', text: 'BLOCKED: tool not available' }], isError: true });
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
                body: JSON.stringify({ tool: name, args: msg.params?.arguments || {} }),
            });
            const out = await res.json().catch(() => ({ ok: false, text: `ERROR: office server answered ${res.status}` })) as { ok: boolean; text: string };
            return reply(msg.id, { content: [{ type: 'text', text: out.text }], isError: !out.ok });
        }
        if (msg.method === 'ping') return reply(msg.id, {});
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } });
    } catch (e: any) {
        reply(msg.id, { content: [{ type: 'text', text: `ERROR: ${e?.message || e}` }], isError: true });
    }
});

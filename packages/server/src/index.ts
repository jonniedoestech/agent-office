import express from 'express';
import { Server } from 'colyseus';
import { createServer } from 'http';
import { OfficeRoom } from './rooms/OfficeRoom';

// Setup Express
const app = express();
app.use(express.json({ limit: '200mb' })); // file contents are not size-limited

// Basic REST API for Office Management
app.get('/api/offices', (req, res) => {
    res.json({ status: 'ok', offices: [] });
});

app.post('/api/vote-chaos', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    if (!room) {
        res.status(503).json({ ok: false, error: 'No active office room.' });
        return;
    }
    const { event, voterId } = req.body || {};
    const result = room.registerAudienceVote(event || 'server_outage', voterId);
    res.json({ ok: true, ...result });
});

app.get('/api/episode-recap', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    if (!room) {
        res.status(503).json({ ok: false, error: 'No active office room.' });
        return;
    }
    res.json({ ok: true, recap: room.getEpisodeRecap() });
});

// Levels for the UI before it joins a room (read-only list + which one is active).
app.get('/api/levels', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json(OfficeRoom.levelsPayload());
});

// Office file tools: called only by the MCP bridge that `claude` starts for an agent call. Loopback only, and each
// request must carry that call's token; the room re-checks the agent's rights on every request.
app.post('/internal/files', async (req, res) => {
    const ip = req.socket.remoteAddress || '';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) { res.status(403).json({ ok: false, text: 'BLOCKED: local only' }); return; }
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const room = OfficeRoom.findByFileToken(token);
    if (!room) { res.json({ ok: false, text: 'BLOCKED: invalid or expired file-tool token' }); return; }
    res.json(await room.handleFileTool(token, String(req.body?.tool || ''), req.body?.args || {}));
});

// Create HTTP and Colyseus server
const httpServer = createServer(app);
const colyseusServer = new Server({
    server: httpServer,
});

// Define Rooms
// One room per level of the building (the UI joins with { level }).
colyseusServer.define('office', OfficeRoom).filterBy(['level']);

// Start listening
const PORT = Number(process.env.PORT || 3000);
colyseusServer.listen(PORT).then(() => {
    console.log(`[Server] AgentOffice Engine listening on ws://localhost:${PORT}`);
});

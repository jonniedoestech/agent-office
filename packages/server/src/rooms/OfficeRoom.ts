import { Room, Client } from 'colyseus';
import { OfficeState } from '../schema/OfficeState';
import { Agent, Office, OfficeConfig, Decision, MemoryEntry } from '@agent-office/core';
import { ClaudeCliAdapter } from '@agent-office/adapters';
import { loadConfig, classifyTaskTier, isTier, AgentSpec, Tier, HIGHEST_TIER } from '../config';
import { TaskRow, AgentProfile } from '../memory/MemoryStore';
import { ToolExecutor } from '../tools/ToolExecutor';
import { MemoryStore } from '../memory/MemoryStore';

interface HighlightEvent {
    type: string;
    title: string;
    body: string;
    agentId?: string | null;
    scenario: string;
    time: string;
}

interface RelationshipEdge {
    a: string;
    b: string;
    score: number;
    status: 'alliance' | 'neutral' | 'rivalry';
    updatedAt: string;
}

export class OfficeRoom extends Room<OfficeState> {
    private static activeRoom: OfficeRoom | null = null;

    maxClients = 100;
    private office!: Office;
    private demoTickCount = 0;
    private coreAgents: Map<string, Agent> = new Map();
    private thinkingLocks: Map<string, boolean> = new Map();
    private cfg = loadConfig();
    private adapter = new ClaudeCliAdapter({
        bin: this.cfg.claudeBin,
        concurrency: this.cfg.limits.concurrency,
        timeoutMs: this.cfg.limits.callTimeoutMs,
        maxBudgetUsdPerCall: this.cfg.limits.maxBudgetUsdPerCall,
    });
    private agentSpecs: Map<string, AgentSpec> = new Map();
    private taskQueues: Map<string, number[]> = new Map();
    private taskTitles: Map<number, string> = new Map();
    private steps: Map<string, number> = new Map();
    private lastThink: Map<string, number> = new Map();
    private summaries: Map<string, string> = new Map();
    private capNotified: Set<string> = new Set();
    private usage = { calls: 0, costUsd: 0, byModel: {} as Record<string, { calls: number; inTok: number; outTok: number }> };
    private paused = false;
    private playerId = '';
    private lastPlayerMove = 0;
    private toolExecutor = new ToolExecutor();
    private memoryStore = new MemoryStore();
    private sessionId = `session_${Date.now()}`;
    private currentScenario = 'Free Play';
    private highlights: HighlightEvent[] = [];
    private chaosHistory: Array<{ event: string; label: string; time: string }> = [];
    private relationships: Map<string, RelationshipEdge> = new Map();
    private audienceVotes: Record<string, number> = {};
    private currentLayout: any[] = [];

    // Furniture interaction points: named locations agents can walk to
    private furnitureTargets: Record<string, { x: number; y: number; type: string }> = {
        'alice-desk': { x: 5, y: 18, type: 'desk' },
        'bob-desk': { x: 5, y: 23, type: 'desk' },
        'meeting-table': { x: 10, y: 5, type: 'table' },
        'coffee-machine': { x: 25, y: 25, type: 'appliance' },
        'whiteboard': { x: 17, y: 3, type: 'board' },
        'water-cooler': { x: 28, y: 27, type: 'appliance' },
        'bookshelf': { x: 32, y: 12, type: 'furniture' },
        'beanbag': { x: 28, y: 6, type: 'seating' },
        // Extra desks for dynamically hired agents
        'hire_0-desk': { x: 15, y: 18, type: 'desk' },
        'hire_1-desk': { x: 15, y: 23, type: 'desk' },
        'hire_2-desk': { x: 25, y: 18, type: 'desk' },
        'hire_3-desk': { x: 25, y: 8, type: 'desk' },
        'hire_4-desk': { x: 32, y: 18, type: 'desk' },
    };

    static getActiveRoom(): OfficeRoom | null {
        return OfficeRoom.activeRoom;
    }

    async onCreate(options: any) {
        OfficeRoom.activeRoom = this;
        this.setState(new OfficeState());

        // Initialize memory store
        await this.memoryStore.initialize();

        const config: OfficeConfig = {
            name: options.name || 'Startup HQ',
            grid: { width: 40, height: 40, tileSize: 16 },
            rooms: [],
            furniture: [],
            spawnPoints: [{ x: 10, y: 10 }],
            zones: []
        };
        this.office = new Office(config);

        // Setup agents from config/claude.config.json (roster, tiers, briefs)
        console.log(`[Claude] Config: ${this.cfg.path}`);
        console.log(`[Claude] Tiers: ${Object.entries(this.cfg.models).map(([t, m]) => `${t}=${m}`).join(', ')}`);
        // Roster: config agents seed SQLite (agent_profiles) once; after that the UI edits the DB.
        await this.memoryStore.seedAgents(this.cfg.agents);
        for (const profile of await this.memoryStore.listAgents()) this.agentSpecs.set(profile.id, this.toSpec(profile));
        for (const spec of [...this.agentSpecs.values()]) await this.spawnAgent(spec);
        this.refreshPrompts();
        this.spawnPlayer();

        // Resume open tasks persisted from a previous run.
        for (const t of await this.memoryStore.getOpenTasks()) {
            if (t.assigned_to && this.coreAgents.has(t.assigned_to)) this.enqueueTask(t.assigned_to, t.id, t.title);
        }

        this.rebuildRelationshipGraph();
        const savedLayout = await this.memoryStore.loadLayout('default');
        this.currentLayout = Array.isArray(savedLayout) ? savedLayout : [];

        // ─── MESSAGE HANDLERS ───

        this.onMessage('command', (client, message) => {
            console.log(`Command from ${client.sessionId}:`, message);
        });

        this.onMessage('chat', (client, message) => {
            const text = String(message?.text || '').slice(0, 1000);
            this.broadcast('chat', { sender: 'User', text });
            // "@Name message" talks to an agent directly (names may contain spaces, e.g. "@Mr Lee").
            const lower = text.toLowerCase();
            for (const spec of this.agentSpecs.values()) {
                for (const handle of [spec.name, spec.id]) {
                    const prefix = `@${handle.toLowerCase()} `;
                    if (lower.startsWith(prefix)) {
                        const body = text.slice(prefix.length).trim();
                        if (body) this.coreAgents.get(spec.id)?.receiveMessage({ from: 'User', to: spec.name, content: body, timestamp: this.state.officeTime });
                        return;
                    }
                }
            }
        });

        this.onMessage('start-scenario', (client, message) => {
            const scenarioName = String(message?.scenario || 'Free Play');
            this.currentScenario = scenarioName;
            this.applyScenarioKickoff(scenarioName);
        });

        this.onMessage('trigger-chaos', (client, message) => {
            const eventName = String(message?.event || 'minor_outage');
            this.applyChaosEvent(eventName);
        });

        // UI-driven task assignment: { title, agentId?, tier? }
        this.onMessage('assign-task', async (client, message) => {
            const title = String(message?.title || '').trim().slice(0, 300);
            if (!title) return;
            const tier = classifyTaskTier(this.cfg, title, message?.tier);
            const targetId = message?.agentId && this.coreAgents.has(message.agentId) ? String(message.agentId) : this.autoAssignAgent(tier);
            console.log(`[TaskBoard] "${title}" -> ${targetId} (tier ${tier})`);
            await this.createAndAssignTask(title, targetId, tier, null);
        });

        // UI panels subscribe after join; resend roster, tasks and usage on request.
        this.onMessage('sync-request', async (client) => {
            client.send('tasks-sync', await this.memoryStore.getTasks());
            client.send('agents-sync', this.rosterPayload());
            client.send('usage-update', this.usagePayload());
        });

        // Create or edit an agent from the UI: { id?, name, role, brief, tier, reportsTo? }
        this.onMessage('agent-save', async (client, message) => {
            try {
                const saved = await this.saveAgent(message || {});
                client.send('agent-saved', { ok: true, id: saved.id });
            } catch (e: any) {
                client.send('agent-saved', { ok: false, error: e?.message || String(e) });
            }
        });

        // Player character (Jon): arrow-key movement only, never calls an LLM.
        this.onMessage('player-move', (client, message) => {
            const st = this.playerId ? this.state.agents.get(this.playerId) : undefined;
            const dir = String(message?.dir || '');
            const delta: Record<string, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
            if (!st || !delta[dir]) return;
            const now = Date.now();
            if (now - this.lastPlayerMove < 40) return; // simple rate limit
            this.lastPlayerMove = now;
            st.x = Math.max(2, Math.min(36, st.x + delta[dir][0]));
            st.y = Math.max(2, Math.min(36, st.y + delta[dir][1]));
            st.direction = dir as any;
        });

        // Resume after the step/budget caps paused the office.
        this.onMessage('reset-budget', () => {
            this.paused = false;
            this.capNotified.clear();
            this.usage = { calls: 0, costUsd: 0, byModel: {} };
            this.steps.forEach((_, id) => { this.steps.set(id, 0); const s = this.state.agents.get(id); if (s) s.steps = 0; });
            this.broadcast('chat', { sender: 'System', text: '▶️ Budget and step counters reset. Agents resumed.' });
            this.broadcastUsage();
        });

        // Save office layout from editor
        this.onMessage('save-layout', async (client, message) => {
            const layoutName = message.name || 'default';
            const layout = Array.isArray(message.layout) ? message.layout : [];
            await this.memoryStore.saveLayout(layoutName, JSON.stringify(layout));
            this.currentLayout = layout;
            this.broadcast('layout-sync', { name: layoutName, layout: this.currentLayout });
            this.broadcast('chat', { sender: 'System', text: '✅ Office layout saved!' });
        });

        // Start Simulation Loop
        this.setSimulationInterval((delta) => this.update(delta), 100);
    }

    // ─── ROSTER (agents editable from the UI, persisted in agent_profiles) ───

    private toSpec(p: AgentProfile): AgentSpec {
        const tier: Tier = p.head ? HIGHEST_TIER : isTier(p.tier) ? p.tier : 'haiku';
        return {
            id: p.id, name: p.name, role: p.role, brief: p.brief, tier,
            manager: !!p.manager || !!p.head, head: !!p.head, reportsTo: p.reportsTo, x: p.x, y: p.y,
        };
    }

    /** Persona + place in the hierarchy. Rebuilt whenever the roster changes. */
    private systemPromptFor(spec: AgentSpec): string {
        const parts = [spec.brief];
        if (spec.head) parts.push('You are the head of the whole office: you oversee everyone and can assign work to any teammate.');
        const boss = spec.reportsTo ? this.agentSpecs.get(spec.reportsTo)?.name : undefined;
        if (boss) parts.push(`You report to ${boss}.`);
        const reports = [...this.agentSpecs.values()].filter(s => s.reportsTo === spec.id).map(s => s.name);
        if (reports.length) parts.push(`Your direct reports: ${reports.join(', ')}.`);
        return parts.join(' ');
    }

    private refreshPrompts() {
        for (const [id, agent] of this.coreAgents) {
            const spec = this.agentSpecs.get(id);
            if (spec) agent.config.inference.systemPrompt = this.systemPromptFor(spec);
        }
    }

    /** Create the agent in the running office, or apply edits to an existing one (no rebuild needed). */
    private async spawnAgent(spec: AgentSpec) {
        this.agentSpecs.set(spec.id, spec);
        const model = this.cfg.models[spec.tier];
        const existing = this.coreAgents.get(spec.id);
        if (existing) {
            existing.config.name = spec.name;
            existing.config.role = spec.role;
            existing.config.inference.tier = spec.tier;
            existing.config.inference.model = model;
            const st = this.state.agents.get(spec.id);
            if (st) { st.name = spec.name; st.model = model; }
            return;
        }
        this.state.createAgent(spec.id, spec.name);
        const st = this.state.agents.get(spec.id);
        if (st) { st.x = spec.x; st.y = spec.y; st.model = model; }

        const coreAgent = new Agent({
            id: spec.id, name: spec.name, role: spec.role, avatar: 'sprite.png',
            inference: { provider: 'claude-cli', tier: spec.tier, model, systemPrompt: spec.brief },
            personality: {
                traits: { openness: 0.8, conscientiousness: 0.9, extraversion: 0.6, agreeableness: 0.7, neuroticism: 0.1 },
                communicationStyle: spec.role === 'Engineer' ? 'technical' : 'casual',
                workHours: { start: '09:00', end: '17:00' },
                breakFrequency: 120
            },
            capabilities: [],
            memory: { shortTermLimit: 20 }
        });
        coreAgent.setInferenceAdapter(this.adapter);
        await coreAgent.initialize();
        this.coreAgents.set(spec.id, coreAgent);
        this.thinkingLocks.set(spec.id, false);
        this.steps.set(spec.id, 0);
        if (!this.taskQueues.has(spec.id)) this.taskQueues.set(spec.id, []);
        this.summaries.set(spec.id, (await this.memoryStore.getSummary(spec.id)).summary);
        this.furnitureTargets[`${spec.id}-desk`] = { x: spec.x, y: spec.y, type: 'desk' };
        console.log(`[Claude] Agent ${spec.name} (${spec.role}) tier=${spec.tier}${spec.head ? ' [head]' : ''}${spec.reportsTo ? ` reportsTo=${spec.reportsTo}` : ''}`);
    }

    private freeDesk(): { x: number; y: number } {
        const taken = [...this.agentSpecs.values()].map(s => ({ x: s.x, y: s.y }));
        const candidates = [
            [15, 18], [15, 23], [25, 18], [32, 18], [32, 8], [12, 28], [20, 28], [30, 24], [8, 12], [32, 28],
        ];
        for (const [x, y] of candidates) {
            if (!taken.some(t => Math.abs(t.x - x) + Math.abs(t.y - y) < 3)) return { x, y };
        }
        return { x: 4 + (taken.length * 3) % 30, y: 30 };
    }

    private async saveAgent(msg: any): Promise<AgentSpec> {
        const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
        const name = clean(msg.name, 40);
        const role = clean(msg.role, 60);
        const brief = String(msg.brief ?? '').trim().slice(0, 600);
        if (!name) throw new Error('Name is required.');
        if (!role) throw new Error('Role is required.');
        const id = msg.id && this.agentSpecs.has(String(msg.id)) ? String(msg.id) : undefined;
        const clash = [...this.agentSpecs.values()].find(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase());
        if (clash || name.toLowerCase() === (this.cfg.player?.name || 'jon').toLowerCase()) throw new Error(`Name "${name}" is already taken.`);
        let reportsTo = msg.reportsTo && this.agentSpecs.has(String(msg.reportsTo)) ? String(msg.reportsTo) : undefined;
        if (reportsTo === id) reportsTo = undefined;

        const prev = id ? this.agentSpecs.get(id)! : undefined;
        if (prev?.head) reportsTo = undefined; // the head reports to no one
        const newId = id || this.uniqueId(name);
        const pos = prev ? { x: prev.x, y: prev.y } : this.freeDesk();
        const profile: AgentProfile = {
            id: newId, name, role, brief: brief || `You are the office ${role}.`,
            tier: isTier(msg.tier) ? msg.tier : prev?.tier || 'haiku',
            manager: prev?.manager, head: prev?.head, reportsTo, x: pos.x, y: pos.y,
        };
        await this.memoryStore.upsertAgent(profile);
        const spec = this.toSpec(profile);
        await this.spawnAgent(spec);
        this.refreshPrompts();
        this.broadcast('agents-sync', this.rosterPayload());
        this.broadcast('chat', { sender: 'System', text: prev ? `✏️ Updated ${name} (${role}, ${spec.tier})` : `👋 ${name} joined as ${role} (${spec.tier})` });
        return spec;
    }

    private uniqueId(name: string): string {
        const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'agent';
        let id = base;
        for (let i = 2; this.agentSpecs.has(id) || id === this.playerId; i++) id = `${base}-${i}`;
        return id;
    }

    private rosterPayload() {
        return [...this.agentSpecs.values()].map(s => ({
            id: s.id, name: s.name, role: s.role, tier: s.tier, brief: s.brief,
            reportsTo: s.reportsTo || null, head: !!s.head, manager: !!s.manager,
        }));
    }

    private spawnPlayer() {
        const p = this.cfg.player || { id: 'jon', name: 'Jon', x: 18, y: 20 };
        this.playerId = p.id;
        this.state.createAgent(p.id, p.name);
        const st = this.state.agents.get(p.id);
        if (st) { st.x = p.x; st.y = p.y; st.model = 'player'; st.action = 'idle'; }
    }

    /** Auto-assign: opus-tier work goes to the head (else a manager); otherwise the least-busy non-manager. */
    private autoAssignAgent(tier: Tier): string {
        const specs = [...this.agentSpecs.values()];
        const manager = specs.find(s => s.head) || specs.find(s => s.manager) || specs[0];
        if (tier === 'opus') return manager.id;
        const workers = specs.filter(s => !s.manager);
        if (workers.length === 0) return manager.id;
        workers.sort((a, b) => (this.taskQueues.get(a.id)?.length || 0) - (this.taskQueues.get(b.id)?.length || 0));
        return workers[0].id;
    }

    private enqueueTask(agentId: string, taskId: number, title: string) {
        const q = this.taskQueues.get(agentId) || [];
        if (!q.includes(taskId)) q.push(taskId);
        this.taskQueues.set(agentId, q);
        this.taskTitles.set(taskId, title);
        this.refreshCurrentTask(agentId);
    }

    private dequeueTask(agentId: string, taskId: number) {
        const q = (this.taskQueues.get(agentId) || []).filter(id => id !== taskId);
        this.taskQueues.set(agentId, q);
        this.refreshCurrentTask(agentId);
    }

    private refreshCurrentTask(agentId: string) {
        const head = this.taskQueues.get(agentId)?.[0];
        const title = head ? this.taskTitles.get(head) || '' : '';
        const agent = this.coreAgents.get(agentId);
        const st = this.state.agents.get(agentId);
        if (agent) agent.currentTask = title;
        if (st) { st.currentTask = title; if (!title) st.action = 'idle'; }
    }

    private async createAndAssignTask(title: string, agentId: string, tier: Tier, createdBy: string | null) {
        const id = await this.memoryStore.createTask(title, agentId, tier, createdBy);
        this.enqueueTask(agentId, id, title);
        const name = this.agentSpecs.get(agentId)?.name || agentId;
        const by = createdBy ? this.agentSpecs.get(createdBy)?.name || createdBy : 'User';
        this.broadcast('chat', { sender: 'System', text: `📋 #${id} "${title}" -> ${name} [${tier}] (by ${by})` });
        this.broadcast('task-update', { id, agentId, agentName: name, task: title, status: 'in_progress', tier, createdBy });
        return id;
    }

    private findAgentIdByName(name?: string): string | undefined {
        const n = (name || '').trim().toLowerCase();
        for (const [id, s] of this.agentSpecs) if (s.name.toLowerCase() === n || id === n) return id;
        return undefined;
    }

    /** Event-driven: an agent only thinks when it has a task or unread messages, within step/budget caps. */
    private maybeThink(id: string) {
        if (this.paused || this.thinkingLocks.get(id)) return;
        const agent = this.coreAgents.get(id);
        if (!agent) return;
        const hasWork = (this.taskQueues.get(id)?.length || 0) > 0 || agent.inbox.length > 0;
        if (!hasWork) return;
        if (Date.now() - (this.lastThink.get(id) || 0) < this.cfg.limits.minThinkGapMs) return;

        const L = this.cfg.limits;
        if (this.usage.costUsd >= L.sessionBudgetUsd) {
            this.paused = true;
            this.broadcast('chat', { sender: 'System', text: `⏸️ Session budget $${L.sessionBudgetUsd} reached. Office paused (Resume in Task Board).` });
            this.broadcastUsage();
            return;
        }
        if ((this.steps.get(id) || 0) >= L.maxStepsPerAgent) {
            if (!this.capNotified.has(id)) {
                this.capNotified.add(id);
                this.broadcast('chat', { sender: 'System', text: `⏸️ ${agent.config.name} hit the ${L.maxStepsPerAgent}-step cap.` });
                if ([...this.coreAgents.keys()].every(a => (this.steps.get(a) || 0) >= L.maxStepsPerAgent)) this.paused = true;
                this.broadcastUsage();
            }
            return;
        }

        this.thinkingLocks.set(id, true);
        this.lastThink.set(id, Date.now());
        this.runStep(id)
            .catch(err => console.error(`[Agent ${id}] step error:`, err))
            .finally(() => { this.lastThink.set(id, Date.now()); this.thinkingLocks.set(id, false); });
    }

    private recordUsage(who: string, purpose: string, tier: Tier, meta: { model: string; costUsd: number; inTok: number; outTok: number }) {
        this.usage.calls++;
        this.usage.costUsd += meta.costUsd;
        const m = this.usage.byModel[meta.model] || (this.usage.byModel[meta.model] = { calls: 0, inTok: 0, outTok: 0 });
        m.calls++; m.inTok += meta.inTok; m.outTok += meta.outTok;
        console.log(`[LLM] ${who} ${purpose} tier=${tier} model=${meta.model} in=${meta.inTok} out=${meta.outTok} cost=$${meta.costUsd.toFixed(4)} total=$${this.usage.costUsd.toFixed(4)}`);
    }

    private broadcastUsage() {
        this.broadcast('usage-update', this.usagePayload());
    }

    private usagePayload() {
        return {
            calls: this.usage.calls,
            costUsd: Number(this.usage.costUsd.toFixed(4)),
            sessionBudgetUsd: this.cfg.limits.sessionBudgetUsd,
            byModel: this.usage.byModel,
            steps: Object.fromEntries(this.steps),
            maxStepsPerAgent: this.cfg.limits.maxStepsPerAgent,
            paused: this.paused,
        };
    }

    private remember(agentId: string, content: string, type: MemoryEntry['type'], importance: number) {
        return this.memoryStore.saveMemory(agentId, { content: content.slice(0, 500), type, timestamp: this.state.officeTime, importance }, this.sessionId);
    }

    private async runStep(id: string) {
        const agent = this.coreAgents.get(id)!;
        const spec = this.agentSpecs.get(id)!;
        const st = this.state.agents.get(id);
        const L = this.cfg.limits;

        const taskId = this.taskQueues.get(id)?.[0];
        const task = taskId ? await this.memoryStore.getTask(taskId) : undefined;
        const tier: Tier = task && isTier(task.tier) ? task.tier : spec.tier;
        const model = this.cfg.models[tier];
        const step = task ? await this.memoryStore.incrementTaskSteps(task.id, model) : 0;

        const inbox = agent.getUnreadMessages();
        agent.clearInbox();
        for (const m of inbox) await this.remember(id, `${m.from} said: ${m.content}`, 'conversation', 0.6);

        const recent = await this.memoryStore.loadRecentMemories(id, L.keepRecentMemories);
        const teammates = [...this.agentSpecs.values()].filter(s => s.id !== id).map(s => ({ name: s.name, role: s.role, distance: 0 }));
        if (st) { st.model = model; st.thought = `thinking on ${tier}...`; }

        const decision = await agent.think({
            time: this.state.officeTime,
            location: st ? `${st.x},${st.y}` : '',
            nearbyAgents: teammates,
            currentTask: task ? {
                id: task.id, title: task.title, step, maxSteps: L.maxStepsPerTask,
                createdBy: task.created_by ? this.agentSpecs.get(task.created_by)?.name || task.created_by : 'User',
            } : null,
            recentMessages: inbox,
            memories: recent.map(m => `[${m.type}] ${m.content.slice(0, 200)}`),
            summary: this.summaries.get(id),
        }, model);

        const n = (this.steps.get(id) || 0) + 1;
        this.steps.set(id, n);
        if (st) st.steps = n;
        if (decision.meta) this.recordUsage(spec.name, task ? `task#${task.id}` : 'reply', tier, decision.meta);

        if (decision.error) {
            console.error(`[Agent ${spec.name}] ${decision.error}`);
            this.broadcast('chat', { sender: 'System', text: `⚠️ ${spec.name}: ${decision.error.slice(0, 160)}` });
        } else {
            if (st) {
                st.thought = decision.thought;
                st.action = decision.action === 'complete' ? 'work' : decision.action === 'delegate' ? 'talk' : decision.action;
            }
            await this.applyDecision(id, decision, task);
        }

        // Hard stop for a task that ran out of steps.
        if (task && this.taskQueues.get(id)?.includes(task.id) && step >= L.maxStepsPerTask) {
            await this.finishTask(id, task.id, task.title, task.created_by, 'blocked', `Stopped: step limit (${L.maxStepsPerTask}) reached.`, model);
        }

        await this.maybeSummarise(id);
        this.broadcastUsage();
    }

    private async applyDecision(id: string, d: Decision, task?: TaskRow) {
        const spec = this.agentSpecs.get(id)!;
        if (d.action === 'talk' && d.message) {
            const targetId = this.findAgentIdByName(d.target);
            const to = targetId ? this.agentSpecs.get(targetId)!.name : (d.target || 'everyone');
            this.broadcast('chat', { sender: spec.name, text: `💬 (to ${to}): ${d.message}` });
            await this.remember(id, `Said to ${to}: ${d.message}`, 'conversation', 0.6);
            if (targetId && targetId !== id) {
                this.coreAgents.get(targetId)!.receiveMessage({ from: spec.name, to, content: d.message, timestamp: this.state.officeTime });
                this.updateRelationship(id, targetId, 0.05);
            }
        } else if (d.action === 'delegate' && d.task) {
            const assignee = this.findAgentIdByName(d.task.assignee);
            if (!assignee || assignee === id) {
                this.broadcast('chat', { sender: 'System', text: `⚠️ ${spec.name} tried to delegate to unknown/self "${d.task.assignee}".` });
                return;
            }
            const tier = classifyTaskTier(this.cfg, d.task.title);
            const newId = await this.createAndAssignTask(d.task.title, assignee, tier, id);
            await this.remember(id, `Delegated #${newId} "${d.task.title}" to ${this.agentSpecs.get(assignee)!.name}`, 'task_result', 0.8);
        } else if (d.action === 'complete') {
            const result = String(d.message || d.thought || '').slice(0, this.cfg.limits.maxResultChars);
            if (task) {
                await this.finishTask(id, task.id, task.title, task.created_by, 'completed', result, d.meta?.model || task.model || '');
            } else if (result) {
                this.broadcast('chat', { sender: spec.name, text: `💬 ${result}` });
                await this.remember(id, `Replied: ${result}`, 'conversation', 0.6);
            }
        } else if (d.action === 'delegate') {
            this.broadcast('chat', { sender: 'System', text: `⚠️ ${spec.name} tried to delegate without a task title.` });
        }
    }

    private async finishTask(agentId: string, taskId: number, title: string, createdBy: string | null, status: 'completed' | 'blocked', result: string, model: string) {
        const spec = this.agentSpecs.get(agentId)!;
        await this.memoryStore.finishTask(taskId, status, result);
        this.dequeueTask(agentId, taskId);
        const row = await this.memoryStore.getTask(taskId);
        this.broadcast('task-update', { id: taskId, agentId, agentName: spec.name, task: title, status, tier: row?.tier, model: row?.model || model, result, createdBy });
        this.broadcast('chat', { sender: spec.name, text: `${status === 'completed' ? '✅' : '⛔'} #${taskId} "${title}" ${status}` });
        const requester = createdBy ? this.agentSpecs.get(createdBy)?.name || createdBy : 'User';
        await this.remember(agentId, `Task #${taskId} "${title}" for ${requester} ${status}: ${result.slice(0, 200)}`, 'task_result', 0.9);
        if (createdBy && this.coreAgents.has(createdBy)) {
            this.coreAgents.get(createdBy)!.receiveMessage({
                from: spec.name, to: this.agentSpecs.get(createdBy)!.name,
                content: `Task #${taskId} "${title}" ${status}: ${result.slice(0, 600)}`,
                timestamp: this.state.officeTime,
            });
        }
    }

    /** Fold older raw memories into a short rolling summary (cheap tier) so prompts stay small. */
    private async maybeSummarise(id: string) {
        const L = this.cfg.limits;
        const { summary, lastMemoryId } = await this.memoryStore.getSummary(id);
        const rows = await this.memoryStore.getUnsummarised(id, lastMemoryId);
        if (rows.length < L.summariseAfterMemories) return;
        const fold = rows.slice(0, rows.length - L.keepRecentMemories);
        const tier = this.cfg.routing.summaryTier;
        try {
            const res = await this.adapter.complete({
                model: this.cfg.models[tier],
                messages: [
                    { role: 'system', content: 'Compress an office agent\'s memory into plain text, max 80 words. Keep facts, decisions, open commitments and names. No preamble.' },
                    { role: 'user', content: `Previous summary: ${summary || 'none'}\nNew events:\n${fold.map(r => `- [${r.type}] ${r.content.slice(0, 300)}`).join('\n')}` },
                ],
            });
            const text = res.content.trim().slice(0, 800);
            await this.memoryStore.saveSummary(id, text, fold[fold.length - 1].id);
            this.summaries.set(id, text);
            this.recordUsage(this.agentSpecs.get(id)?.name || id, 'summary', tier, { model: res.model || this.cfg.models[tier], costUsd: res.costUsd || 0, inTok: res.usage.prompt, outTok: res.usage.completion });
        } catch (e: any) {
            console.error(`[Memory] summary failed for ${id}: ${e.message}`);
        }
    }

    async update(delta: number) {
        if (Math.random() < 0.02) {
            console.log(`[Server] Agents: ${this.state.agents.size} | Session: ${this.sessionId}`);
        }

        this.state.officeTime = new Date().toISOString();

        // ─── AGENT THINK CYCLE (event-driven, capped) ───
        this.coreAgents.forEach((_, id) => this.maybeThink(id));

        // ─── FURNITURE INTERACTION PATHFINDING ───
        // Office grid boundaries (agents must stay inside)
        const BOUNDS = { minX: 2, maxX: 36, minY: 2, maxY: 36 };
        const clamp = (agent: any) => {
            agent.x = Math.max(BOUNDS.minX, Math.min(BOUNDS.maxX, agent.x));
            agent.y = Math.max(BOUNDS.minY, Math.min(BOUNDS.maxY, agent.y));
        };

        this.demoTickCount++;
        if (this.demoTickCount >= 5) {
            this.demoTickCount = 0;
            this.state.agents.forEach((agent, key) => {
                if (key === this.playerId) return; // Jon is moved only by the keyboard
                // Default targets: agent's own desk chair
                const deskKey = `${key}-desk`;
                const target = this.furnitureTargets[deskKey] || { x: 5, y: 18 };

                // If agent action is 'talk', move towards the other agent instead
                if (agent.action === 'talk') {
                    let closest: { x: number; y: number } | null = null;
                    let minDist = Infinity;
                    this.state.agents.forEach((other, otherKey) => {
                        if (otherKey === key || otherKey === this.playerId) return;
                        const dist = Math.abs(agent.x - other.x) + Math.abs(agent.y - other.y);
                        if (dist < minDist) { minDist = dist; closest = { x: other.x, y: other.y + 2 }; }
                    });
                    if (closest && minDist > 2) {
                        const c = closest as { x: number; y: number };
                        if (agent.x < c.x) agent.x += 1;
                        else if (agent.x > c.x) agent.x -= 1;
                        else if (agent.y < c.y) agent.y += 1;
                        else if (agent.y > c.y) agent.y -= 1;
                        clamp(agent);
                        return;
                    }
                }

                // Walk to desk/furniture target
                if (agent.x < target.x) agent.x += 1;
                else if (agent.x > target.x) agent.x -= 1;
                else if (agent.y < target.y) agent.y += 1;
                else if (agent.y > target.y) agent.y -= 1;
                clamp(agent);

                // Keep viral telemetry alive for UI overlays and highlights.
                this.updateAgentViralMetrics(key, agent.action);
            });
        }
    }

    private clamp01(value: number): number {
        return Math.max(0, Math.min(1, value));
    }

    private emitHighlight(type: string, title: string, body: string, agentId?: string) {
        const payload: HighlightEvent = {
            type,
            title,
            body,
            agentId: agentId || null,
            scenario: this.currentScenario,
            time: this.state.officeTime
        };
        this.highlights = [payload, ...this.highlights].slice(0, 200);
        this.broadcast('highlight-event', payload);
    }

    private updateAgentViralMetrics(agentId: string, action: string) {
        const state = this.state.agents.get(agentId);
        if (!state) return;
        const jitter = (Math.random() - 0.5) * 0.03;
        const actionBoost =
            action === 'work' ? 0.015 :
                action === 'talk' ? 0.02 :
                    action === 'use_tool' ? 0.03 :
                        -0.005;

        state.momentum = this.clamp01(state.momentum + actionBoost + jitter);
        state.riskLevel = this.clamp01(state.riskLevel + (action === 'use_tool' ? 0.02 : -0.004) + jitter);
        state.mood = this.clamp01(state.mood + (action === 'talk' ? 0.02 : -0.002) + jitter);
        state.reputation = this.clamp01(state.reputation + (action === 'work' ? 0.015 : 0.001) + jitter / 2);
    }

    private applyScenarioKickoff(scenarioName: string) {
        this.broadcast('scenario-event', {
            type: 'scenario-started',
            scenario: scenarioName,
            time: this.state.officeTime
        });

        this.broadcast('chat', {
            sender: '🎬 Producer',
            text: `Scenario loaded: ${scenarioName}. Let the office drama begin.`
        });

        this.emitHighlight(
            'scenario',
            `Scenario: ${scenarioName}`,
            `The office switched into ${scenarioName} mode.`,
        );

        this.state.agents.forEach((agent, id) => {
            agent.momentum = this.clamp01(agent.momentum + 0.15);
            agent.riskLevel = this.clamp01(agent.riskLevel + 0.1);
            if (Math.random() < 0.4) {
                this.emitHighlight(
                    'character_arc',
                    `${agent.name} steps up`,
                    `${agent.name} is pushing hard as ${scenarioName} starts.`,
                    id
                );
            }
        });
    }

    private applyChaosEvent(eventName: string) {
        const chaosMap: Record<string, { label: string; moodDelta: number; riskDelta: number; momentumDelta: number }> = {
            server_outage: { label: 'Server Outage', moodDelta: -0.25, riskDelta: 0.35, momentumDelta: 0.1 },
            funding_cut: { label: 'Funding Cut', moodDelta: -0.2, riskDelta: 0.28, momentumDelta: -0.05 },
            surprise_launch: { label: 'Surprise Launch', moodDelta: 0.12, riskDelta: 0.22, momentumDelta: 0.25 },
            client_escalation: { label: 'Client Escalation', moodDelta: -0.1, riskDelta: 0.3, momentumDelta: 0.08 },
            viral_tweet: { label: 'Viral Tweet', moodDelta: 0.25, riskDelta: 0.12, momentumDelta: 0.3 }
        };

        const selected = chaosMap[eventName] || chaosMap.server_outage;
        this.chaosHistory = [
            { event: eventName, label: selected.label, time: this.state.officeTime },
            ...this.chaosHistory
        ].slice(0, 100);
        this.broadcast('scenario-event', {
            type: 'chaos-triggered',
            event: eventName,
            label: selected.label,
            time: this.state.officeTime
        });

        this.broadcast('chat', {
            sender: '⚠️ Chaos Engine',
            text: `${selected.label} hit the office. Everyone reacts in real-time.`
        });

        this.emitHighlight(
            'chaos',
            selected.label,
            `Chaos event "${selected.label}" changed team mood and risk levels.`
        );

        this.state.agents.forEach((agent, id) => {
            agent.mood = this.clamp01(agent.mood + selected.moodDelta + (Math.random() - 0.5) * 0.08);
            agent.riskLevel = this.clamp01(agent.riskLevel + selected.riskDelta + Math.random() * 0.08);
            agent.momentum = this.clamp01(agent.momentum + selected.momentumDelta + (Math.random() - 0.5) * 0.05);
            if (agent.riskLevel > 0.75) {
                this.emitHighlight(
                    'high_risk',
                    `${agent.name} is under pressure`,
                    `${agent.name}'s risk level spiked after ${selected.label}.`,
                    id
                );
            }
        });

        // Chaos can create alliances or rivalries.
        const ids = Array.from(this.state.agents.keys());
        for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
                const delta = (Math.random() - 0.5) * 0.35;
                this.updateRelationship(ids[i], ids[j], delta);
            }
        }
    }

    private relationshipKey(a: string, b: string): string {
        return [a, b].sort().join('::');
    }

    private statusFromScore(score: number): RelationshipEdge['status'] {
        if (score > 0.35) return 'alliance';
        if (score < -0.35) return 'rivalry';
        return 'neutral';
    }

    private rebuildRelationshipGraph() {
        const ids = Array.from(this.state.agents.keys());
        for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
                const key = this.relationshipKey(ids[i], ids[j]);
                if (!this.relationships.has(key)) {
                    this.relationships.set(key, {
                        a: ids[i],
                        b: ids[j],
                        score: 0,
                        status: 'neutral',
                        updatedAt: this.state.officeTime
                    });
                }
            }
        }
        this.emitRelationshipGraph();
    }

    private updateRelationship(a: string, b: string, delta: number) {
        const key = this.relationshipKey(a, b);
        const existing = this.relationships.get(key) || {
            a: [a, b].sort()[0],
            b: [a, b].sort()[1],
            score: 0,
            status: 'neutral' as const,
            updatedAt: this.state.officeTime
        };
        const score = Math.max(-1, Math.min(1, existing.score + delta));
        const updated: RelationshipEdge = {
            ...existing,
            score,
            status: this.statusFromScore(score),
            updatedAt: this.state.officeTime
        };
        this.relationships.set(key, updated);
        this.emitRelationshipGraph();
    }

    private emitRelationshipGraph() {
        this.broadcast('relationship-update', this.buildRelationshipPayload());
    }

    private buildRelationshipPayload() {
        const idToName: Record<string, string> = {};
        this.state.agents.forEach((agent, id) => {
            idToName[id] = agent.name;
        });
        return {
            edges: Array.from(this.relationships.values()).map((edge) => ({
                ...edge,
                aName: idToName[edge.a] || edge.a,
                bName: idToName[edge.b] || edge.b
            })),
            time: this.state.officeTime
        };
    }

    public registerAudienceVote(eventName: string, voterId?: string) {
        const normalized = String(eventName || 'server_outage');
        this.audienceVotes[normalized] = (this.audienceVotes[normalized] || 0) + 1;
        const totalVotes = Object.values(this.audienceVotes).reduce((sum, value) => sum + value, 0);
        const shouldTrigger = this.audienceVotes[normalized] >= 3 || totalVotes % 5 === 0;

        if (shouldTrigger) {
            this.applyChaosEvent(normalized);
            this.emitHighlight(
                'audience_vote',
                `Audience triggered ${normalized}`,
                `Viewers forced a ${normalized} chaos event.`
            );
            this.audienceVotes[normalized] = 0;
        }

        return {
            accepted: true,
            event: normalized,
            voterId: voterId || null,
            tally: this.audienceVotes[normalized] || 0,
            triggered: shouldTrigger
        };
    }

    public getEpisodeRecap() {
        const topHighlights = [...this.highlights].slice(0, 10);
        const leaderboard = Array.from(this.state.agents.entries()).map(([id, agent]) => {
            const impact = (
                agent.momentum * 0.35 +
                agent.reputation * 0.3 +
                agent.mood * 0.2 +
                (1 - agent.riskLevel) * 0.15
            );
            return {
                id,
                name: agent.name,
                action: agent.action,
                mood: agent.mood,
                reputation: agent.reputation,
                riskLevel: agent.riskLevel,
                momentum: agent.momentum,
                impact: Number(impact.toFixed(3))
            };
        }).sort((a, b) => b.impact - a.impact);

        const avgMomentum = leaderboard.length
            ? leaderboard.reduce((sum, item) => sum + item.momentum, 0) / leaderboard.length
            : 0;
        const avgRisk = leaderboard.length
            ? leaderboard.reduce((sum, item) => sum + item.riskLevel, 0) / leaderboard.length
            : 0;
        const outcome = avgMomentum > 0.65 && avgRisk < 0.5
            ? 'Launch trajectory: team executed under pressure and came out stronger.'
            : avgRisk > 0.65
                ? 'High volatility: chaos dominated this episode.'
                : 'Mixed outcome: strong moments with unresolved tensions.';

        return {
            generatedAt: this.state.officeTime,
            scenario: this.currentScenario,
            topHighlights,
            leaderboard: leaderboard.slice(0, 10),
            outcomeCard: {
                title: `${this.currentScenario} Outcome`,
                summary: outcome,
                chaosEvents: this.chaosHistory.slice(0, 10),
                activeRelationships: Array.from(this.relationships.values()).filter((edge) => edge.status !== 'neutral').length
            }
        };
    }

    onJoin(client: Client, options: any) {
        console.log(client.sessionId, "joined the office room!");
        // Send existing tasks to newly joined client
        this.memoryStore.getTasks().then(tasks => {
            client.send('tasks-sync', tasks);
        });
        client.send('agents-sync', this.rosterPayload());
        client.send('usage-update', this.usagePayload());
        client.send('relationship-update', this.buildRelationshipPayload());
        client.send('layout-sync', { name: 'default', layout: this.currentLayout });
    }

    onLeave(client: Client, consented: boolean) {
        console.log(client.sessionId, "left the office room!");
    }

    async onDispose() {
        console.log("room", this.roomId, "disposing");
        OfficeRoom.activeRoom = null;
        // Memories are written to SQLite as they happen; nothing to flush.
        await this.memoryStore.close();
    }
}

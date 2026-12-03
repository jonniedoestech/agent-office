import Phaser from 'phaser';
import * as Colyseus from 'colyseus.js';
import { OfficeState, AgentState } from './schema';
import { eventBus } from '../events';
import { drawOffice, drawBunkBeds, BLANKETS } from './drawOffice';
import { OFFICE_LAYOUT, BUNK_SLOTS, bedAt } from '../../../core/src/office/OfficeLayout';
import { OFFICE_PROTOCOL } from '../../../core/src/protocol';

/** Map text is rendered at 3x so it stays crisp when the camera zooms in. */
const TEXT_RES = 3;
const BUBBLE_MIN_MS = 4500;   // a bubble stays at least this long so it can be read
const BUBBLE_MAX_MS = 8000;   // and disappears after this
const BUBBLE_MAX = 3;         // at most this many speech bubbles on screen
const DEPTH_CHAR = 10;
const DEPTH_SPEAKING = 20;
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t);

// ─── Character sprite sheet (16x32 frames, 7 per row) and walking ───
type Facing = 'down' | 'up' | 'right' | 'left';
const SHEET_COLS = 7;
const SHEET_ROW: Record<'down' | 'up' | 'right', number> = { down: 0, up: 1, right: 2 };
const SPRITE_Y = -8;               // sprite centre above the container (feet on the tile's bottom edge)
const AGENT_STEP_MS = 500;         // server moves agents one tile every 5 ticks of 100 ms
const PLAYER_STEP_MS = 120;        // Jon steps about this often while an arrow key is held
/** Pixel centre of a tile: characters stand in the middle of their tile, so they pass through doorways cleanly. */
const tileCentre = (t: number) => t * 16 + 8;
/** Lowest zoom: small windows can still show every room (office + east wing) at once. */
const MIN_ZOOM = 0.5;
const rowFor = (f: Facing) => SHEET_ROW[f === 'left' ? 'right' : f];
/** The standing frame (middle of the walk cycle) for a facing. */
const standFrame = (f: Facing) => rowFor(f) * SHEET_COLS + 1;
const facingOf = (d: string | undefined): Facing => (d === 'up' || d === 'left' || d === 'right' ? d : 'down');

interface CharView {
    container: Phaser.GameObjects.Container;
    sprite: Phaser.GameObjects.Sprite | Phaser.GameObjects.Rectangle;
    charKey: string;
    facing: Facing;
    walking: boolean;
    movingUntil: number;   // walking stops (and the pose resets) once this passes without a new step
    lastStepAt: number;
    stepMs: number;
    tween?: Phaser.Tweens.Tween;
    sleeping: boolean;
    blanket: Phaser.GameObjects.Graphics;
    zzz: Phaser.GameObjects.Text;
    zzzTween?: Phaser.Tweens.Tween;
}

let activeRoom: Colyseus.Room<OfficeState> | undefined;

/** The level this page shows (always the building's active level). */
export interface LevelInfo { id: string; name: string; goal: string; map?: { roomNames?: Record<string, string>; tint?: string; label?: string } | null; stages?: Array<{ id: string; label: string }> | null }
let currentLevel: LevelInfo | null = null;
export function getCurrentLevel(): LevelInfo | null { return currentLevel; }

/**
 * Connection health for the banner: 'ok', 'failed' (could not join), 'disconnected' (server went away: the page
 * reloads itself when it is back) or 'outdated' (the running server is an older version than this page).
 */
export type ConnectionState = { state: 'connecting' | 'ok' | 'failed' | 'disconnected' | 'outdated'; detail?: string };
let connection: ConnectionState = { state: 'connecting' };
export function getConnectionState(): ConnectionState { return connection; }
function setConnection(next: ConnectionState) {
    connection = next;
    eventBus.dispatchEvent(new CustomEvent('connection-status', { detail: next }));
}
/** HTTP address of the office server, derived from its WebSocket address (for "is it back?" checks). */
export function serverHttpUrl(): string {
    return resolveWsEndpoint().replace(/^ws(s?):/, 'http$1:');
}

export function getColyseusRoom() {
    return activeRoom;
}

function resolveWsEndpoint(): string {
    if (typeof window !== 'undefined') {
        const queryWs = new URLSearchParams(window.location.search).get('ws');
        if (queryWs && queryWs.trim()) {
            window.localStorage.setItem('agent-office:ws-url', queryWs.trim());
            return queryWs.trim();
        }
        const savedWs = window.localStorage.getItem('agent-office:ws-url');
        if (savedWs && savedWs.trim()) return savedWs.trim();
    }
    const globalEndpoint = typeof window !== 'undefined'
        ? (window as any).__AGENT_OFFICE_WS_URL as string | undefined
        : undefined;
    if (globalEndpoint && globalEndpoint.trim()) return globalEndpoint.trim();
    if (typeof window !== 'undefined') {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${protocol}//${window.location.hostname}:3000`;
    }
    return 'ws://localhost:3000';
}

export class OfficeScene extends Phaser.Scene {
    private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
    private room?: Colyseus.Room;
    private agentSprites: Map<string, Phaser.GameObjects.Container> = new Map();
    private chars: Map<string, CharView> = new Map();
    private statusText!: Phaser.GameObjects.Text;
    private followTarget: Phaser.GameObjects.Container | null = null;
    private cinematicMode = true;
    private cinematicReleaseAt = 0;
    private customLayoutLayer?: Phaser.GameObjects.Container;
    private layoutItems: Array<{ id: string; type: string; x: number; y: number; label?: string }> = [];
    private layoutEditMode = false;
    private layoutDragItemId: string | null = null;
    private worldW = OFFICE_LAYOUT.width * OFFICE_LAYOUT.tile;
    private worldH = OFFICE_LAYOUT.height * OFFICE_LAYOUT.tile;
    private bedLayer?: Phaser.GameObjects.Graphics;
    private dimLayer?: Phaser.GameObjects.Graphics;
    private roomTitles: Record<string, Phaser.GameObjects.Text> = {};
    private tintLayer?: Phaser.GameObjects.Rectangle;
    /** Until the user zooms with the wheel, the zoom is fitted to the window so the whole office is centred. */
    private userZoomed = false;
    private heldMoveKeys: Set<'left' | 'right' | 'up' | 'down'> = new Set();
    private heldPlayerKeys: Set<'left' | 'right' | 'up' | 'down'> = new Set();
    private lastPlayerSend = 0;
    private playerSprite?: Phaser.GameObjects.Container;
    private visibleBubbles: Map<string, Phaser.GameObjects.Container> = new Map();
    private bubbleWaiters: Map<string, () => void> = new Map();
    private lastBubbleRetry = 0;
    private tooltip!: Phaser.GameObjects.Text;
    private panStart: { x: number; y: number; scrollX: number; scrollY: number; moved: boolean } | null = null;

    constructor() {
        super('OfficeScene');
    }

    preload() {
        for (let i = 0; i < 6; i++) {
            this.load.spritesheet(`char_${i}`, `/assets/characters/char_${i}.png`, { frameWidth: 16, frameHeight: 32 });
        }
    }

    create() {
        try {
            console.log("Phaser create() started");
            if (location.hostname === "localhost") (window as any).__officeScene = this; // local debugging handle (read-only checks)
            this.statusText = this.add.text(10, 10, 'Colyseus Sync: Connecting...', { color: '#ffffaa', fontSize: '14px' });
            this.statusText.setScrollFactor(0);
            this.statusText.setDepth(100);

            // Walk cycles. Each sheet row (down / up / right) is: stride A, standing, stride B, then typing/reading frames.
            // A full step is A -> standing -> B -> standing, so the legs alternate; left = right row mirrored.
            for (let i = 0; i < 6; i++) {
                const key = `char_${i}`;
                if (!this.textures.exists(key)) continue;
                for (const [dir, row] of Object.entries(SHEET_ROW)) {
                    const b = row * SHEET_COLS;
                    this.anims.create({
                        key: `${key}-walk-${dir}`,
                        frames: this.anims.generateFrameNumbers(key, { frames: [b, b + 1, b + 2, b + 1] }),
                        frameRate: 8, repeat: -1,
                    });
                }
            }

            this.roomTitles = drawOffice(this);
            this.bedLayer = this.add.graphics().setDepth(0.5); // bunk beds, one per worker (count from the server)
            // Night lighting for the sleeping rooms: below the characters, so sleepers and their Zzz stay readable.
            this.dimLayer = this.add.graphics().setDepth(9).setAlpha(0);
            for (const room of OFFICE_LAYOUT.rooms.filter(r => r.id === 'bunks' || r.id === 'manager-room')) {
                this.dimLayer.fillStyle(0x020617, 1);
                this.dimLayer.fillRect(room.area.x * 16, room.area.y * 16, room.area.w * 16, room.area.h * 16);
            }
            this.tooltip = this.add.text(0, 0, '', {
                fontSize: '7px', color: '#ffffff', backgroundColor: '#0d1118f2', padding: { x: 4, y: 3 },
                wordWrap: { width: 170, useAdvancedWrap: true }, resolution: TEXT_RES,
            }).setOrigin(0.5, 1).setDepth(50).setVisible(false); // walls, doors, rooms and furniture come from core/office/OfficeLayout (same data the server walks on)

            this.cameras.main.setBackgroundColor('#16213e');
            this.cameras.main.setZoom(this.fitZoom());
            this.cameras.main.centerOn(this.worldW / 2, this.worldH / 2);
            this.scale.on('resize', (gameSize: Phaser.Structs.Size) => {
                // Keep the camera exactly the size of the canvas (it could lag behind and leave an empty strip).
                this.cameras.main.setSize(gameSize.width, gameSize.height);
                if (!this.userZoomed) this.cameras.main.setZoom(this.fitZoom());
                this.cameras.main.centerOn(this.worldW / 2, this.worldH / 2);
            });
            this.customLayoutLayer = this.add.container(0, 0);
            this.customLayoutLayer.setDepth(4);

            if (this.input.keyboard) {
                this.cursors = this.input.keyboard.createCursorKeys();
            }

            eventBus.addEventListener('cinematic-toggle', (e: Event) => {
                const detail = (e as CustomEvent).detail as { enabled: boolean };
                this.cinematicMode = Boolean(detail?.enabled);
                if (!this.cinematicMode) {
                    this.cinematicReleaseAt = 0;
                }
            });
            eventBus.addEventListener('layout-preview-update', (e: Event) => {
                const detail = (e as CustomEvent).detail as { items: Array<{ id: string; type: string; x: number; y: number; label?: string }> };
                this.layoutItems = Array.isArray(detail?.items) ? detail.items : [];
                this.renderCustomLayout(this.layoutItems);
            });
            eventBus.addEventListener('layout-edit-mode', (e: Event) => {
                const detail = (e as CustomEvent).detail as { enabled: boolean };
                this.layoutEditMode = Boolean(detail?.enabled);
                if (!this.layoutEditMode) this.layoutDragItemId = null;
            });

            this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
                if (!this.layoutEditMode || !this.layoutDragItemId || !pointer.isDown) return;
                const gx = Phaser.Math.Clamp(Math.round(pointer.worldX / 16), 2, 36);
                const gy = Phaser.Math.Clamp(Math.round(pointer.worldY / 16), 2, 36);
                this.layoutItems = this.layoutItems.map((item) =>
                    item.id === this.layoutDragItemId ? { ...item, x: gx, y: gy } : item
                );
                this.renderCustomLayout(this.layoutItems);
                eventBus.dispatchEvent(new CustomEvent('layout-item-moved', { detail: { items: this.layoutItems } }));
            });
            this.input.on('pointerup', () => {
                this.layoutDragItemId = null;
                this.panStart = null;
                this.input.setDefaultCursor('default');
            });
            // Click-and-drag panning. Only starts on empty space, so clicks on agents and layout items still work;
            // React panels are DOM elements above the canvas and never reach Phaser.
            this.input.on('pointerdown', (pointer: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
                if (this.layoutEditMode || over.length > 0 || pointer.button !== 0) return; // left button only
                const cam = this.cameras.main;
                this.panStart = { x: pointer.x, y: pointer.y, scrollX: cam.scrollX, scrollY: cam.scrollY, moved: false };
            });
            this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
                if (!this.panStart || !pointer.isDown) return;
                const dx = pointer.x - this.panStart.x;
                const dy = pointer.y - this.panStart.y;
                if (!this.panStart.moved && Math.hypot(dx, dy) < 4) return; // tiny jitter is still a click
                this.panStart.moved = true;
                this.followTarget = null;
                this.cinematicReleaseAt = 0;
                this.input.setDefaultCursor('grabbing');
                const cam = this.cameras.main;
                cam.scrollX = this.panStart.scrollX - dx / cam.zoom;
                cam.scrollY = this.panStart.scrollY - dy / cam.zoom;
            });
            this.input.on('gameout', () => { this.panStart = null; this.input.setDefaultCursor('default'); });
            this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _objects: Phaser.GameObjects.GameObject[], _deltaX: number, deltaY: number) => {
                const nextZoom = Phaser.Math.Clamp(this.cameras.main.zoom - deltaY * 0.001, MIN_ZOOM, 3);
                this.cameras.main.setZoom(nextZoom);
                this.userZoomed = true;
            });

            const toMoveDirection = (event: KeyboardEvent): 'left' | 'right' | 'up' | 'down' | null => {
                const key = (event.key || '').toLowerCase();
                const code = (event.code || '').toLowerCase();
                if (key === 'a' || code === 'keya') return 'left';
                if (key === 'd' || code === 'keyd') return 'right';
                if (key === 'w' || code === 'keyw') return 'up';
                if (key === 's' || code === 'keys') return 'down';
                return null;
            };

            const toPlayerDirection = (event: KeyboardEvent): 'left' | 'right' | 'up' | 'down' | null => {
                const code = event.code || event.key || '';
                if (code === 'ArrowLeft') return 'left';
                if (code === 'ArrowRight') return 'right';
                if (code === 'ArrowUp') return 'up';
                if (code === 'ArrowDown') return 'down';
                return null;
            };
            const keyDownHandler = (event: KeyboardEvent) => {
                const active = document.activeElement as HTMLElement | null;
                const isEditable = active?.tagName === 'INPUT' || active?.tagName === 'TEXTAREA' || active?.tagName === 'SELECT' || active?.isContentEditable;
                if (isEditable) return;
                if ((event.code === 'Home' || event.key === 'Home') && !event.repeat && this.room) {
                    this.room.send('player-reset', {}); // bring Jon back to the entrance if he is ever stuck
                    event.preventDefault();
                    return;
                }
                const playerDir = toPlayerDirection(event);
                if (playerDir) {
                    this.heldPlayerKeys.add(playerDir);
                    // A quick tap can be released before the next frame; step once immediately.
                    if (!event.repeat && this.room) {
                        this.room.send('player-move', { dir: playerDir });
                        this.lastPlayerSend = Date.now();
                        if (this.playerSprite) { this.followTarget = this.playerSprite; this.cinematicReleaseAt = 0; }
                    }
                    event.preventDefault();
                    return;
                }
                const dir = toMoveDirection(event);
                if (!dir) return;
                this.heldMoveKeys.add(dir);
                event.preventDefault();
            };
            const keyUpHandler = (event: KeyboardEvent) => {
                const playerDir = toPlayerDirection(event);
                if (playerDir) { this.heldPlayerKeys.delete(playerDir); return; }
                const dir = toMoveDirection(event);
                if (!dir) return;
                this.heldMoveKeys.delete(dir);
            };
            window.addEventListener('keydown', keyDownHandler, { capture: true });
            window.addEventListener('keyup', keyUpHandler, { capture: true });
            document.addEventListener('keydown', keyDownHandler, { capture: true });
            document.addEventListener('keyup', keyUpHandler, { capture: true });
            window.addEventListener('blur', () => { this.heldMoveKeys.clear(); this.heldPlayerKeys.clear(); });
            document.addEventListener('focusin', () => this.heldPlayerKeys.clear());
            this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
                window.removeEventListener('keydown', keyDownHandler, true);
                window.removeEventListener('keyup', keyUpHandler, true);
                document.removeEventListener('keydown', keyDownHandler, true);
                document.removeEventListener('keyup', keyUpHandler, true);
                this.heldMoveKeys.clear();
            });

            this.connectToServer();
        } catch (e) {
            console.error("CRITICAL PHASER ERROR", e);
        }
    }

    async connectToServer() {
        try {
            console.log("Connecting to Colyseus...");
            const wsEndpoint = resolveWsEndpoint();
            this.statusText.setText(`Colyseus Sync: Connecting to ${wsEndpoint}...`).setColor('#ffffaa');
            const client = new Colyseus.Client(wsEndpoint);
            // Join the building's active level (each level is its own room with its own agents and data).
            let level = 'office';
            try {
                const res = await fetch(`${serverHttpUrl()}/api/levels`, { cache: 'no-store' });
                level = (await res.json()).active || 'office';
            } catch { /* older server: default level */ }
            this.room = await client.joinOrCreate('office', { level });
            // Version check: a current server answers with server-info right after the join.
            let gotInfo = false;
            this.room.onMessage('server-info', (info: { protocol?: number; level?: LevelInfo }) => {
                if (info?.level) { currentLevel = info.level; this.applyLevelMap(info.level); eventBus.dispatchEvent(new CustomEvent('level-info', { detail: info.level })); }
                gotInfo = true;
                if (info?.protocol !== OFFICE_PROTOCOL) setConnection({ state: 'outdated', detail: `server protocol ${info?.protocol ?? 'unknown'}, page ${OFFICE_PROTOCOL}` });
                else if (connection.state !== 'outdated') setConnection({ state: 'ok' });
            });
            setTimeout(() => {
                if (!gotInfo && this.room?.connection.isOpen) setConnection({ state: 'outdated', detail: 'the server did not report its version' });
            }, 5000);
            this.room.onLeave((code: number) => {
                // 4002 = the server closed us with an error (an older server rejects messages it does not know).
                if (code === 4002 || connection.state === 'outdated') setConnection({ state: 'outdated', detail: `closed by the server (code ${code})` });
                else setConnection({ state: 'disconnected', detail: `code ${code}` });
                this.statusText.setText('Colyseus Sync: Disconnected').setColor('#ffaaaa');
            });

            console.log("Room joined successfully!", this.room.sessionId);
            this.statusText.setText('Colyseus Sync: Connected (Waiting for state...)').setColor('#aaffaa');

            // Wait for the first actual state payload from the server before reading
            this.room.onStateChange.once((state: any) => {
                activeRoom = this.room as Colyseus.Room<OfficeState>;
                console.log("First state payload arrived!", state.toJSON());
                console.log("Agents map size:", state.agents?.size);
                this.statusText.setText('Colyseus Sync: Active!').setColor('#00ff00');
                const drawBeds = () => { if (this.bedLayer) drawBunkBeds(this.bedLayer, Number(state.bedCount || 0)); };
                drawBeds();
                state.listen('bedCount', drawBeds);
                const applyNight = () => {
                    if (!this.dimLayer) return;
                    this.tweens.killTweensOf(this.dimLayer);
                    this.tweens.add({ targets: this.dimLayer, alpha: state.sleeping ? 0.5 : 0, duration: 2500, ease: 'Sine.easeInOut' });
                };
                applyNight();
                state.listen('sleeping', applyNight);

                // Bind chat bus
                this.room!.onMessage('chat', (message: any) => {
                    eventBus.dispatchEvent(new CustomEvent('chat-message', { detail: message }));
                });
                this.room!.onMessage('highlight-event', (message: any) => {
                    eventBus.dispatchEvent(new CustomEvent('highlight-event', { detail: message }));
                    if (this.cinematicMode && message?.agentId) {
                        this.focusAgentTemporarily(message.agentId);
                    }
                });
                this.room!.onMessage('scenario-event', (message: any) => {
                    eventBus.dispatchEvent(new CustomEvent('scenario-event', { detail: message }));
                });
                this.room!.onMessage('relationship-update', (message: any) => {
                    eventBus.dispatchEvent(new CustomEvent('relationship-update', { detail: message }));
                });
                this.room!.onMessage('layout-sync', (message: any) => {
                    this.layoutItems = Array.isArray(message?.layout) ? message.layout : [];
                    this.renderCustomLayout(this.layoutItems);
                    eventBus.dispatchEvent(new CustomEvent('layout-sync', { detail: { items: this.layoutItems } }));
                });

                state.agents.onAdd((agent: AgentState, sessionId: string) => {
                    console.log(`[Colyseus] Agent added: ${agent.name} at (${agent.x}, ${agent.y})`);
                    // If this character was already drawn (entry re-sent), remove the old one so labels never stack.
                    const previous = this.agentSprites.get(sessionId);
                    if (previous) { previous.destroy(); this.visibleBubbles.delete(sessionId); this.bubbleWaiters.delete(sessionId); }
                    const container = this.add.container(tileCentre(agent.x), tileCentre(agent.y));

                    let sprite: Phaser.GameObjects.Sprite | Phaser.GameObjects.Rectangle;
                    const isPlayer = agent.model === 'player';
                    let charKey = 'char_0';
                    if (isPlayer) charKey = 'char_5';
                    else if (agent.name.includes('Bob')) charKey = 'char_1';
                    else if (!agent.name.includes('Alice')) {
                        const hash = [...sessionId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
                        charKey = `char_${2 + (hash % 3)}`;
                    }
                    if (isPlayer) this.playerSprite = undefined;

                    if (this.textures.exists(charKey)) {
                        sprite = this.add.sprite(0, SPRITE_Y, charKey, standFrame(facingOf(agent.direction)));
                        const s = sprite;
                        // Subtle body bob: 1 px up on the "passing" (standing) frame of the stride, down on the stride frames.
                        s.on(Phaser.Animations.Events.ANIMATION_UPDATE, (_a: unknown, frame: Phaser.Animations.AnimationFrame) => {
                            s.y = SPRITE_Y - (Number(frame.textureFrame) % SHEET_COLS === 1 ? 1 : 0);
                        });
                        if (agent.direction === 'left') s.setFlipX(true);
                    } else {
                        sprite = this.add.rectangle(0, SPRITE_Y, 16, 32, 0x3a86ff);
                    }
                    // Sleeping: a blanket over the body and a slow Zzz (hidden while awake).
                    const blanket = this.add.graphics().setVisible(false);
                    const zzz = this.add.text(9, -26, 'z Z z', {
                        fontSize: '7px', fontStyle: 'bold', color: '#dbeafe', stroke: '#0b1220', strokeThickness: 2, resolution: TEXT_RES,
                    }).setOrigin(0, 1).setVisible(false);
                    const view: CharView = {
                        container, sprite, charKey, facing: facingOf(agent.direction), walking: false,
                        movingUntil: 0, lastStepAt: 0, stepMs: isPlayer ? PLAYER_STEP_MS : AGENT_STEP_MS,
                        sleeping: false, blanket, zzz,
                    };
                    this.chars.set(sessionId, view);

                    // Speech bubble: what the character SAYS (never internal reasoning). One object, updated in place.
                    const speech = this.add.text(0, -30, '', {
                        fontSize: '7px', color: '#f4f6fb', backgroundColor: '#161c28f0',
                        padding: { x: 3, y: 2 }, align: 'center', resolution: TEXT_RES,
                        wordWrap: { width: 92, useAdvancedWrap: true }, maxLines: 2,
                    }).setOrigin(0.5, 1);
                    speech.setVisible(false);

                    // Emote (emoji above head)
                    const emoteBubble = this.add.text(9, -22, '', { fontSize: '9px', resolution: TEXT_RES }).setOrigin(0.5);
                    emoteBubble.setVisible(false);

                    // Name label: small, outlined so it reads on any floor
                    const label = this.add.text(0, 15, isPlayer ? `${agent.name} (you)` : agent.name, {
                        fontSize: '7px', fontStyle: 'bold', color: isPlayer ? '#ffd166' : '#ffffff',
                        stroke: '#000000', strokeThickness: 2, resolution: TEXT_RES,
                    }).setOrigin(0.5, 0);

                    // Focus highlight ring (hidden by default)
                    const focusRing = this.add.graphics();
                    focusRing.lineStyle(1, 0x6c5ce7, 0.8);
                    focusRing.strokeCircle(0, 0, 14);
                    focusRing.setVisible(false);

                    // Activity label: ONE per character, short, full text on hover
                    const activityLabel = this.add.text(0, 24, '', {
                        fontSize: '6px', color: '#ffe08a', backgroundColor: '#141a24dd',
                        padding: { x: 2, y: 1 }, resolution: TEXT_RES,
                    }).setOrigin(0.5, 0);
                    activityLabel.setVisible(false);

                    // Manager waiting for the user's answers (clarification gate): a bobbing ❓ above the head.
                    const askBadge = this.add.text(0, -27, '❓', { fontSize: '10px', resolution: TEXT_RES }).setOrigin(0.5, 1).setVisible(false);
                    this.tweens.add({ targets: askBadge, y: -30, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
                    container.add([focusRing, sprite, blanket, zzz, askBadge, speech, emoteBubble, label, activityLabel]);
                    container.setSize(24, 40);
                    container.setDepth(DEPTH_CHAR);
                    container.setInteractive();
                    this.agentSprites.set(sessionId, container);
                    if (isPlayer) this.playerSprite = container;

                    // --- FOCUS MODE: Click to follow ---
                    container.on('pointerdown', () => {
                        if (this.followTarget === container) {
                            this.followTarget = null;
                            focusRing.setVisible(false);
                            eventBus.dispatchEvent(new CustomEvent('agent-focus', { detail: null }));
                        } else {
                            if (this.followTarget) {
                                const prevRing = this.followTarget.getAt(0) as Phaser.GameObjects.Graphics;
                                prevRing?.setVisible(false);
                            }
                            this.followTarget = container;
                            focusRing.setVisible(true);
                            eventBus.dispatchEvent(new CustomEvent('agent-focus', { detail: { name: agent.name, id: sessionId } }));
                        }
                    });

                    // --- Bubble state (no per-update timers: one hide timer, minimum read time, global cap) ---
                    let lastSeen = '';        // last speech text received from the server
                    let fullSpeech = '';      // full text of the visible bubble (for hover)
                    let pending = '';         // newer text waiting for the minimum read time or a free slot
                    let shownAt = 0;
                    let hideTimer: Phaser.Time.TimerEvent | undefined;
                    let swapTimer: Phaser.Time.TimerEvent | undefined;
                    let emoteTimer: Phaser.Time.TimerEvent | undefined;
                    let lastActivity = '';
                    let lastLogged = '';

                    const hideBubble = () => {
                        hideTimer?.remove(); hideTimer = undefined;
                        speech.setVisible(false);
                        fullSpeech = '';
                        container.setDepth(DEPTH_CHAR);
                        this.visibleBubbles.delete(sessionId);
                        if (pending) { const p = pending; pending = ''; showSpeech(p); }
                    };
                    const showSpeech = (text: string) => {
                        if (speech.visible && Date.now() - shownAt < BUBBLE_MIN_MS) {
                            pending = text; // let the current bubble be read first
                            if (!swapTimer) swapTimer = this.time.delayedCall(BUBBLE_MIN_MS - (Date.now() - shownAt), () => {
                                swapTimer = undefined;
                                if (pending) { const p = pending; pending = ''; showSpeech(p); }
                            });
                            return;
                        }
                        if (!speech.visible && this.visibleBubbles.size >= BUBBLE_MAX) {
                            pending = text; // too many bubbles on screen: wait for a free slot
                            this.bubbleWaiters.set(sessionId, () => {
                                if (this.visibleBubbles.size < BUBBLE_MAX && pending) { const p = pending; pending = ''; this.bubbleWaiters.delete(sessionId); showSpeech(p); }
                            });
                            return;
                        }
                        this.bubbleWaiters.delete(sessionId);
                        fullSpeech = text;
                        speech.setText(clip(text, 70));
                        speech.setY(-30 - this.bubbleStagger(sessionId, container));
                        speech.setVisible(true);
                        shownAt = Date.now();
                        container.setDepth(DEPTH_SPEAKING);
                        this.visibleBubbles.set(sessionId, container);
                        hideTimer?.remove();
                        hideTimer = this.time.delayedCall(BUBBLE_MAX_MS, hideBubble);
                    };

                    // Hover: full name, activity and last line (labels themselves stay short)
                    container.on('pointerover', () => {
                        const lines = [isPlayer ? `${agent.name} (you)` : agent.name];
                        if ((agent as any).activity) lines.push((agent as any).activity);
                        if (fullSpeech) lines.push(`"${fullSpeech}"`);
                        this.tooltip.setText(lines.join('\n')).setPosition(container.x, container.y - 44).setVisible(true);
                    });
                    container.on('pointerout', () => this.tooltip.setVisible(false));

                    let prevX = agent.x;
                    let prevY = agent.y;
                    let lastAction = '';

                    agent.onChange(() => {
                        const shownName = isPlayer ? `${agent.name} (you)` : agent.name;
                        if (label.text !== shownName) label.setText(shownName);
                        const act = (agent as any).activity || '';
                        if (act !== lastActivity) { lastActivity = act; activityLabel.setText(clip(act, 24)); }
                        activityLabel.setVisible(!!act && agent.status !== 'SLEEPING'); // sleepers show Zzz instead (beds sit close together)

                        askBadge.setVisible(agent.status === 'AWAITING_CLARIFICATION');
                        // Sleep pose: lying in the bed (getting in or out is a placement, not a walking step).
                        const asleep = agent.status === 'SLEEPING';
                        if (asleep !== view.sleeping) this.setSleeping(view, asleep, agent.x, agent.y);
                        // Movement drives the walk: only an actual tile change starts or continues the stride.
                        else if (view.sleeping) { /* lying still */ }
                        else if (agent.x !== prevX || agent.y !== prevY) this.onCharStep(view, prevX, prevY, agent.x, agent.y);
                        else if (!view.walking && facingOf(agent.direction) !== view.facing) {
                            view.facing = facingOf(agent.direction); // e.g. turned to face the desk after sitting down
                            this.setIdlePose(view);
                        }

                        // Emote: only when the action changes, with a single timer
                        const emoteMap: Record<string, string> = {
                            'work': '💻', 'talk': '💬', 'idle': '😌',
                            'use_tool': '🔧', 'move': '🚶', 'think': '💭'
                        };
                        if (agent.action !== lastAction) {
                            const emote = emoteMap[agent.action] || '';
                            if (emote) {
                                emoteBubble.setText(emote).setVisible(true);
                                emoteTimer?.remove();
                                emoteTimer = this.time.delayedCall(2500, () => emoteBubble.setVisible(false));
                            }
                        }

                        // Speech: only when the server's text actually changes (moving no longer re-triggers it)
                        const said = agent.thought || '';
                        if (said !== lastSeen) { lastSeen = said; if (said) showSpeech(said); }

                        // --- SYSTEM LOG EVENT --- (the player is not an AI agent: no log/telemetry)
                        if (isPlayer) { prevX = agent.x; prevY = agent.y; lastAction = agent.action; return; }
                        if (agent.action !== lastAction || said !== lastLogged) {
                            lastLogged = said;
                            eventBus.dispatchEvent(new CustomEvent('activity-log', {
                                detail: {
                                    agent: agent.name,
                                    action: agent.action,
                                    thought: said,
                                    time: new Date().toLocaleTimeString()
                                }
                            }));
                        }
                        eventBus.dispatchEvent(new CustomEvent('agent-telemetry', {
                            detail: {
                                id: sessionId,
                                name: agent.name,
                                mood: Number(agent.mood || 0),
                                reputation: Number(agent.reputation || 0),
                                riskLevel: Number(agent.riskLevel || 0),
                                momentum: Number(agent.momentum || 0),
                                action: agent.action
                            }
                        }));

                        lastAction = agent.action;
                        prevX = agent.x;
                        prevY = agent.y;
                    });
                });

                state.agents.onRemove((agent: AgentState, sessionId: string) => {
                    const sprite = this.agentSprites.get(sessionId);
                    if (sprite) {
                        sprite.destroy();
                        this.agentSprites.delete(sessionId);
                    }
                    this.chars.delete(sessionId);
                    this.visibleBubbles.delete(sessionId);
                    this.bubbleWaiters.delete(sessionId);
                });
            });

        } catch (e) {
            console.error(e);
            const wsEndpoint = resolveWsEndpoint();
            this.statusText.setText(`Colyseus Sync: Failed (${wsEndpoint})`).setColor('#ffaaaa');
            setConnection({ state: 'failed', detail: `${wsEndpoint}: ${String((e as any)?.message || e).slice(0, 120)}` });
        }
    }

    /** A level may rename rooms and tint the floor (config: map.roomNames, map.tint). */
    private applyLevelMap(level: LevelInfo) {
        for (const [id, name] of Object.entries(level.map?.roomNames || {})) this.roomTitles[id]?.setText(name);
        this.tintLayer?.destroy();
        this.tintLayer = undefined;
        const tint = level.map?.tint;
        if (tint && /^#[0-9a-f]{6}$/i.test(tint)) {
            this.tintLayer = this.add.rectangle(0, 0, this.worldW, this.worldH, Number.parseInt(tint.slice(1), 16), 0.08).setOrigin(0, 0).setDepth(0.6);
        }
    }

    /** A character moved from one tile to another: glide there over the measured step time while the legs walk. */
    private onCharStep(v: CharView, fromX: number, fromY: number, toX: number, toY: number) {
        const now = Date.now();
        const dx = toX - fromX, dy = toY - fromY;
        v.tween?.stop();
        v.tween = undefined;
        if (Math.abs(dx) + Math.abs(dy) !== 1) {
            // Not a walking step (reset, un-stick, hop into bed): place directly, no stride.
            v.container.setPosition(tileCentre(toX), tileCentre(toY));
            v.lastStepAt = 0;
            this.stopWalking(v);
            return;
        }
        // Step time follows the real pace of updates (agents ~500 ms, Jon ~110 ms while a key is held).
        const since = now - v.lastStepAt;
        if (v.lastStepAt && since < 800) v.stepMs = Phaser.Math.Clamp(since, 80, 600);
        v.lastStepAt = now;
        v.facing = dx > 0 ? 'right' : dx < 0 ? 'left' : dy > 0 ? 'down' : 'up';
        v.tween = this.tweens.add({ targets: v.container, x: tileCentre(toX), y: tileCentre(toY), duration: v.stepMs, ease: 'Linear' });
        // Keep walking a little past the glide so consecutive steps join into one continuous stride.
        v.movingUntil = now + v.stepMs + 90;
        if (v.sprite instanceof Phaser.GameObjects.Sprite) {
            const s = v.sprite;
            s.setFlipX(v.facing === 'left');
            const key = `${v.charKey}-walk-${v.facing === 'left' ? 'right' : v.facing}`;
            if (s.anims.currentAnim?.key !== key || !s.anims.isPlaying) { s.play(key); s.y = SPRITE_Y; }
            s.anims.timeScale = Phaser.Math.Clamp(AGENT_STEP_MS / v.stepMs, 0.8, 3); // 8 fps cycle = one stride per tile at agent pace
        }
        v.walking = true;
    }

    /** Lie down in (or get out of) the bed covering this tile: head on the pillow, blanket over the body, Zzz. */
    private setSleeping(v: CharView, on: boolean, x: number, y: number) {
        v.tween?.stop();
        v.tween = undefined;
        v.sleeping = on;
        v.zzzTween?.stop();
        v.zzzTween = undefined;
        this.stopWalking(v);
        if (!on) {
            v.blanket.setVisible(false);
            v.zzz.setVisible(false);
            v.container.setPosition(tileCentre(x), tileCentre(y));
            return;
        }
        const bed = bedAt(x, y);
        const cx = bed ? (bed.x + bed.w / 2) * 16 : tileCentre(x);
        const cy = bed ? (bed.y + bed.h / 2) * 16 : tileCentre(y);
        v.container.setPosition(cx, cy - SPRITE_Y); // sprite centred on the bed
        v.facing = 'down';
        this.setIdlePose(v);
        const w = bed ? bed.w * 16 - 2 : 14;
        const slot = bed ? BUNK_SLOTS.findIndex(b => b.bed.x === bed.x && b.bed.y === bed.y) : -1;
        const colour = slot >= 0 ? BLANKETS[slot % BLANKETS.length] : 0x7c1d3a;
        v.blanket.clear();
        v.blanket.fillStyle(colour, 1).fillRect(-w / 2, -12, w, 19);
        v.blanket.fillStyle(0xffffff, 0.55).fillRect(-w / 2, -12, w, 2); // folded sheet
        v.blanket.fillStyle(0x000000, 0.15).fillRect(-w / 2, 4, w, 3);
        v.blanket.setVisible(true);
        v.zzz.setVisible(true).setAlpha(1).setY(-26);
        v.zzzTween = this.tweens.add({ targets: v.zzz, y: -31, alpha: 0.35, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }

    private stopWalking(v: CharView) {
        v.walking = false;
        v.movingUntil = 0;
        this.setIdlePose(v);
    }

    /** Neutral pose: standing frame for the current facing, no bob. Never animates while idle. */
    private setIdlePose(v: CharView) {
        if (v.sprite instanceof Phaser.GameObjects.Sprite) {
            v.sprite.stop();
            v.sprite.setFlipX(v.facing === 'left');
            v.sprite.setFrame(standFrame(v.facing));
        }
        v.sprite.y = SPRITE_Y;
    }

    update() {
        const nowMs = Date.now();
        for (const v of this.chars.values()) {
            if (v.walking && nowMs > v.movingUntil) this.stopWalking(v);
        }
        if (this.bubbleWaiters.size && Date.now() - this.lastBubbleRetry > 400) {
            this.lastBubbleRetry = Date.now();
            for (const retry of [...this.bubbleWaiters.values()]) retry();
        }
        if (this.cinematicReleaseAt > 0 && Date.now() > this.cinematicReleaseAt) {
            this.cinematicReleaseAt = 0;
            this.followTarget = null;
        }
        const speed = 5;
        const manualPan = this.heldMoveKeys.size > 0;
        if (this.heldPlayerKeys.size > 0 && this.room && Date.now() - this.lastPlayerSend > 110) {
            const dir = [...this.heldPlayerKeys][this.heldPlayerKeys.size - 1]; // most recent key wins
            this.room.send('player-move', { dir });
            this.lastPlayerSend = Date.now();
            if (this.playerSprite) { this.followTarget = this.playerSprite; this.cinematicReleaseAt = 0; }
        }
        if (manualPan) {
            // User input should always win over cinematic follow.
            this.followTarget = null;
            this.cinematicReleaseAt = 0;
            if (this.heldMoveKeys.has('left')) this.cameras.main.scrollX -= speed;
            if (this.heldMoveKeys.has('right')) this.cameras.main.scrollX += speed;
            if (this.heldMoveKeys.has('up')) this.cameras.main.scrollY -= speed;
            if (this.heldMoveKeys.has('down')) this.cameras.main.scrollY += speed;
        }
        // If following an agent, smoothly track them
        if (this.followTarget && !manualPan) {
            const cam = this.cameras.main;
            const targetX = this.followTarget.x - cam.width / 2;
            const targetY = this.followTarget.y - cam.height / 2;
            cam.scrollX += (targetX - cam.scrollX) * 0.08;
            cam.scrollY += (targetY - cam.scrollY) * 0.08;
        }
        this.clampCamera();
    }

    /** Lift a new bubble above other visible bubbles that are close by, so they don't overlap. */
    private bubbleStagger(id: string, c: Phaser.GameObjects.Container): number {
        let n = 0;
        for (const [other, oc] of this.visibleBubbles) {
            if (other !== id && Math.abs(oc.x - c.x) < 80 && Math.abs(oc.y - c.y) < 28) n++;
        }
        return n * 15;
    }

    private fitZoom(): number {
        const cam = this.cameras.main;
        return Phaser.Math.Clamp(Math.min(cam.width / this.worldW, cam.height / this.worldH) * 0.95, MIN_ZOOM, 3);
    }

    /** worldView.x = scrollX + (width - width/zoom)/2 in Phaser; clamp in world space, centre when the view is larger. */
    private clampCamera() {
        const cam = this.cameras.main;
        const W = this.worldW, H = this.worldH;
        const vw = cam.width / cam.zoom, vh = cam.height / cam.zoom;
        const offX = (cam.width - vw) / 2, offY = (cam.height - vh) / 2;
        let wx = cam.scrollX + offX, wy = cam.scrollY + offY;
        wx = vw >= W ? (W - vw) / 2 : Phaser.Math.Clamp(wx, 0, W - vw);
        wy = vh >= H ? (H - vh) / 2 : Phaser.Math.Clamp(wy, 0, H - vh);
        cam.scrollX = wx - offX;
        cam.scrollY = wy - offY;
    }

    private focusAgentTemporarily(agentId: string) {
        const target = this.agentSprites.get(agentId);
        if (!target) return;
        this.followTarget = target;
        this.cinematicReleaseAt = Date.now() + 7000;
    }

    private renderCustomLayout(items: Array<{ type: string; x: number; y: number; label?: string }>) {
        if (!this.customLayoutLayer) return;
        this.customLayoutLayer.removeAll(true);
        for (let index = 0; index < items.length; index++) {
            const source = items[index] as { id?: string; type: string; x: number; y: number; label?: string };
            const item = {
                ...source,
                id: source.id || `layout_${index}`
            };
            const x = Math.round(item.x) * 16;
            const y = Math.round(item.y) * 16;
            const group = this.add.container(x, y);
            const g = this.add.graphics();
            switch (item.type) {
                case 'plant':
                    g.fillStyle(0x8b4513, 1);
                    g.fillRect(-5, 0, 10, 8);
                    g.fillStyle(0x27ae60, 1);
                    g.fillCircle(0, -5, 6);
                    g.fillStyle(0x2ecc71, 1);
                    g.fillCircle(-3, -7, 4);
                    g.fillCircle(4, -6, 4);
                    break;
                case 'desk':
                    g.fillStyle(0x6d4c2e, 1);
                    g.fillRect(-12, -8, 24, 16);
                    g.fillStyle(0x2d3436, 1);
                    g.fillRect(-8, -6, 10, 6);
                    break;
                case 'bookshelf':
                    g.fillStyle(0x6d4c2e, 1);
                    g.fillRect(-8, -12, 16, 24);
                    g.fillStyle(0xfdcb6e, 1);
                    g.fillRect(-6, -8, 3, 6);
                    g.fillStyle(0x0984e3, 1);
                    g.fillRect(-2, -8, 3, 6);
                    g.fillStyle(0xe17055, 1);
                    g.fillRect(2, -8, 3, 6);
                    break;
                case 'coffee_machine':
                    g.fillStyle(0x2d3436, 1);
                    g.fillRect(-6, -8, 12, 16);
                    g.fillStyle(0xd63031, 1);
                    g.fillCircle(0, 4, 2);
                    break;
                case 'table':
                    g.fillStyle(0x6d4c2e, 1);
                    g.fillRect(-10, -6, 20, 12);
                    break;
                case 'chair':
                    g.fillStyle(0x4a4a6a, 1);
                    g.fillCircle(0, 0, 6);
                    break;
                case 'whiteboard':
                    g.fillStyle(0xdfe6e9, 1);
                    g.fillRect(-10, -6, 20, 12);
                    g.lineStyle(1, 0x636e72, 1);
                    g.strokeRect(-10, -6, 20, 12);
                    break;
                default:
                    g.fillStyle(0xb2bec3, 1);
                    g.fillRect(-6, -6, 12, 12);
            }
            group.add(g);
            if (item.label) {
                const label = this.add.text(0, 10, item.label.slice(0, 8), { fontSize: '8px', color: '#dfe6f3' }).setOrigin(0.5, 0);
                group.add(label);
            }
            group.setSize(22, 22);
            group.setInteractive(new Phaser.Geom.Rectangle(-11, -11, 22, 22), Phaser.Geom.Rectangle.Contains);
            group.on('pointerdown', () => {
                if (!this.layoutEditMode) return;
                this.layoutDragItemId = item.id;
            });
            this.customLayoutLayer.add(group);
        }
    }
}

export function setupPhaser(parentId: string) {
    const config: Phaser.Types.Core.GameConfig = {
        // Canvas by default: some embedded/older GPUs throw "Framebuffer status: Incomplete Attachment" under WebGL.
        // Opt back into WebGL with ?webgl=1.
        type: new URLSearchParams(window.location.search).has('webgl') ? Phaser.AUTO : Phaser.CANVAS,
        parent: parentId,
        width: window.innerWidth,
        height: window.innerHeight,
        scene: [OfficeScene],
        pixelArt: true,
        scale: {
            mode: Phaser.Scale.RESIZE,
        },
        input: {
            keyboard: {
                capture: [] // Don't capture ANY keys globally — let React inputs work
            }
        }
    };

    const game = new Phaser.Game(config);

    // RESIZE mode alone did not grow the canvas when the window got bigger (office stayed top-left);
    // resize explicitly so the scene's 'resize' handler can re-fit and re-centre the office.
    window.addEventListener('resize', () => game.scale.resize(window.innerWidth, window.innerHeight));

    // Hand the arrow keys back to Jon. Root cause of "controls stopped working": after sending a task or chat with
    // Enter, focus stayed in the (now empty) text box, so arrow keys went to the box; and clicking the office did not
    // release it because Phaser prevents the default mousedown focus change.
    const isTextField = (el: Element | null) =>
        !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);
    const releaseFocus = () => {
        const el = document.activeElement as HTMLElement | null;
        if (isTextField(el)) el!.blur();
    };
    document.addEventListener('keydown', (e) => {
        const el = document.activeElement;
        if (e.key === 'Escape' && isTextField(el)) releaseFocus();
        else if (e.key === 'Enter' && el?.tagName === 'INPUT') setTimeout(releaseFocus, 0); // after the panel submits
    });
    document.addEventListener('pointerdown', (e) => {
        if (e.target instanceof HTMLCanvasElement) releaseFocus();
    }, { capture: true });

    // When ANY input/textarea/select is focused, fully disable Phaser keyboard
    // When they blur, re-enable it
    document.addEventListener('focusin', (e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            game.input.keyboard?.enabled && (game.input.keyboard.enabled = false);
        }
    });
    document.addEventListener('focusout', (e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
            game.input.keyboard && (game.input.keyboard.enabled = true);
        }
    });

    return game;
}

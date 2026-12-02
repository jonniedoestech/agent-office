import Phaser from 'phaser';
import { OFFICE_LAYOUT, LayoutFurniture } from '../../../core/src/office/OfficeLayout';

type G = Phaser.GameObjects.Graphics;
type Rect = { x: number; y: number; w: number; h: number };

const T = OFFICE_LAYOUT.tile;
const px = (r: Rect): Rect => ({ x: r.x * T, y: r.y * T, w: r.w * T, h: r.h * T });
const inRect = (x: number, y: number, r: Rect) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

const ROOM_LABELS: Record<string, string> = {
    meeting: '📅 Meeting Room',
    lab: '🧪 Experiment Lab',
    pantry: '☕ Coffee & Pantry',
    office: '💻 Engineering Office',
};

function fill(g: G, color: number, x: number, y: number, w: number, h: number, a = 1): void {
    g.fillStyle(color, a);
    g.fillRect(x, y, w, h);
}

function gridLines(g: G, r: Rect, color: number, alpha: number): void {
    const p = px(r);
    g.lineStyle(1, color, alpha);
    for (let x = 0; x <= r.w; x++) g.lineBetween(p.x + x * T, p.y, p.x + x * T, p.y + p.h);
    for (let y = 0; y <= r.h; y++) g.lineBetween(p.x, p.y + y * T, p.x + p.w, p.y + y * T);
}

function hazard(g: G, x: number, y: number, w: number, h: number): void {
    fill(g, 0x15181d, x, y, w, h);
    const step = 6;
    for (let i = 0; i * step < w; i++) {
        if (i % 2 === 0) fill(g, 0xf2c200, x + i * step, y, Math.min(step, w - i * step), h);
    }
}

// ─── Floors ───

function drawFloors(g: G): void {
    const L = OFFICE_LAYOUT;
    // outside background
    fill(g, 0x0b0e13, 0, 0, L.width * T, L.height * T);
    const rooms = Object.fromEntries(L.rooms.map(r => [r.id, r]));
    // open-plan office: full interior, rooms painted over it
    const off = px(rooms.office.area);
    fill(g, 0x1f2733, off.x, off.y, off.w, off.h);
    gridLines(g, rooms.office.area, 0x2b3544, 0.6);
    // accent strip along the top of the office
    fill(g, 0x22d3ee, off.x, off.y, off.w, 1, 0.25);

    const meet = px(rooms.meeting.area);
    fill(g, 0x262b52, meet.x, meet.y, meet.w, meet.h);
    gridLines(g, rooms.meeting.area, 0x333a6b, 0.5);

    const lab = px(rooms.lab.area);
    fill(g, 0xb8bfc7, lab.x, lab.y, lab.w, lab.h);
    gridLines(g, rooms.lab.area, 0xa2aab3, 0.6);

    const pan = px(rooms.pantry.area);
    fill(g, 0x8a6a48, pan.x, pan.y, pan.w, pan.h);
    // wood planks
    g.lineStyle(1, 0x735636, 0.7);
    for (let y = 0; y <= rooms.pantry.area.h; y++) g.lineBetween(pan.x, pan.y + y * T, pan.x + pan.w, pan.y + y * T);
    for (let y = 0; y < rooms.pantry.area.h; y++) {
        const off2 = (y % 2) * 8;
        for (let x = off2; x < pan.w; x += 16) g.lineBetween(pan.x + x, pan.y + y * T, pan.x + x, pan.y + y * T + T);
    }
}

// ─── Walls and doors ───

function drawWalls(g: G): void {
    const L = OFFICE_LAYOUT;
    for (let ty = 0; ty < L.height; ty++) {
        for (let tx = 0; tx < L.width; tx++) {
            const isDoor = L.doors.some(d => inRect(tx, ty, d));
            const isWall = L.walls.some(w => inRect(tx, ty, w)) && !isDoor;
            if (!isWall) continue;
            const x = tx * T, y = ty * T;
            fill(g, 0x3b4757, x, y, T, T);
            fill(g, 0x5c6b7f, x, y, T, 3);
            fill(g, 0x2a323d, x, y + T - 2, T, 2);
            fill(g, 0x4a586b, x, y + 3, 1, T - 5);
        }
    }
    // doors: threshold + posts
    for (const d of L.doors) {
        const p = px(d);
        const horizontal = d.w >= d.h;
        fill(g, 0x56657a, p.x, p.y, p.w, p.h, 0.35);
        if (horizontal) {
            fill(g, 0x9fb3c8, p.x, p.y + 6, p.w, 4);
            fill(g, 0x22d3ee, p.x, p.y + 7, p.w, 1, 0.8);
            fill(g, 0x8394aa, p.x, p.y, 3, T);
            fill(g, 0x8394aa, p.x + p.w - 3, p.y, 3, T);
        } else {
            fill(g, 0x9fb3c8, p.x + 6, p.y, 4, p.h);
            fill(g, 0x22d3ee, p.x + 7, p.y, 1, p.h, 0.8);
            fill(g, 0x8394aa, p.x, p.y, T, 3);
            fill(g, 0x8394aa, p.x, p.y + p.h - 3, T, 3);
        }
    }
}

// ─── Furniture ───

const drawers: Record<string, (g: G, x: number, y: number, w: number, h: number) => void> = {
    desk(g, x, y, w, h) {
        fill(g, 0x000000, x + 1, y + h - 1, w - 1, 2, 0.3);
        fill(g, 0xcfd6de, x, y, w, h);
        fill(g, 0xe9eef3, x, y, w, 2);
        fill(g, 0x9aa5b1, x, y + h - 2, w, 2);
        // dual monitors
        const mw = Math.max(8, Math.floor(w / 2) - 6);
        for (let i = 0; i < 2; i++) {
            const mx = x + Math.floor(w / 4) - Math.floor(mw / 2) + i * Math.floor(w / 2);
            fill(g, 0x22d3ee, mx - 1, y, mw + 2, 7, 0.25);
            fill(g, 0x10151c, mx, y + 1, mw, 6);
            fill(g, 0x22d3ee, mx + 1, y + 2, mw - 2, 4, 0.85);
            fill(g, 0xbdf4fb, mx + 2, y + 3, Math.floor(mw / 2), 1);
        }
        fill(g, 0x4b5563, x + Math.floor(w / 2) - 6, y + h - 5, 12, 3); // keyboard
        fill(g, 0x9ca3af, x + Math.floor(w / 2) - 5, y + h - 4, 10, 1);
    },
    'manager-desk'(g, x, y, w, h) {
        fill(g, 0x000000, x + 1, y + h - 1, w - 1, 2, 0.3);
        fill(g, 0x5a3a24, x, y, w, h);
        fill(g, 0x7a5034, x, y, w, 2);
        fill(g, 0x3e2616, x, y + h - 2, w, 2);
        const mw = 22, mx = x + Math.floor(w / 2) - 11;
        fill(g, 0x22d3ee, mx - 1, y, mw + 2, 8, 0.25);
        fill(g, 0x10151c, mx, y + 1, mw, 7);
        fill(g, 0x2dd4bf, mx + 1, y + 2, mw - 2, 5, 0.85);
        fill(g, 0x4b5563, mx + 4, y + h - 5, 14, 3);
        fill(g, 0xd4af37, x + 3, y + h - 6, 10, 4); // plaque
        fill(g, 0x3e2616, x + 4, y + h - 5, 8, 2);
    },
    'standing-desk'(g, x, y, w, h) {
        fill(g, 0x000000, x + 2, y + h - 1, w - 3, 2, 0.3);
        fill(g, 0xb7c0ca, x, y + 2, w, h - 6);
        fill(g, 0xe9eef3, x, y + 2, w, 2);
        fill(g, 0x6b7785, x + 2, y + h - 4, 2, 4); // legs
        fill(g, 0x6b7785, x + w - 4, y + h - 4, 2, 4);
        const mx = x + Math.floor(w / 2) - 7;
        fill(g, 0x22d3ee, mx - 1, y - 1, 16, 8, 0.25);
        fill(g, 0x10151c, mx, y, 14, 6);
        fill(g, 0x22d3ee, mx + 1, y + 1, 12, 4, 0.85);
    },
    'server-rack'(g, x, y, w, h) {
        fill(g, 0x0b0d10, x, y, w, h);
        const cabs = Math.max(1, Math.floor(w / 16));
        const cw = w / cabs;
        for (let c = 0; c < cabs; c++) {
            const cx = Math.floor(x + c * cw);
            fill(g, 0x1a1f26, cx + 1, y + 1, Math.floor(cw) - 2, h - 2);
            for (let row = 0; row < Math.floor((h - 4) / 5); row++) {
                const ry = y + 3 + row * 5;
                fill(g, 0x2a313b, cx + 3, ry, Math.floor(cw) - 6, 3);
                const on = (row * 3 + c * 5) % 4;
                fill(g, 0x22c55e, cx + 4, ry + 1, 1, 1, on === 0 ? 0.4 : 1);
                fill(g, 0x38bdf8, cx + 7, ry + 1, 1, 1, on === 1 ? 0.4 : 1);
                fill(g, on === 2 ? 0xf59e0b : 0x22c55e, cx + 10, ry + 1, 1, 1);
            }
        }
    },
    'ci-dashboard'(g, x, y, w, h) {
        fill(g, 0x10151c, x, y, w, h);
        fill(g, 0x22d3ee, x, y, w, 1, 0.5);
        const bars = Math.floor((w - 6) / 5);
        for (let i = 0; i < bars; i++) {
            const bh = 4 + ((i * 7) % 7);
            fill(g, 0x22c55e, x + 3 + i * 5, y + h - 2 - Math.min(bh, h - 5), 3, Math.min(bh, h - 5));
        }
        fill(g, 0x4ade80, x + w - 5, y + 2, 2, 2);
    },
    whiteboard(g, x, y, w, h) {
        fill(g, 0x8394aa, x, y, w, h);
        fill(g, 0xf5f7fa, x + 1, y + 1, w - 2, h - 2);
        const vertical = h > w;
        const colors = [0xef4444, 0x3b82f6, 0x22c55e, 0xf59e0b];
        const n = Math.floor((vertical ? h : w) / 6);
        for (let i = 0; i < n; i++) {
            const c = colors[i % colors.length];
            if (vertical) fill(g, c, x + 3, y + 4 + i * 6, 5 + (i * 3) % 4, 1);
            else fill(g, c, x + 4 + i * 6, y + 4, 1, 5 + (i * 3) % 4);
        }
        fill(g, 0x1d4ed8, x + 3, y + Math.floor(h / 2), Math.max(3, w - 7), 1);
    },
    plant(g, x, y, w, h) {
        const cx = x + w / 2, by = y + h;
        fill(g, 0x000000, cx - 5, by - 3, 10, 3, 0.25);
        fill(g, 0x6b7785, cx - 4, by - 6, 8, 6); // pot
        fill(g, 0x8fa0b3, cx - 4, by - 6, 8, 1);
        fill(g, 0x16a34a, cx - 5, by - 12, 4, 6);
        fill(g, 0x22c55e, cx - 1, by - 15, 4, 9);
        fill(g, 0x15803d, cx + 2, by - 11, 4, 5);
        fill(g, 0x4ade80, cx - 2, by - 13, 2, 3);
    },
    'meeting-table'(g, x, y, w, h) {
        fill(g, 0x000000, x + 2, y + 3, w, h, 0.3);
        fill(g, 0x3b3f73, x, y, w, h);
        fill(g, 0x5258a0, x + 1, y + 1, w - 2, h - 2);
        fill(g, 0x6a72bd, x + 1, y + 1, w - 2, 2);
        for (let i = 6; i < w - 6; i += 12) {
            fill(g, 0x1f2437, x + i, y + 5, 7, 4); // laptops
            fill(g, 0x22d3ee, x + i + 1, y + 6, 5, 2, 0.8);
            fill(g, 0x1f2437, x + i, y + h - 9, 7, 4);
            fill(g, 0x22d3ee, x + i + 1, y + h - 8, 5, 2, 0.8);
        }
        fill(g, 0xe5e7eb, x + Math.floor(w / 2) - 3, y + Math.floor(h / 2) - 2, 6, 4); // speakerphone
        fill(g, 0x22d3ee, x + Math.floor(w / 2) - 1, y + Math.floor(h / 2) - 1, 2, 2);
    },
    'tv-screen'(g, x, y, w, h) {
        fill(g, 0x1e40af, x, y, w, h);
        fill(g, 0x0a0f1a, x + 2, y + 2, w - 4, h - 4);
        fill(g, 0x3b82f6, x + 4, y + 4, Math.floor((w - 8) / 2), h - 8, 0.7);
        fill(g, 0x22d3ee, x + 6 + Math.floor((w - 8) / 2), y + 5, Math.floor((w - 8) / 3), 2, 0.8);
        fill(g, 0x60a5fa, x + 6 + Math.floor((w - 8) / 2), y + 9, Math.floor((w - 8) / 4), 2, 0.8);
    },
    workbench(g, x, y, w, h) {
        fill(g, 0x000000, x + 1, y + h - 1, w, 2, 0.3);
        fill(g, 0x8793a0, x, y, w, h);
        fill(g, 0xb4bec9, x, y, w, 2);
        fill(g, 0x5d6772, x, y + h - 3, w, 3);
        const tools = [0xef4444, 0x3b82f6, 0xf59e0b, 0x22c55e, 0x9333ea];
        for (let i = 0; i < Math.floor(w / 9); i++) {
            fill(g, tools[i % tools.length], x + 4 + i * 9, y + 5, 3, 7 + (i % 2) * 2);
            fill(g, 0x2d3640, x + 4 + i * 9, y + 4, 3, 2);
        }
    },
    'printer-3d'(g, x, y, w, h) {
        fill(g, 0x2d3640, x, y, w, h);
        fill(g, 0x9fd8e6, x + 3, y + 3, w - 6, h - 8, 0.35);
        fill(g, 0x5d6772, x + 3, y + 3, 2, h - 8);
        fill(g, 0x5d6772, x + w - 5, y + 3, 2, h - 8);
        fill(g, 0xf97316, x + Math.floor(w / 2) - 6, y + h - 12, 12, 6); // print
        fill(g, 0xfb923c, x + Math.floor(w / 2) - 5, y + h - 12, 10, 2);
        fill(g, 0xd1d5db, x + 5, y + h - 15, w - 10, 2); // gantry
        fill(g, 0x22d3ee, x + w - 7, y + h - 5, 2, 2);
    },
    'robot-cell'(g, x, y, w, h) {
        fill(g, 0xd1d5db, x, y, w, h, 0.18);
        hazard(g, x, y, w, 3);
        hazard(g, x, y + h - 3, w, 3);
        hazard(g, x, y, 3, h);
        hazard(g, x + w - 3, y, 3, h);
        const bx = x + Math.floor(w / 2), by = y + h - 8;
        fill(g, 0x4b5563, bx - 8, by, 16, 5); // base
        fill(g, 0xf2c200, bx - 3, by - 8, 6, 8); // arm segments
        fill(g, 0xf2c200, bx - 3, by - 11, 15, 4);
        fill(g, 0xd9a900, bx + 10, by - 11, 4, 9);
        fill(g, 0x15181d, bx - 1, by - 9, 2, 2);
        fill(g, 0x22d3ee, bx + 10, by - 3, 4, 2);
    },
    'electronics-bench'(g, x, y, w, h) {
        fill(g, 0x000000, x + 1, y + h - 1, w, 2, 0.3);
        fill(g, 0x7b8794, x, y, w, h);
        fill(g, 0xaab4bf, x, y, w, 2);
        fill(g, 0x2d3640, x + 4, y + 4, 22, 12); // oscilloscope
        fill(g, 0x03140a, x + 6, y + 5, 14, 10);
        for (let i = 0; i < 14; i++) {
            const yy = y + 10 + Math.round(Math.sin(i * 0.9) * 3);
            fill(g, 0x4ade80, x + 6 + i, yy, 1, 1);
        }
        fill(g, 0xef4444, x + 22, y + 6, 2, 2);
        fill(g, 0x3b82f6, x + 22, y + 10, 2, 2);
        fill(g, 0x15803d, x + 32, y + 5, 14, 9); // circuit board
        fill(g, 0xfacc15, x + 35, y + 7, 2, 2);
        fill(g, 0x1f2937, x + 40, y + 7, 4, 4);
        fill(g, 0xef4444, x + w - 8, y + 6, 2, 8); // probe/cable
    },
    'fume-hood'(g, x, y, w, h) {
        fill(g, 0x6b7785, x, y, w, h);
        fill(g, 0x9bdcf2, x + 2, y + 2, w - 4, h - 8, 0.55);
        fill(g, 0xdff6ff, x + 4, y + 3, 2, h - 10, 0.7);
        fill(g, 0xdff6ff, x + 12, y + 3, 1, h - 10, 0.5);
        fill(g, 0x4b5563, x, y + h - 6, w, 6);
        fill(g, 0xf2c200, x + 3, y + h - 4, 4, 2);
        fill(g, 0x22d3ee, x + w - 6, y + h - 4, 3, 2);
        fill(g, 0xa3e635, x + 20, y + h - 14, 5, 6, 0.8); // flask
    },
    'parts-shelf'(g, x, y, w, h) {
        fill(g, 0x4b5563, x, y, w, h);
        fill(g, 0x2d3640, x + 1, y + 1, w - 2, h - 2);
        const cols = [0xef4444, 0x3b82f6, 0xf59e0b, 0x22c55e, 0xa855f7, 0x14b8a6];
        for (let i = 0; i < Math.floor((w - 3) / 5); i++) {
            fill(g, cols[i % cols.length], x + 2 + i * 5, y + 3, 4, 5);
            fill(g, cols[(i + 2) % cols.length], x + 2 + i * 5, y + 10, 4, 4);
        }
        fill(g, 0x6b7785, x + 1, y + 9, w - 2, 1);
    },
    counter(g, x, y, w, h) {
        fill(g, 0x000000, x - 2, y + 2, w, h, 0.25);
        fill(g, 0x5a4330, x, y, w, h);
        fill(g, 0xd9d2c5, x + 1, y, w - 5, h); // worktop
        fill(g, 0xefe9de, x + 1, y, 2, h);
        fill(g, 0x3d2c1d, x + w - 4, y, 4, h);
        // coffee machine near the top
        fill(g, 0x1f2937, x + 4, y + 3, 10, 12);
        fill(g, 0xef4444, x + 6, y + 5, 2, 2);
        fill(g, 0x22d3ee, x + 9, y + 5, 3, 2);
        fill(g, 0xfafafa, x + 7, y + 11, 4, 4);
        // mugs spread along the counter
        const n = Math.floor((h - 24) / 20);
        for (let i = 0; i <= n; i++) {
            const my = y + 24 + i * 20;
            fill(g, i % 2 ? 0x3b82f6 : 0xf59e0b, x + 6, my, 4, 4);
            fill(g, 0xffffff, x + 11, my + 6, 4, 4);
        }
    },
    'high-table'(g, x, y, w, h) {
        fill(g, 0x000000, x + 2, y + 3, w - 2, h - 2, 0.3);
        fill(g, 0x7c5a3a, x + 2, y + 1, w - 4, h - 2);
        fill(g, 0x7c5a3a, x, y + 3, w, h - 6);
        fill(g, 0xa27a52, x + 3, y + 3, w - 6, h - 8);
        fill(g, 0xe5e7eb, x + 10, y + 10, 4, 4); // cups
        fill(g, 0xf59e0b, x + w - 16, y + 14, 4, 4);
    },
    sofa(g, x, y, w, h) {
        fill(g, 0x000000, x + 1, y + h - 1, w - 1, 2, 0.3);
        fill(g, 0x1e4e5a, x, y, w, h);
        fill(g, 0x2b6a78, x + 2, y + 2, w - 4, 5); // back
        const seats = Math.max(1, Math.floor((w - 8) / 24));
        const sw = (w - 8) / seats;
        for (let i = 0; i < seats; i++) {
            fill(g, 0x3b8293, x + 4 + i * sw, y + 7, sw - 2, h - 9);
            fill(g, 0x4aa0b3, x + 4 + i * sw, y + 7, sw - 2, 2);
        }
        fill(g, 0x174049, x, y + 2, 3, h - 2);
        fill(g, 0x174049, x + w - 3, y + 2, 3, h - 2);
    },
    vending(g, x, y, w, h) {
        fill(g, 0x1f2937, x, y, w, h);
        fill(g, 0x38bdf8, x + 2, y + 2, w - 12, h - 4, 0.9); // lit panel
        const cols = [0xef4444, 0xfacc15, 0x22c55e, 0xf97316];
        for (let i = 0; i < Math.floor((w - 14) / 5); i++) {
            fill(g, cols[i % 4], x + 4 + i * 5, y + 4, 3, 4);
            fill(g, cols[(i + 1) % 4], x + 4 + i * 5, y + 10, 3, 4);
        }
        fill(g, 0x0f172a, x + w - 8, y + 3, 6, 5);
        fill(g, 0x22c55e, x + w - 7, y + 4, 4, 1);
        fill(g, 0x0f172a, x + w - 8, y + h - 8, 6, 4);
    },
};

function drawFurniture(g: G, f: LayoutFurniture): void {
    const p = px(f);
    const fn = drawers[f.kind];
    if (fn) fn(g, p.x, p.y, p.w, p.h);
    else fill(g, 0xff00ff, p.x, p.y, p.w, p.h);
}

function drawSeats(g: G): void {
    for (const [tx, ty] of OFFICE_LAYOUT.seats) {
        const x = tx * T + 3, y = ty * T + 2;
        fill(g, 0x000000, x + 1, y + 9, 9, 3, 0.25);
        fill(g, 0x3a4a5e, x, y, 10, 3); // backrest
        fill(g, 0x2d3a4b, x, y + 3, 10, 7);
        fill(g, 0x4b5f78, x + 1, y + 4, 8, 5);
        fill(g, 0x22d3ee, x + 1, y, 8, 1, 0.5);
    }
}

// ─── Entry point ───

export function drawOffice(scene: Phaser.Scene): void {
    const L = OFFICE_LAYOUT;
    const g = scene.add.graphics().setDepth(0);

    drawFloors(g);

    // lab hazard-stripe edging beside the lab door and the robot cell
    const lab = L.rooms.find(r => r.id === 'lab')!.area;
    for (const d of L.doors.filter(dd => inRect(dd.x, dd.y - 1, lab))) {
        hazard(g, (d.x - 1) * T, d.y * T - 4 - 4, (d.w + 2) * T, 4);
    }
    hazard(g, lab.x * T, (lab.y + lab.h) * T - 4, 3 * T, 4);

    drawWalls(g);
    drawSeats(g);
    // furniture drawn after seats so desks overlap chair backs cleanly
    for (const f of L.furniture) drawFurniture(g, f);

    // room labels
    for (const room of L.rooms) {
        const text = ROOM_LABELS[room.id] ?? room.name;
        let ly = room.area.y * T + 2;
        let lx = room.area.x * T + 4;
        if (room.id === 'meeting') lx = room.area.x * T + 4;
        if (room.id === 'lab') ly = room.area.y * T + 1;
        if (room.id === 'office') { lx = (room.area.x + 1) * T; ly = room.area.y * T + 2; }
        if (room.id === 'pantry') ly = room.area.y * T + 18;
        scene.add.text(lx, ly, text, {
            fontFamily: 'monospace', fontSize: '9px', fontStyle: 'bold', color: '#f2f5fa',
            backgroundColor: '#0f141ccc', padding: { x: 3, y: 1 }, resolution: 3,
        }).setDepth(2); // room titles stay above furniture labels
    }

    // small furniture labels (light text on a dark plate: readable on any floor)
    for (const f of L.furniture) {
        if (!f.label) continue;
        const p = px(f);
        const cx = p.x + p.w / 2;
        // if the label above would sit on a doorway, put it below the furniture instead
        const onDoor = L.doors.some(d =>
            cx >= d.x * T && cx <= (d.x + d.w) * T && Math.abs(p.y - d.y * T) < T)
            // ...or against the top wall, where the room title sits: label below so it never covers the title
            || L.rooms.some(r => r.id !== 'office' && f.y <= r.area.y + 1 && f.x >= r.area.x && f.x < r.area.x + r.area.w);
        const t = scene.add.text(cx, onDoor ? p.y + p.h + 1 : p.y - 1, f.label, {
            fontFamily: 'monospace', fontSize: '7px', color: '#f2f5fa',
            backgroundColor: '#141a24dd', padding: { x: 2, y: 1 }, resolution: 3,
        });
        t.setOrigin(0.5, onDoor ? 0 : 1).setDepth(1);
    }
}

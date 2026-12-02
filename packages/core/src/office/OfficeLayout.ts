/**
 * Single source of truth for the office floor plan, in 16px tiles on a 54x40 grid.
 * West: the original office (engineering office, meeting room, lab, pantry). East wing: a corridor from the
 * office's east door to the Worker Bunk Room (north) and the Manager's Room (south).
 * The server uses it to enforce movement (walls/furniture are solid, rooms connect only through doors);
 * the UI draws the office from the same data, so what you see is what is walkable.
 */

export interface TileRect { x: number; y: number; w: number; h: number }
export type Tile = [number, number];

export type FurnitureKind =
    | 'desk' | 'manager-desk' | 'standing-desk' | 'server-rack' | 'ci-dashboard' | 'whiteboard' | 'plant'
    | 'meeting-table' | 'tv-screen'
    | 'workbench' | 'printer-3d' | 'robot-cell' | 'electronics-bench' | 'fume-hood' | 'parts-shelf'
    | 'counter' | 'high-table' | 'sofa' | 'vending'
    | 'double-bed' | 'nightstand' | 'wardrobe' | 'bookshelf' | 'writing-desk' | 'armchair' | 'locker' | 'bench';

export interface LayoutFurniture extends TileRect { kind: FurnitureKind; label?: string }

export type RoomId = 'office' | 'meeting' | 'lab' | 'pantry' | 'corridor' | 'bunks' | 'manager-room';
export interface RoomDef {
    id: RoomId;
    name: string;
    area: TileRect;   // interior floor
    spots: Tile[];    // walkable tiles where characters stand/sit for the room's activity
}

export interface OfficeLayoutDef {
    width: number;
    height: number;
    tile: number;
    walls: TileRect[];
    doors: TileRect[];
    rooms: RoomDef[];
    furniture: LayoutFurniture[];
    seats: Tile[];    // desk chairs in the engineering office, in assignment order
    playerSpawn: Tile;
    rugs: TileRect[]; // floor decoration only (walkable)
}

/** A bed someone can sleep in: walk to `stand` (beside the bed), then lie on `sleep` (a tile of `bed`). */
export interface BedSlot { bed: TileRect; stand: Tile; sleep: Tile }

const r = (x: number, y: number, w: number, h: number): TileRect => ({ x, y, w, h });
const f = (kind: FurnitureKind, x: number, y: number, w: number, h: number, label?: string): LayoutFurniture => ({ kind, x, y, w, h, label });

export const OFFICE_LAYOUT: OfficeLayoutDef = {
    width: 54,
    height: 40,
    tile: 16,
    walls: [
        // outer shell (now includes the east wing)
        r(1, 1, 53, 1), r(1, 38, 53, 1), r(1, 1, 1, 38), r(53, 1, 1, 38),
        // the original east wall now separates the office from the east wing
        r(38, 1, 1, 38),
        // east wing: bunk room (north) | corridor | manager's room (south)
        r(39, 19, 14, 1), r(39, 23, 14, 1),
        // meeting room (top-left) and experiment lab (top-right) share the y=11 wall
        r(1, 11, 38, 1), r(14, 1, 1, 11),
        // coffee & pantry (bottom-right)
        r(24, 25, 15, 1), r(24, 25, 1, 14),
    ],
    doors: [
        r(11, 11, 2, 1),  // office <-> meeting room
        r(20, 11, 2, 1),  // office <-> lab
        r(24, 29, 1, 2),  // office <-> pantry (west)
        r(31, 25, 2, 1),  // office <-> pantry (north)
        r(38, 20, 1, 2),  // office (east doorway) <-> corridor
        r(39, 19, 2, 1),  // corridor <-> worker bunk room
        r(44, 23, 2, 1),  // corridor <-> manager's room
    ],
    rooms: [
        {
            id: 'meeting', name: 'Meeting Room', area: r(2, 2, 12, 9),
            spots: [[5, 4], [7, 4], [9, 4], [5, 8], [7, 8], [9, 8], [3, 6], [11, 6]],
        },
        {
            id: 'lab', name: 'Experiment Lab', area: r(15, 2, 23, 9),
            spots: [[17, 5], [19, 5], [25, 5], [27, 5], [31, 6], [22, 8], [29, 8], [31, 8]],
        },
        {
            id: 'pantry', name: 'Coffee & Pantry', area: r(25, 26, 13, 12),
            spots: [[27, 29], [31, 29], [27, 30], [31, 30], [29, 28], [29, 31], [33, 32], [28, 35]],
        },
        {
            id: 'office', name: 'Engineering Office', area: r(2, 12, 36, 26),
            spots: [],
        },
        { id: 'corridor', name: 'Corridor', area: r(39, 20, 14, 3), spots: [] },
        { id: 'bunks', name: 'Worker Bunk Room', area: r(39, 2, 14, 17), spots: [] },
        { id: 'manager-room', name: "Manager's Room", area: r(39, 24, 14, 14), spots: [] },
    ],
    furniture: [
        // meeting room
        f('meeting-table', 4, 5, 7, 3), f('tv-screen', 5, 2, 5, 1, 'Screen'), f('plant', 13, 2, 1, 1),
        // experiment lab
        f('workbench', 16, 3, 6, 2, 'Workbench'), f('workbench', 24, 3, 6, 2, 'Workbench'),
        f('printer-3d', 32, 3, 2, 2, '3D printer'), f('parts-shelf', 35, 2, 3, 1, 'Parts'),
        f('robot-cell', 16, 7, 4, 3, 'Robot arm'), f('electronics-bench', 24, 7, 5, 2, 'Scope bench'),
        f('fume-hood', 33, 7, 5, 2, 'Fume hood'),
        // engineering office: desk pods (chair is the tile below each desk)
        f('desk', 3, 15, 3, 1), f('desk', 7, 15, 3, 1), f('desk', 11, 15, 3, 1),
        f('desk', 3, 19, 3, 1), f('desk', 7, 19, 3, 1), f('desk', 11, 19, 3, 1),
        f('desk', 3, 23, 3, 1), f('desk', 7, 23, 3, 1), f('desk', 11, 23, 3, 1),
        f('desk', 17, 15, 3, 1), f('desk', 21, 15, 3, 1), f('desk', 17, 19, 3, 1), f('desk', 21, 19, 3, 1),
        f('manager-desk', 31, 21, 4, 1, 'Manager'),
        f('standing-desk', 27, 17, 3, 1), f('standing-desk', 32, 17, 3, 1),
        f('server-rack', 34, 13, 4, 2, 'Servers'), f('ci-dashboard', 27, 12, 5, 1, 'CI: passing'),
        f('whiteboard', 2, 29, 1, 4, 'Whiteboard'),
        f('plant', 2, 13, 1, 1), f('plant', 15, 36, 1, 1), f('plant', 22, 37, 1, 1),
        // coffee & pantry
        f('counter', 36, 27, 2, 9, 'Coffee bar'), f('high-table', 28, 29, 3, 2), f('sofa', 26, 37, 5, 1),
        f('vending', 25, 26, 2, 1),
        // corridor
        f('bench', 47, 20, 3, 1), f('plant', 52, 22, 1, 1), f('plant', 41, 22, 1, 1),
        // worker bunk room (bunk beds themselves are added per worker, see bunkSlots)
        f('locker', 39, 2, 1, 9, 'Lockers'), f('plant', 52, 18, 1, 1),
        // manager's room (private, single bed)
        f('double-bed', 49, 25, 2, 3), f('nightstand', 51, 25, 1, 1), f('nightstand', 48, 25, 1, 1),
        f('wardrobe', 39, 24, 3, 1, 'Wardrobe'), f('bookshelf', 52, 29, 1, 4, 'Books'),
        f('writing-desk', 40, 30, 3, 1, 'Desk'), f('armchair', 47, 33, 2, 1), f('sofa', 43, 36, 5, 1),
        f('plant', 39, 36, 1, 1), f('plant', 52, 36, 1, 1),
    ],
    seats: [
        [32, 22], // manager desk first
        [4, 16], [8, 16], [12, 16], [18, 16], [22, 16],
        [4, 20], [8, 20], [12, 20], [18, 20], [22, 20],
        [4, 24], [8, 24], [12, 24], [28, 18], [33, 18],
    ],
    playerSpawn: [18, 30],
    rugs: [r(43, 30, 6, 4)],
};

// ─── Beds (sleeping quarters) ───

/**
 * Bunk bed slots, in claim order (nearest the bunk-room door first). Beds are 1x2 tiles in columns
 * x = 41, 43, ..., 51; the even columns between them stay free as walkways, so every bed has a free
 * tile beside it. Deterministic: slot i is always the same bed.
 */
export const BUNK_SLOTS: BedSlot[] = (() => {
    const slots: BedSlot[] = [];
    for (const top of [14, 11, 8, 5, 2]) {
        for (let x = 41; x <= 51; x += 2) slots.push({ bed: r(x, top, 1, 2), stand: [x + 1, top + 1], sleep: [x, top + 1] });
    }
    return slots;
})();
export const BUNK_CAPACITY = BUNK_SLOTS.length;

/** The Manager's own bed (in the private room). */
export const MANAGER_BED: BedSlot = { bed: r(49, 25, 2, 3), stand: [49, 28], sleep: [49, 27] };

let bunkCount = 0;

/** How many bunk beds exist: one per worker (capped by the room). Beds are solid furniture once they exist. */
export function setBunkCount(n: number): number {
    const next = Math.max(0, Math.min(BUNK_CAPACITY, Math.floor(n)));
    if (next !== bunkCount) { bunkCount = next; GRID = buildGrid(OFFICE_LAYOUT); }
    return bunkCount;
}
export function getBunkCount(): number { return bunkCount; }
export function activeBunkSlots(): BedSlot[] { return BUNK_SLOTS.slice(0, bunkCount); }

/** The bed rect covering a tile (any bunk slot or the manager's bed), for drawing someone lying in it. */
export function bedAt(x: number, y: number): TileRect | null {
    for (const s of [MANAGER_BED, ...BUNK_SLOTS]) if (inRect(x, y, s.bed)) return s.bed;
    return null;
}

// ─── Walkability (built once from the layout) ───

function inRect(x: number, y: number, rc: TileRect): boolean { return x >= rc.x && x < rc.x + rc.w && y >= rc.y && y < rc.y + rc.h; }

function buildGrid(L: OfficeLayoutDef): boolean[][] {
    const grid: boolean[][] = [];
    for (let y = 0; y < L.height; y++) {
        const row: boolean[] = [];
        for (let x = 0; x < L.width; x++) {
            const isWall = L.walls.some(w => inRect(x, y, w)) && !L.doors.some(d => inRect(x, y, d));
            const isFurniture = L.furniture.some(fu => inRect(x, y, fu)) || activeBunkSlots().some(b => inRect(x, y, b.bed));
            const outside = x < 1 || y < 1 || x > L.width - 2 || y > L.height - 2;
            row.push(!isWall && !isFurniture && !outside);
        }
        grid.push(row);
    }
    return grid;
}

let GRID = buildGrid(OFFICE_LAYOUT);

/** The one shared walkability check. */
export function isWalkable(x: number, y: number): boolean {
    return Number.isInteger(x) && Number.isInteger(y) && y >= 0 && y < GRID.length && x >= 0 && x < GRID[0].length && GRID[y][x];
}

/** Closest walkable tile to (x, y) by grid distance (used to un-stick characters). */
export function nearestWalkable(x: number, y: number): Tile {
    const cx = Math.round(x), cy = Math.round(y);
    if (isWalkable(cx, cy)) return [cx, cy];
    for (let radius = 1; radius < Math.max(OFFICE_LAYOUT.width, OFFICE_LAYOUT.height); radius++) {
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                if (isWalkable(cx + dx, cy + dy)) return [cx + dx, cy + dy];
            }
        }
    }
    return OFFICE_LAYOUT.playerSpawn;
}

/**
 * Shortest 4-directional path (BFS) from `from` to `to`, excluding the start tile.
 * Rooms only connect through doors because walls are not walkable. Returns [] if already there,
 * null if unreachable. An unwalkable target is replaced by its nearest walkable tile.
 */
export function findPath(from: Tile, to: Tile): Tile[] | null {
    const start = nearestWalkable(from[0], from[1]);
    const goal = nearestWalkable(to[0], to[1]);
    const W = OFFICE_LAYOUT.width;
    const key = (x: number, y: number) => y * W + x;
    if (start[0] === goal[0] && start[1] === goal[1]) return [];
    const prev = new Map<number, number>();
    const queue: Tile[] = [start];
    prev.set(key(start[0], start[1]), -1);
    const dirs: Tile[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length) {
        const [x, y] = queue.shift()!;
        if (x === goal[0] && y === goal[1]) {
            const path: Tile[] = [];
            let k = key(x, y);
            while (k !== key(start[0], start[1])) {
                path.unshift([k % W, Math.floor(k / W)]);
                k = prev.get(k)!;
            }
            return path;
        }
        for (const [dx, dy] of dirs) {
            const nx = x + dx, ny = y + dy;
            if (!isWalkable(nx, ny) || prev.has(key(nx, ny))) continue;
            prev.set(key(nx, ny), key(x, y));
            queue.push([nx, ny]);
        }
    }
    return null;
}

export function roomAt(x: number, y: number): RoomId {
    for (const room of OFFICE_LAYOUT.rooms) if (room.id !== 'office' && inRect(x, y, room.area)) return room.id;
    return 'office';
}

export function getRoom(id: RoomId): RoomDef {
    return OFFICE_LAYOUT.rooms.find(rm => rm.id === id)!;
}

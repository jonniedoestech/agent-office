import { OFFICE_LAYOUT, findPath, isWalkable, setBunkCount, activeBunkSlots, BUNK_SLOTS, BUNK_CAPACITY, MANAGER_BED, roomAt, bedAt } from '../OfficeLayout';

const desk = OFFICE_LAYOUT.seats[1];

describe('expanded office layout', () => {
    afterEach(() => setBunkCount(0));

    test('every bunk bed is unique, sits in the bunk room and has a walkable tile beside it', () => {
        const keys = new Set(BUNK_SLOTS.map(s => `${s.bed.x},${s.bed.y}`));
        expect(keys.size).toBe(BUNK_CAPACITY);
        setBunkCount(BUNK_CAPACITY);
        for (const s of BUNK_SLOTS) {
            expect(roomAt(s.sleep[0], s.sleep[1])).toBe('bunks');
            expect(isWalkable(s.stand[0], s.stand[1])).toBe(true);
            expect(isWalkable(s.sleep[0], s.sleep[1])).toBe(false); // the bed is solid
            expect(bedAt(s.sleep[0], s.sleep[1])).toEqual(s.bed);
        }
    });

    test('bed count scales with workers and is capped by the room', () => {
        expect(setBunkCount(3)).toBe(3);
        expect(activeBunkSlots()).toHaveLength(3);
        expect(isWalkable(BUNK_SLOTS[3].sleep[0], BUNK_SLOTS[3].sleep[1])).toBe(true); // bed 4 does not exist yet
        expect(setBunkCount(999)).toBe(BUNK_CAPACITY);
    });

    test('a worker walks from a desk through the corridor door to every bunk', () => {
        setBunkCount(BUNK_CAPACITY);
        for (const s of BUNK_SLOTS) {
            const path = findPath(desk, s.stand);
            expect(path).not.toBeNull();
            const rooms = new Set(path!.map(([x, y]) => roomAt(x, y)));
            expect(rooms.has('corridor')).toBe(true);
            expect(path!.some(([x, y]) => x === 38 && (y === 20 || y === 21))).toBe(true); // office east doorway
            // 4-connected steps only: never through a wall
            let prev = desk;
            for (const t of path!) { expect(Math.abs(t[0] - prev[0]) + Math.abs(t[1] - prev[1])).toBe(1); expect(isWalkable(t[0], t[1])).toBe(true); prev = t; }
        }
    });

    test("the manager's private room has one bed, reached only through its own door", () => {
        expect(roomAt(MANAGER_BED.sleep[0], MANAGER_BED.sleep[1])).toBe('manager-room');
        const path = findPath(OFFICE_LAYOUT.seats[0], MANAGER_BED.stand)!;
        expect(path).not.toBeNull();
        expect(path.some(([x, y]) => y === 23 && (x === 44 || x === 45))).toBe(true);
        expect(path.some(([x, y]) => roomAt(x, y) === 'bunks')).toBe(false);
    });

    test('rooms still connect only through doors (pantry, lab, meeting unchanged)', () => {
        expect(findPath(desk, [30, 30])).not.toBeNull();
        expect(findPath(desk, [5, 4])).not.toBeNull();
        expect(isWalkable(38, 15)).toBe(false); // east wall outside the doorway
    });
});

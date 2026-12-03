import fs from 'fs';
import path from 'path';
import { loadLevels, parseLevel, applyLevel, initActiveLevel, getActiveLevelId, setActiveLevelId, levelDbPath, DEFAULT_LEVEL_ID } from '../levels/registry';
import { ClaudeConfig } from '../config';

const BASE = path.resolve(__dirname, '../../.test-files/levels');
const cfgPath = path.join(BASE, 'config', 'claude.config.json');
const cfg = (): ClaudeConfig & { path: string } => ({
    path: cfgPath, claudeBin: 'claude', models: { opus: 'o', sonnet: 's', haiku: 'h' },
    agents: [
        { id: 'lee', name: 'Mr Lee', role: 'Office Manager', tier: 'opus', head: true, manager: true, brief: 'Head.', x: 1, y: 1 },
        { id: 'alice', name: 'Alice', role: 'Engineer', tier: 'haiku', brief: 'Eng.', x: 2, y: 2 },
    ],
    roles: [{ role: 'Engineer', tier: 'haiku', whenToUse: 'code', brief: 'x' }],
} as any);
const writeLevel = (name: string, body: unknown) => {
    fs.mkdirSync(path.join(BASE, 'config', 'levels'), { recursive: true });
    fs.writeFileSync(path.join(BASE, 'config', 'levels', name), typeof body === 'string' ? body : JSON.stringify(body));
};

beforeEach(() => fs.rmSync(BASE, { recursive: true, force: true }));
afterAll(() => fs.rmSync(BASE, { recursive: true, force: true }));

describe('level framework', () => {
    test('the main office is always the default level, unchanged', () => {
        const { levels } = loadLevels(cfg());
        expect(levels.map(l => l.id)).toEqual([DEFAULT_LEVEL_ID]);
        expect(applyLevel(cfg(), levels[0]).agents.map(a => a.id)).toEqual(['lee', 'alice']);
    });

    test('a new level is just a JSON file: roster, catalogue, stages; the shared head is added', () => {
        writeLevel('trading.json', {
            id: 'trading', name: 'Trading', goal: 'Research markets',
            roster: [{ id: 'tina', name: 'Tina', role: 'Analyst', tier: 'sonnet', brief: 'Analyse.' }],
            roles: [{ role: 'Analyst', tier: 'sonnet', whenToUse: 'markets', brief: 'x' }],
            stages: [{ id: 'idea', label: 'Idea' }],
        });
        const { levels, errors } = loadLevels(cfg());
        expect(errors).toEqual([]);
        const trading = levels.find(l => l.id === 'trading')!;
        const applied = applyLevel(cfg(), trading);
        expect(applied.agents.map(a => a.id)).toEqual(['lee', 'tina']);       // Mr Lee heads every level
        expect(applied.agents[0].head).toBe(true);
        expect(applied.roles!.map(r => r.role)).toEqual(['Analyst']);
        expect(applied.models).toEqual(cfg().models);                        // same models and limits
    });

    test('bad level files are reported and skipped, never half-loaded', () => {
        writeLevel('a.json', '{not json');
        writeLevel('b.json', { id: 'Bad Id', name: 'x' });
        writeLevel('c.json', { id: 'office', name: 'x' });
        writeLevel('d.json', { id: 'ok-level', name: 'OK', roster: [{ id: 'x', name: 'X', role: 'R', tier: 'gpt' }] });
        const { levels, errors } = loadLevels(cfg());
        expect(levels.map(l => l.id)).toEqual([DEFAULT_LEVEL_ID]);
        expect(errors).toHaveLength(4);
        expect(() => parseLevel({ id: 'web', name: 'W', roster: [{ id: 'a', name: 'A', role: 'r', tier: 'haiku' }, { id: 'a', name: 'B', role: 'r', tier: 'haiku' }] })).toThrow(/duplicate/);
    });

    test('the active level is remembered; unknown saved ids fall back to the office', () => {
        const dataDir = path.join(BASE, 'data');
        initActiveLevel(dataDir, ['office', 'web']);
        setActiveLevelId('web');
        initActiveLevel(dataDir, ['office', 'web']);
        expect(getActiveLevelId()).toBe('web');
        setActiveLevelId('office');
        fs.writeFileSync(path.join(dataDir, 'active-level.json'), JSON.stringify({ active: 'gone' }));
        initActiveLevel(dataDir, ['office']);
        expect(getActiveLevelId()).toBe('office');
    });

    test('each level has its own database file; the office keeps the existing one', () => {
        expect(path.basename(levelDbPath('office'))).toBe('office-memory.db');
        expect(levelDbPath('web')).toMatch(/levels[\\/]web\.db$/);
        expect(levelDbPath('web')).not.toBe(levelDbPath('trading'));
    });
});

// Starts the office server and UI together. Plain Node ESM, no dependencies.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const isWin = process.platform === 'win32';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(root, 'packages', 'server', 'dist', 'index.js');

if (!existsSync(serverEntry)) {
    console.log('Run `npm run build` first.');
    process.exit(1);
}

const children = [];
let shuttingDown = false;

function killTree(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    if (isWin) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
        child.kill('SIGTERM');
    }
}

function shutdown(exitCode) {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) killTree(child);
    process.exit(exitCode);
}

function start(name, args) {
    const child = spawn('npm', args, {
        cwd: root,
        stdio: 'inherit',
        shell: isWin,
    });
    children.push(child);
    child.on('exit', (code, signal) => {
        if (shuttingDown) return;
        const exitCode = code ?? (signal ? 1 : 0);
        // Stop the sibling process, then exit with this child's code.
        shutdown(exitCode === 0 ? 0 : exitCode);
    });
    child.on('error', (err) => {
        console.error(`Failed to start ${name}: ${err.message}`);
        shutdown(1);
    });
    return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

start('server', ['run', 'start', '--workspace=@agent-office/server']);
start('ui', ['run', 'dev', '--workspace=@agent-office/ui']);

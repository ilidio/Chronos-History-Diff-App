// @vitest-environment node
import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PRETTY_COMMIT, parseLineLog, selectionCommits, toPipeLines } from '../../../main-utils';
import { getFileHistory } from '../electron';
import { linesOf, loadSelectionHistory, loadTextHistory, mapRange, type DiffSide } from '../selectionHistory';
import type { Snapshot } from '../types';

const text = (...lines: string[]) => lines.join('\n') + '\n';
const numbered = (count: number, changes: Record<number, string> = {}) =>
    text(...Array.from({ length: count }, (_, i) => changes[i + 1] ?? `line ${i + 1}`));

describe('mapRange', () => {
    const lines = (words: string) => words.split(' ').join('\n');
    // Expected values checked against the block tracking of PyCharm 2026.3 (com.intellij.diff.Block).
    it.each([
        ['line added above', 'a N b c', [2, 3], 'a b c', [1, 2]],
        ['line added inside', 'a N b c', [1, 3], 'a b c', [1, 2]],
        ['line changed', 'a B c', [1, 2], 'a b c', [1, 2]],
        ['part of a changed region', 'a B C d', [1, 2], 'a b c d', [1, 3]],
        ['line removed just above', 'a b c', [1, 2], 'a X b c', [2, 3]],
        ['line removed just below', 'a b c', [1, 2], 'a b X c', [1, 2]],
        ['line removed inside', 'a b c', [0, 3], 'a X b c', [0, 4]],
        ['change next to the block', 'a B c d', [2, 3], 'a b c d', [2, 3]],
    ])('%s', (_, from, [start, end], to, [mappedStart, mappedEnd]) => {
        expect(mapRange(lines(from), lines(to), { start, end })).toEqual({ start: mappedStart, end: mappedEnd });
    });

    it('is empty when the lines are new', () => {
        const range = mapRange(lines('a N b'), lines('a b'), { start: 1, end: 2 });
        expect(range.end).toBe(range.start);
    });

    it('follows a block that was indented again, with other line breaks', () => {
        expect(mapRange('a\r\n    b\r\nc', 'X\na\nb\nc', { start: 1, end: 2 })).toEqual({ start: 2, end: 3 });
    });
});

describe('parseLineLog', () => {
    it('reads paths and blocks, and is not misled by removed lines', () => {
        const output = [
            'COMMIT\x1fh1\x1fme\x1fd\x1fa | b', 'diff --git a/old name.sql b/new.sql', '--- a/old name.sql\t', '+++ b/new.sql',
            '@@ -3,2 +4 @@ context', '--- a comment', '-x', '+y', '',
            'COMMIT\x1fh2\x1fme\x1fd\x1fcreate', '--- /dev/null', '+++ b/old name.sql', '@@ -0,0 +3,2 @@', '+-- a comment', '+x',
        ].join('\n');
        expect(parseLineLog(output)).toEqual([
            { id: 'h1', author: 'me', date: 'd', message: 'a | b', oldPath: 'old name.sql', newPath: 'new.sql', parentBlock: { start: 2, end: 4 }, block: { start: 3, end: 4 } },
            { id: 'h2', author: 'me', date: 'd', message: 'create', oldPath: undefined, newPath: 'old name.sql', parentBlock: { start: 0, end: 0 }, block: { start: 2, end: 4 } },
        ]);
    });

    it('does not take an option as a revision', async () => {
        await expect(selectionCommits(vi.fn(), { repoPath: '/r', ref: '--output=x', filePath: 'f', startLine: 1, endLine: 1 })).rejects.toThrow('Invalid');
    });
});

describe('history of a selection', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-selection-')));
    const repo = path.join(root, 'repo');
    const plain = path.join(root, 'plain');
    const working: DiffSide = { ref: null, path: 'pkg/new.txt', until: Infinity };
    const stored: Record<string, string> = {};
    let clock = 0;

    const git = (...args: string[]) => {
        const date = `2024-01-01T00:${String(clock).padStart(2, '0')}:00Z`;
        const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_SYSTEM: os.devNull };
        return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' });
    };
    const commit = (message: string, file: string, content: string) => {
        clock++;
        fs.writeFileSync(path.join(repo, file), content);
        git('add', '-A');
        git('commit', '-qm', message);
    };
    const runGit = (args: string[], cwd: string, options = { trim: true }) => new Promise<string>((resolve, reject) =>
        execFile('git', args, { cwd }, (error, stdout) => error ? reject(error) : resolve(options.trim ? stdout.trim() : stdout)));
    const snapshot = (id: string, content: string | null, minute: number): Snapshot => {
        if (content !== null) stored[id] = content;
        return { id, timestamp: Date.UTC(2024, 0, 1, 0, minute), filePath: 'pkg/new.txt', eventType: 'save', storagePath: id };
    };

    beforeAll(() => {
        fs.mkdirSync(path.join(repo, 'pkg'), { recursive: true });
        fs.mkdirSync(plain);
        git('init', '-q');
        commit('create', 'pkg/old.txt', numbered(20));
        commit('change 10', 'pkg/old.txt', numbered(20, { 10: 'ten v2' }));
        commit('change 18', 'pkg/old.txt', numbered(20, { 10: 'ten v2', 18: 'eighteen v2' }));
        git('mv', 'pkg/old.txt', 'pkg/new.txt');
        commit('rename', 'pkg/new.txt', numbered(20, { 10: 'ten v2', 18: 'eighteen v2' }));
        commit('change 10 again', 'pkg/new.txt', numbered(20, { 10: 'ten v3', 18: 'eighteen v2' }));

        // The same Git commands as main.js, on a real repository.
        const channels: Record<string, (request: Record<string, string>) => Promise<unknown>> = {
            'git:fileHistory': r => runGit(['log', '-p', '--follow', PRETTY_COMMIT, '--date=iso', '--', r.filePath], r.repoPath),
            'git:show': r => runGit(['show', `${r.ref}:${r.filePath}`], r.repoPath, { trim: false }),
            'git:selectionHistory': r => selectionCommits(runGit, r as unknown as Parameters<typeof selectionCommits>[1]),
            'git:searchHistory': async r => toPipeLines(await runGit(['log', `-S${r.searchText}`, PRETTY_COMMIT, '--date=iso', '--', r.filePath], r.repoPath)),
            'fs:readChronosSnapshotContent': async r => {
                if (!(r.storagePath in stored)) throw new Error('missing');
                return stored[r.storagePath];
            },
        };
        vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: (channel: string, request: Record<string, string>) => channels[channel](request) } } });
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterAll(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        fs.rmSync(root, { recursive: true, force: true });
    });

    const source = { repoPath: repo, filePath: 'pkg/new.txt', snapshots: [] as Snapshot[], commits: [] };
    const committed = numbered(20, { 10: 'ten v3', 18: 'eighteen v2' });
    const messages = (history: { commits: { message: string }[] }) => history.commits.map(c => c.message);
    const target = ['change 10 again', 'change 10', 'create'];

    it('lists the commits that changed the lines, across a rename, with their paths', async () => {
        const history = await loadSelectionHistory({ ...source, text: committed, side: working, startLine: 10, endLine: 10 });
        expect(messages(history)).toEqual(target);
        expect(history.commits[1]).toMatchObject({ newPath: 'pkg/old.txt', block: { start: 9, end: 10 }, parentBlock: { start: 9, end: 10 } });
    });

    it('accounts for uncommitted lines above the selection', async () => {
        const history = await loadSelectionHistory({ ...source, text: text('A', 'B', 'C') + committed, side: working, startLine: 13, endLine: 13 });
        expect(messages(history)).toEqual(target);
    });

    it('finds nothing in Git for lines that were never committed', async () => {
        const history = await loadSelectionHistory({ ...source, text: committed + text('X', 'Y'), side: working, startLine: 21, endLine: 22 });
        expect(history).toMatchObject({ commits: [], gitError: undefined });
    });

    it('starts from the version on screen, not from the last commit', async () => {
        const commits = await getFileHistory(repo, 'pkg/new.txt');
        const old = commits.find(c => c.message === 'change 18')!;
        const side = { ref: `${old.id}~1`, path: 'pkg/old.txt', until: 0 };
        const history = await loadSelectionHistory({ ...source, text: numbered(20, { 10: 'ten v2' }), side, startLine: 10, endLine: 10 });
        expect(messages(history)).toEqual(['change 10', 'create']);
    });

    it('starts a snapshot from the commit it was based on', async () => {
        const side = { ref: null, path: 'pkg/new.txt', until: Date.UTC(2024, 0, 1, 0, 3, 30) };
        const history = await loadSelectionHistory({ ...source, text: text('A') + numbered(20, { 10: 'ten v2' }), side, startLine: 11, endLine: 11 });
        expect(messages(history)).toEqual(['change 10', 'create']);
    });

    it('works when the project is a folder inside the repository', async () => {
        const history = await loadSelectionHistory({ ...source, repoPath: path.join(repo, 'pkg'), filePath: 'new.txt', text: committed, side: { ...working, path: 'new.txt' }, startLine: 10, endLine: 10 });
        expect(messages(history)).toEqual(target);
    });

    const snapshots = [
        snapshot('s1', text('a', 'c'), 1),
        snapshot('s2', text('a', 'b1', 'c'), 2),
        snapshot('s3', text('new', 'a', 'b1', 'c'), 3),
        snapshot('gone', null, 4),
        snapshot('s5', text('new', 'a', 'b2', 'c'), 5),
        snapshot('s6', text('new', 'a', 'b2', 'c', 'end'), 6),
    ];

    it('keeps the snapshots where the block changed, and stops where it appeared, without Git', async () => {
        const current = text('top', 'new', 'a', 'b3', 'c', 'end');
        const history = await loadSelectionHistory({ ...source, repoPath: plain, snapshots, text: current, side: working, startLine: 4, endLine: 4 });
        expect(history.snapshots.map(s => s.id)).toEqual(['s5', 's2']);
        expect(history.snapshots.map(s => linesOf(stored[s.id], s.block!))).toEqual(['b2', 'b1']);
        expect(history).toMatchObject({ commits: [], gitError: undefined });
    });

    it('ignores snapshots newer than the version on screen', async () => {
        const side = { ...working, until: snapshots[2].timestamp };
        const history = await loadSelectionHistory({ ...source, repoPath: plain, snapshots, text: stored.s3, side, startLine: 3, endLine: 3 });
        expect(history.snapshots.map(s => s.id)).toEqual(['s2']);
    });

    it('keeps the local history when Git fails', async () => {
        const side = { ref: 'missing', path: 'pkg/new.txt', until: Infinity };
        const history = await loadSelectionHistory({ ...source, snapshots, text: stored.s6, side, startLine: 3, endLine: 3 });
        expect(history.snapshots).toHaveLength(2);
        expect(history.gitError).toBeTruthy();
    });

    it('finds the versions that added or removed a text', async () => {
        const history = await loadTextHistory({ ...source, snapshots, text: 'b1' });
        expect(history.snapshots.map(s => s.id)).toEqual(['s5', 's2']);
        expect(messages(await loadTextHistory({ ...source, text: 'ten v3' }))).toEqual(['change 10 again']);
    });
});

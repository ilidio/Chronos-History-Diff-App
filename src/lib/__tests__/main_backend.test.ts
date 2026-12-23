import type { IpcBridge } from '../types';
import * as utils from '../../../main-utils';
// @vitest-environment node
import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    parseCommitLog, toPipeLines, isWritablePath, isPathExcluded,
    buildSearchIndex, serializeIndex, deserializeIndex, queryIndex,
    buildAiRequest, requestAi, extractText, imageMimeType,
} from '../../../main-utils';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-backend-'));
const project = path.join(root, 'project');
fs.mkdirSync(path.join(project, '.git'), { recursive: true });
fs.symlinkSync(root, path.join(project, 'escape'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const header = (...fields: string[]) => ['COMMIT', ...fields].join('\x1f');

describe('git log parsing', () => {
    const output = `${header('h1', 'A | B', 'd', 'x || y')}\ndiff --git a/f b/f\n+if (a || b) {}`;

    it('keeps pipes and lists the following lines', () => {
        expect(parseCommitLog(output)[0]).toMatchObject({ id: 'h1', author: 'A | B', message: 'x || y' });
    });

    it('returns one four-field line per commit, without patch lines', () => {
        const lines = toPipeLines(output).split('\n');
        expect(lines).toHaveLength(1);
        expect(lines[0].split('|')).toEqual(['h1', 'A \u2223 B', 'd', 'x \u2223\u2223 y']);
    });
});

describe('isWritablePath', () => {
    const can = (target: string, files: string[] = []) => isWritablePath(target, [project], files);

    it('allows project files and picked files only', () => {
        expect(can(path.join(project, 'src', 'new.ts'))).toBe(true);
        expect(can(path.join(root, 'other.txt'))).toBe(false);
        expect(can(path.join(root, 'report.html'), [path.join(root, 'report.html')])).toBe(true);
    });

    it('rejects .git, traversal, symlink escapes and relative paths', () => {
        expect(can(path.join(project, '.git', 'hooks', 'pre-commit'))).toBe(false);
        expect(can(`${project}/../outside.txt`)).toBe(false);
        expect(can(path.join(project, 'escape', 'outside.txt'))).toBe(false);
        expect(can('src/a.ts')).toBe(false);
    });
});

describe('isPathExcluded', () => {
    it('matches names, globs and folders', () => {
        expect(isPathExcluded('a/b/debug.log', ['*.log'])).toBe(true);
        expect(isPathExcluded('a/build/x.js', ['build'])).toBe(true);
        expect(isPathExcluded('src/gen/x.js', ['src/gen/'])).toBe(true);
        expect(isPathExcluded('src/app.js', ['*.log', 'build', ''])).toBe(false);
    });
});

describe('search index', () => {
    fs.writeFileSync(path.join(project, 'a.js'), 'class A { constructor() {} toString() {} }');
    fs.writeFileSync(path.join(project, 'bin.dat'), Buffer.from([0, 1, 2, 99, 111, 110]));
    fs.writeFileSync(path.join(project, 'huge.txt'), 'constructor '.repeat(20000));

    it('survives prototype words, skips binary and huge files, and reloads from disk', async () => {
        const built = await buildSearchIndex(project, ['a.js', 'bin.dat', 'huge.txt'], null, []);
        expect([...built.files.keys()]).toEqual(['a.js']);
        const reloaded = deserializeIndex(serializeIndex(built));
        expect(queryIndex(reloaded, { query: 'constructor tostring' }).files.map((f: { path: string }) => f.path)).toEqual(['a.js']);
        expect(queryIndex(reloaded, { query: 'valueof' }).files).toEqual([]);
    });
});

describe('AI requests', () => {
    it('builds Gemini and OpenAI requests, with custom endpoints', () => {
        const gemini = buildAiRequest({ apiKey: 'k' }, 'hi');
        expect(gemini.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent');
        const openai = buildAiRequest({ provider: 'openai', apiKey: 'k', model: 'm', endpoint: 'https://x.test/v1/' }, 'hi');
        expect(openai.url).toBe('https://x.test/v1/chat/completions');
        expect(openai.init.headers.Authorization).toBe('Bearer k');
        expect(() => buildAiRequest({ endpoint: 'file:///etc' }, 'hi')).toThrow('http');
    });

    it('normalises OpenAI answers and reports empty ones', async () => {
        const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: 'x' } }] }) });
        const data = await requestAi({ provider: 'openai', apiKey: 'k' }, 'hi', fetchImpl);
        expect(data.candidates[0].finishReason).toBe('MAX_TOKENS');
        expect(() => extractText({ promptFeedback: { blockReason: 'SAFETY' } })).toThrow('SAFETY');
    });

    it('only treats image extensions as images', () => {
        expect(imageMimeType('a/B.PNG')).toBe('image/png');
        expect(imageMimeType('a.constructor')).toBeNull();
    });
});

describe('preload', () => {
    const source = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../..', file), 'utf8');

    function load() {
        let api!: IpcBridge;
        const ipcRenderer = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn(), removeAllListeners: vi.fn() };
        const electron = { ipcRenderer, contextBridge: { exposeInMainWorld: (_: string, value: { ipcRenderer: IpcBridge }) => { api = value.ipcRenderer; } } };
        new Function('require', source('preload.js'))(() => electron);
        return { api, ipcRenderer };
    }

    it('allows every channel main handles, and no other', async () => {
        const { api } = load();
        const handled = [...source('main.js').matchAll(/ipcMain\.handle\('([^']+)'/g)].map(m => m[1]);
        for (const channel of handled) await api.invoke(channel);
        await expect(api.invoke('shell:exec')).rejects.toThrow('not allowed');
    });

    it('unsubscribes the listener it registered', () => {
        const { api, ipcRenderer } = load();
        const unsubscribe = api.on('menu:open-folder', () => {});
        unsubscribe?.();
        expect(ipcRenderer.removeListener).toHaveBeenCalledWith('menu:open-folder', ipcRenderer.on.mock.calls[0][1]);
    });
});

describe('checkoutPullRequest', () => {
    const git = (answers: Record<string, string>) => {
        const calls: string[] = [];
        const run = async (args: string[]) => { calls.push(args.join(' ')); return answers[args[0]] || ''; };
        return { run, calls };
    };

    it('creates a local branch from the pull request', async () => {
        const { run, calls } = git({});
        await expect(utils.checkoutPullRequest(run, '/repo', 7)).resolves.toBe('pr-7');
        expect(calls).toContain('switch -c pr-7 FETCH_HEAD');
    });

    it('refuses with local changes or a bad number', async () => {
        await expect(utils.checkoutPullRequest(git({ status: ' M a' }).run, '/repo', 7)).rejects.toThrow('stash');
        await expect(utils.checkoutPullRequest(git({}).run, '/repo', Number('x'))).rejects.toThrow('Invalid');
    });
});

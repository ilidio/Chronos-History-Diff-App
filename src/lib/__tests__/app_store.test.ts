// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as store from '../../../app-store';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-store-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

// Reversible stand-in for Electron's safeStorage.
const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text).reverse(),
    decryptString: (data: Buffer) => Buffer.from(data).reverse().toString(),
};

describe('milestones', () => {
    it('stores copies outside the project and still lists legacy ones', () => {
        const repo = path.join(dir, 'repo');
        const history = path.join(repo, '.history');
        fs.mkdirSync(history, { recursive: true });
        fs.writeFileSync(path.join(repo, 'a.txt'), 'A');
        fs.writeFileSync(path.join(history, 'milestones.json'), JSON.stringify([
            { id: 'old', name: 'Old', timestamp: 1, files: [{ originalPath: 'a.txt', milestonePath: 'a.txt' }, { originalPath: 'x', milestonePath: '../../../x' }] },
        ]));
        const before = fs.readdirSync(history);
        const storeDir = store.milestoneStoreDir(path.join(dir, 'userData'), repo);

        store.createMilestone(storeDir, { repoPath: repo, name: 'New', description: '', files: [path.join(repo, 'a.txt')] });
        const [created, legacy] = store.listMilestones(storeDir, history);

        expect(fs.readFileSync(created.files[0].storedPath, 'utf8')).toBe('A');
        expect(created.files[0].storedPath.startsWith(storeDir)).toBe(true);
        expect(legacy.files).toHaveLength(1); // the path escaping the folder is dropped
        expect(fs.readdirSync(history)).toEqual(before);
    });

    it('rejects files outside the project', () => {
        const repo = path.join(dir, 'repo');
        fs.mkdirSync(repo);
        expect(() => store.createMilestone(path.join(dir, 's'), { repoPath: repo, name: 'n', description: '', files: ['../x'] })).toThrow('outside');
    });
});

describe('GitHub token', () => {
    const fakeGit = (local: string) => {
        const calls: string[] = [];
        const run = async (args: string[]) => {
            calls.push(args.join(' '));
            if (args.includes('--get')) { if (local) return local; throw new Error('unset'); }
            return '';
        };
        return { run, calls };
    };

    it('moves a plain text token out of the repository config', async () => {
        const file = path.join(dir, 'token');
        const { run, calls } = fakeGit('secret-token');
        await expect(store.resolveToken({ file, safeStorage, runGit: run, repoPath: '/repo' })).resolves.toBe('secret-token');
        expect(fs.readFileSync(file, 'utf8')).not.toContain('secret-token');
        expect(calls).toContain('config --local --unset-all github.token');
    });

    it('leaves the config alone when it cannot encrypt', async () => {
        const unavailable = { ...safeStorage, isEncryptionAvailable: () => false };
        const { run, calls } = fakeGit('secret-token');
        await store.resolveToken({ file: path.join(dir, 't'), safeStorage: unavailable, runGit: run, repoPath: '/repo' });
        expect(calls.some(c => c.includes('unset'))).toBe(false);
        expect(() => store.saveToken(path.join(dir, 't'), unavailable, 'x')).toThrow('key store');
    });
});

describe('GitHub API', () => {
    it('only recognises github.com remotes', () => {
        const expected = { owner: 'a', repo: 'b.c' };
        for (const url of ['https://github.com/a/b.c.git', 'git@github.com:a/b.c.git', 'ssh://git@github.com/a/b.c']) {
            expect(store.parseGitHubRemote(url)).toEqual(expected);
        }
        expect(store.parseGitHubRemote('https://github.com.evil.example/a/b')).toBeNull();
        expect(store.parseGitHubRemote('https://evil.example/github.com/a/b')).toBeNull();
    });

    it('drops pull requests from the issue list', async () => {
        const fetchImpl = async () => ({ ok: true, json: async () => [{ id: 1 }, { id: 2, pull_request: {} }] });
        await expect(store.listIssues({ owner: 'a', repo: 'b' }, '', fetchImpl as unknown as typeof fetch)).resolves.toEqual([{ id: 1 }]);
    });
});

// @vitest-environment node
import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync, execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getConflictVersions, extractMergeResult, isTrustedDevCertificate } from '../../../main-utils';

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'chronos-conflict-'));
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, stdio: 'pipe' });
const write = (content: string) => fs.writeFileSync(path.join(repo, 'sub', 'a.txt'), content);
const runGit = (args: string[], cwd: string, options = { trim: true }) => new Promise<string>((resolve, reject) =>
    execFile('git', args, { cwd }, (error, stdout) => error ? reject(error) : resolve(options.trim ? stdout.trim() : stdout)));

fs.mkdirSync(path.join(repo, 'sub'));
git('init');
git('config', 'core.autocrlf', 'false');
git('checkout', '-b', 'main');
write('base\n'); git('add', '.'); git('commit', '-m', 'base');
git('checkout', '-b', 'other'); write('theirs\n'); git('commit', '-am', 'theirs');
git('checkout', 'main'); write('ours\n'); git('commit', '-am', 'ours');
try { git('merge', 'other'); } catch { /* the conflict is what we want */ }

afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('getConflictVersions', () => {
    const expected = { base: 'base\n', ours: 'ours\n', theirs: 'theirs\n' };

    it('reads the three stages from an absolute path', async () => {
        await expect(getConflictVersions(runGit, repo, path.join(repo, 'sub', 'a.txt'))).resolves.toEqual(expected);
    });

    it('works when the project is a subfolder of the repository', async () => {
        await expect(getConflictVersions(runGit, path.join(repo, 'sub'), path.join(repo, 'sub', 'a.txt'))).resolves.toEqual(expected);
    });

    it('fails instead of returning empty content for a file without conflict', async () => {
        await expect(getConflictVersions(runGit, repo, 'missing.txt')).rejects.toThrow('no merge conflict');
    });
});

describe('extractMergeResult', () => {
    const reply = (text: string, finishReason = 'STOP') => ({ candidates: [{ finishReason, content: { parts: [{ text }] } }] });

    it('strips the code fence and keeps the final newline', () => {
        expect(extractMergeResult(reply('```ts\nconst a = 1;\n```'), 'x\n')).toBe('const a = 1;\n');
    });

    it('rejects truncated or empty answers', () => {
        expect(() => extractMergeResult(reply('half', 'MAX_TOKENS'), 'x')).toThrow('incomplete');
        expect(() => extractMergeResult({}, 'x')).toThrow('no merged content');
    });
});

describe('isTrustedDevCertificate', () => {
    it('only trusts the local dev server', () => {
        expect(isTrustedDevCertificate('wss://localhost:3000/_next', false)).toBe(true);
        expect(isTrustedDevCertificate('https://localhost:3000', true)).toBe(false);
        expect(isTrustedDevCertificate('https://api.github.com', false)).toBe(false);
    });
});

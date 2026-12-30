// Main-process logic, kept apart from Electron so it can be unit tested.
const path = require('path');
const fs = require('fs');
const minimatch = require('minimatch');

// ---- git log output
// `|` can appear in authors and messages, so fields are separated by the unit separator.
const FIELD = '\x1f';
const COMMIT_MARK = `COMMIT${FIELD}`;
const PRETTY_COMMIT = '--pretty=format:COMMIT%x1f%H%x1f%an%x1f%ad%x1f%s';

/** Commit headers of a `git log` output, each with the non-empty lines that follow it. */
function parseCommitLog(output) {
    const commits = [];
    for (const line of output.split('\n')) {
        if (line.startsWith(COMMIT_MARK)) {
            const [, id, author, date, ...message] = line.split(FIELD);
            commits.push({ id, author, date, message: message.join(FIELD), files: [] });
        } else if (line.trim() && commits.length) {
            commits[commits.length - 1].files.push(line.trim());
        }
    }
    return commits;
}

/** `id|author|date|message` lines, dropping any patch text (`git log -L` prints it). */
function toPipeLines(output) {
    const safe = (value) => value.replace(/\|/g, '\u2223');
    return parseCommitLog(output)
        .map(c => [c.id, safe(c.author), c.date, safe(c.message)].join('|'))
        .join('\n');
}

// ---- history of a selection

/** Commits of a `git log -L` output, with the paths and the lines of the block on each side. */
function parseLineLog(output) {
    const commits = [];
    let commit = null;
    const filePath = (line) => {
        let name = line.slice(4).replace(/\t$/, '');
        if (name.startsWith('"')) {
            try { name = JSON.parse(name); } catch {}
        }
        return name === '/dev/null' ? undefined : name.slice(2);
    };
    const extend = (range, start, count) => {
        // Git gives the line before an empty side, and the first line of any other.
        const from = count ? start - 1 : start;
        return range ? { start: Math.min(range.start, from), end: Math.max(range.end, from + count) } : { start: from, end: from + count };
    };

    for (const line of output.split('\n')) {
        if (line.startsWith(COMMIT_MARK)) {
            const [, id, author, date, ...message] = line.split(FIELD);
            commit = { id, author, date, message: message.join(FIELD) };
            commits.push(commit);
        } else if (commit) {
            const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
            if (hunk) {
                const [start, count, newStart, newCount] = hunk.slice(1).map((n = '1') => Number(n));
                commit.parentBlock = extend(commit.parentBlock, start, count);
                commit.block = extend(commit.block, newStart, newCount);
            } else if (!commit.block) {
                // Only before the first hunk: a removed line can also start with `--- `.
                if (line.startsWith('--- ')) commit.oldPath = filePath(line);
                if (line.startsWith('+++ ')) commit.newPath = filePath(line);
            }
        }
    }
    return commits;
}

/** Commits that changed the given lines of `filePath` (from the repository root) at `ref`. */
async function selectionCommits(runGit, { repoPath, ref, filePath, startLine, endLine }) {
    if (!ref || ref.startsWith('-')) throw new Error(`Invalid Git revision: ${ref}`);
    // `-L` takes the path from the current folder, which can be inside the repository.
    const root = await runGit(['rev-parse', '--show-toplevel'], repoPath);
    const output = await runGit([
        '-c', 'core.quotePath=false', 'log', '--no-color', '--src-prefix=a/', '--dst-prefix=b/',
        '-L', `${Number(startLine)},${Number(endLine)}:${filePath}`, PRETTY_COMMIT, '--date=iso', ref, '--',
    ], root, { trim: false });
    return parseLineLog(output);
}

// ---- paths
function isInside(root, target) {
    const relative = path.relative(root, target);
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Resolves symlinks, also for a file that does not exist yet. */
function realPath(target) {
    const resolved = path.resolve(target);
    try {
        return fs.realpathSync(resolved);
    } catch {
        const parent = path.dirname(resolved);
        return parent === resolved ? resolved : path.join(realPath(parent), path.basename(resolved));
    }
}

/** A renderer may write inside opened projects (never `.git`) and to files picked in a save dialog. */
function isWritablePath(target, roots, files) {
    if (typeof target !== 'string' || !path.isAbsolute(target)) return false;
    const real = realPath(target);
    if ([...files].some(file => realPath(file) === real)) return true;
    return [...roots].some(root => {
        const realRoot = realPath(root);
        return isInside(realRoot, real) && !path.relative(realRoot, real).split(path.sep).includes('.git');
    });
}

function isPathExcluded(filePath, excludes) {
    const normalized = filePath.replace(/\\/g, '/');
    return (excludes || []).some(raw => {
        const pattern = String(raw).trim().replace(/\/+$/, '');
        if (!pattern) return false;
        const options = { dot: true, matchBase: !pattern.includes('/') };
        return minimatch.minimatch(normalized, pattern, options)
            || minimatch.minimatch(normalized, `${pattern.includes('/') ? pattern : `**/${pattern}`}/**`, { dot: true });
    });
}

// ---- indexed search
const MAX_INDEXED_BYTES = 100 * 1024;
const wordsOf = (text) => new Set(text.toLowerCase().match(/\b\w{3,}\b/g) || []);

/** Text content, or null for missing, huge and binary files. */
async function readIndexableText(file) {
    try {
        const stats = await fs.promises.stat(file);
        if (!stats.isFile() || stats.size > MAX_INDEXED_BYTES) return null;
        const buffer = await fs.promises.readFile(file);
        return buffer.subarray(0, 8000).includes(0) ? null : buffer.toString('utf8');
    } catch {
        return null;
    }
}

async function buildSearchIndex(repoPath, files, historyDir, snapshots) {
    const index = { repoPath, files: new Map(), snapshots: new Map(), terms: new Map() };
    const addTerms = (content, kind, key) => {
        for (const word of wordsOf(content)) {
            let entry = index.terms.get(word);
            if (!entry) index.terms.set(word, entry = { f: new Set(), s: new Set() });
            entry[kind].add(key);
        }
    };

    for (const file of files) {
        const content = await readIndexableText(path.join(repoPath, file));
        if (content === null) continue;
        index.files.set(file, content);
        addTerms(content, 'f', file);
    }

    for (const snap of historyDir ? snapshots : []) {
        const content = await readIndexableText(path.resolve(historyDir, snap.storagePath || snap.id));
        if (content === null) continue;
        index.snapshots.set(snap.id, {
            ...snap,
            message: snap.label || snap.eventType,
            author: 'Local User',
            date: new Date(snap.timestamp).toISOString(),
            content,
        });
        addTerms(content, 's', snap.id);
    }
    return index;
}

const serializeIndex = (index) => JSON.stringify({
    repoPath: index.repoPath,
    files: [...index.files],
    snapshots: [...index.snapshots],
    terms: [...index.terms].map(([word, e]) => [word, [...e.f], [...e.s]]),
});

function deserializeIndex(json) {
    const data = JSON.parse(json);
    return {
        repoPath: data.repoPath,
        files: new Map(data.files),
        snapshots: new Map(data.snapshots),
        terms: new Map(data.terms.map(([word, f, s]) => [word, { f: new Set(f), s: new Set(s) }])),
    };
}

/** @param {{ repoPath: string, files: Map<string, string>, snapshots: Map<string, any>, terms: Map<string, any> } | null} index
 *  @param {{ query: string, user?: string, since?: string, until?: string }} filters */
function queryIndex(index, { query, user, since, until }) {
    const words = [...wordsOf(query || '')];
    if (!index || words.length === 0) return { files: [], snapshots: [] };

    const intersect = (kind) => words
        .map(word => index.terms.get(word)?.[kind] || new Set())
        .reduce((all, next) => new Set([...all].filter(key => next.has(key))));

    const snippet = (content) => {
        const at = content.toLowerCase().indexOf(query.toLowerCase());
        if (at === -1) return null;
        const start = Math.max(0, at - 40);
        const end = Math.min(content.length, at + query.length + 40);
        return (start > 0 ? '...' : '') + content.substring(start, end) + (end < content.length ? '...' : '');
    };

    const snapshots = [...intersect('s')]
        .map(id => index.snapshots.get(id))
        .filter(s => (!user || s.author.toLowerCase().includes(user.toLowerCase()))
            && (!since || new Date(s.date) >= new Date(since))
            && (!until || new Date(s.date) <= new Date(until)))
        .map(s => ({ ...s, snippet: snippet(s.content) }));

    return {
        files: [...intersect('f')].map(file => ({ path: file, snippet: snippet(index.files.get(file)) })),
        snapshots,
    };
}

// ---- AI providers
const DEFAULT_MODELS = { gemini: 'gemini-3-flash-preview', openai: 'gpt-4o-mini' };
const DEFAULT_ENDPOINTS = {
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
    openai: 'https://api.openai.com/v1',
};

/**
 * The HTTP request for a prompt. A custom endpoint is the API base URL (or the full method URL).
 * @param {{ provider?: string, endpoint?: string, apiKey?: string, model?: string }} config
 * @returns {{ url: string, init: { method: string, headers: Record<string, string>, body: string } }}
 */
function buildAiRequest({ provider, endpoint, apiKey, model }, prompt) {
    const kind = provider === 'openai' ? 'openai' : 'gemini';
    const base = (endpoint || DEFAULT_ENDPOINTS[kind]).trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) throw new Error('The AI endpoint must be an http(s) URL');
    const chosen = model && !(kind === 'openai' && model.startsWith('gemini')) ? model : DEFAULT_MODELS[kind];
    const headers = { 'Content-Type': 'application/json' };

    if (kind === 'openai') {
        headers.Authorization = `Bearer ${apiKey}`;
        return {
            url: base.endsWith('/chat/completions') ? base : `${base}/chat/completions`,
            init: { method: 'POST', headers, body: JSON.stringify({ model: chosen, messages: [{ role: 'user', content: prompt }] }) },
        };
    }
    headers['x-goog-api-key'] = apiKey;
    return {
        url: base.endsWith(':generateContent') ? base : `${base}/models/${encodeURIComponent(chosen)}:generateContent`,
        init: { method: 'POST', headers, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) },
    };
}

/**
 * Calls the provider and returns its answer in the Gemini response shape.
 * @param {{ provider?: string, endpoint?: string, apiKey?: string, model?: string }} config
 * @param {string} prompt
 * @param {any} [fetchImpl]
 */
async function requestAi(config, prompt, fetchImpl = fetch) {
    const { url, init } = buildAiRequest(config, prompt);
    const response = await fetchImpl(url, init);
    const data = await response.json().catch(() => null);
    if (data?.error) throw new Error(data.error.message || String(data.error));
    if (!data || response.ok === false) throw new Error(`The AI request failed (HTTP ${response.status})`);
    if (config.provider !== 'openai') return data;

    const choice = data.choices?.[0];
    const finish = choice?.finish_reason;
    return {
        candidates: choice ? [{
            finishReason: !finish || finish === 'stop' ? 'STOP' : finish === 'length' ? 'MAX_TOKENS' : finish,
            content: { parts: [{ text: choice.message?.content || '' }] },
        }] : [],
    };
}

function extractText(data) {
    const candidate = data?.candidates?.[0];
    const text = candidate?.content?.parts?.map(p => p.text || '').join('');
    if (!text) {
        const reason = candidate?.finishReason || data?.promptFeedback?.blockReason;
        throw new Error(`The AI returned no content${reason ? ` (${reason})` : ''}`);
    }
    return text;
}

// ---- images
const IMAGE_TYPES = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif', svg: 'image/svg+xml',
};
const imageMimeType = (filePath) => {
    const extension = path.extname(filePath).slice(1).toLowerCase();
    return Object.hasOwn(IMAGE_TYPES, extension) ? IMAGE_TYPES[extension] : null;
};

/**
 * Reads the base/ours/theirs stages of a conflicted file.
 * A stage can legitimately be missing (add/add, delete/modify), but a failure to
 * read an existing one must surface: an empty result would be saved over the file.
 */
async function getConflictVersions(runGit, repoPath, filePath) {
    const relative = (path.isAbsolute(filePath) ? path.relative(repoPath, filePath) : filePath)
        .replace(/\\/g, '/');

    const unmerged = await runGit(['ls-files', '-u', '--', relative], repoPath);
    const stages = new Set(unmerged.split('\n').filter(Boolean).map(line => line.split(/\s+/)[2]));
    if (stages.size === 0) throw new Error(`${relative} has no merge conflict in the Git index`);

    // `./` makes Git resolve the path from repoPath, even when it is a subfolder of the repository.
    const read = (stage) => stages.has(stage)
        ? runGit(['show', `:${stage}:./${relative}`], repoPath, { trim: false })
        : Promise.resolve('');

    const [base, ours, theirs] = await Promise.all([read('1'), read('2'), read('3')]);
    return { base, ours, theirs };
}

/** Extracts the merged file from a Gemini response, refusing incomplete answers. */
function extractMergeResult(data, ours) {
    const candidate = data?.candidates?.[0];
    const text = candidate?.content?.parts?.map(p => p.text || '').join('');
    if (!text) throw new Error('The AI returned no merged content');
    if (candidate.finishReason && candidate.finishReason !== 'STOP') {
        throw new Error(`The AI answer is incomplete (${candidate.finishReason}). Resolve this file manually.`);
    }

    const fenced = !ours.startsWith('```') && text.trim().match(/^```[^\n]*\n([\s\S]*?)\n```$/);
    let merged = fenced ? fenced[1] : text;
    if (ours.endsWith('\n') && !merged.endsWith('\n')) merged += '\n';
    return merged;
}

/** Only the local Next.js dev server may use a self-signed certificate. */
function isTrustedDevCertificate(url, isPackaged) {
    if (isPackaged) return false;
    try {
        const { hostname, port } = new URL(url);
        return hostname === 'localhost' && port === '3000';
    } catch {
        return false;
    }
}

const EDITABLE_GIT_KEYS = new Set(['user.name', 'user.email', 'diff.tool']);

/** Keeps very large files within a prompt, telling the model when something was left out. */
function limitForSummary(content, max = 60000) {
    return content.length <= max ? content : `${content.slice(0, max)}\n[... truncated: ${content.length - max} more characters ...]`;
}

/** Checks a GitHub pull request out into a local `pr-<number>` branch. */
async function checkoutPullRequest(runGit, repoPath, number) {
    if (!Number.isInteger(number) || number <= 0) throw new Error('Invalid pull request number');
    const changes = await runGit(['status', '--porcelain', '--untracked-files=no'], repoPath);
    if (changes) throw new Error('Commit or stash your changes before checking out a pull request');

    const branch = `pr-${number}`;
    await runGit(['fetch', 'origin', `pull/${number}/head`], repoPath);
    const exists = await runGit(['branch', '--list', branch], repoPath);
    if (exists) {
        await runGit(['switch', branch], repoPath);
        await runGit(['merge', '--ff-only', 'FETCH_HEAD'], repoPath);
    } else {
        await runGit(['switch', '-c', branch, 'FETCH_HEAD'], repoPath);
    }
    return branch;
}

module.exports = {
    EDITABLE_GIT_KEYS, limitForSummary, checkoutPullRequest,
    getConflictVersions, extractMergeResult, isTrustedDevCertificate,
    PRETTY_COMMIT, parseCommitLog, toPipeLines, parseLineLog, selectionCommits,
    isInside, realPath, isWritablePath, isPathExcluded,
    buildSearchIndex, serializeIndex, deserializeIndex, queryIndex,
    DEFAULT_MODELS, buildAiRequest, requestAi, extractText, imageMimeType,
};

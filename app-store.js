// Data the app owns (milestones, the GitHub token) and the GitHub API calls.
// Nothing here writes into a project or into the shared Chronos history.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isInside, realPath } = require('./main-utils');

const readJson = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;

// ---- Milestones

function milestoneStoreDir(userData, repoPath) {
    const id = crypto.createHash('sha1').update(path.resolve(repoPath)).digest('hex').slice(0, 16);
    return path.join(userData, 'milestones', id);
}

function createMilestone(storeDir, { repoPath, name, description, files }) {
    // Check every file before anything is written.
    const root = realPath(repoPath);
    const selected = files.map(file => {
        const fullPath = path.resolve(repoPath, file);
        const real = realPath(fullPath);
        if (!isInside(root, real)) throw new Error(`File is outside the project: ${file}`);
        return { fullPath, relPath: path.relative(root, real) };
    });

    const id = `milestone_${Date.now()}`;
    const saved = [];
    for (const { fullPath, relPath } of selected) {
        if (!fs.existsSync(fullPath)) continue;
        const destination = path.join(storeDir, id, relPath);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(fullPath, destination);
        saved.push({ originalPath: relPath, milestonePath: relPath });
    }

    const milestone = { id, name, description, timestamp: Date.now(), files: saved };
    const index = path.join(storeDir, 'milestones.json');
    fs.mkdirSync(storeDir, { recursive: true });
    fs.writeFileSync(index, JSON.stringify([...readJson(index, []), milestone], null, 2));
    return milestone;
}

/**
 * The app's milestones plus those older versions saved in the history folder (read only).
 * Each file gets `storedPath`, the absolute path of its copy.
 */
function listMilestones(storeDir, historyDir) {
    const load = (index, filesRoot) => {
        try {
            return readJson(index, []).map(milestone => ({
                ...milestone,
                files: (milestone.files || []).map(file => ({
                    ...file,
                    storedPath: path.join(filesRoot, String(milestone.id), file.milestonePath),
                })).filter(file => isInside(filesRoot, file.storedPath)),
            }));
        } catch (e) {
            console.error(`Failed to read milestones from ${index}:`, e.message);
            return [];
        }
    };

    return [
        ...load(path.join(storeDir, 'milestones.json'), storeDir),
        ...(historyDir ? load(path.join(historyDir, 'milestones.json'), path.join(historyDir, 'milestones')) : []),
    ];
}

// ---- GitHub token, encrypted with the operating system's key store (Electron safeStorage)

function saveToken(file, safeStorage, token) {
    if (!token) {
        fs.rmSync(file, { force: true });
        return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('The system key store is not available, so the token cannot be saved securely');
    }
    fs.writeFileSync(file, safeStorage.encryptString(token), { mode: 0o600 });
}

function readToken(file, safeStorage) {
    if (!fs.existsSync(file)) return '';
    try {
        return safeStorage.decryptString(fs.readFileSync(file));
    } catch (e) {
        console.error('Failed to read the GitHub token:', e.message);
        return '';
    }
}

/**
 * The stored token. Older versions kept it in plain text in the repository's Git config:
 * it is moved to the encrypted store, and removed from the repository only once saved.
 */
async function resolveToken({ file, safeStorage, runGit, repoPath }) {
    const stored = readToken(file, safeStorage);
    const read = (scope) => runGit(['config', ...scope, '--get', 'github.token'], repoPath).catch(() => '');
    const local = repoPath ? await read(['--local']) : '';
    if (local && safeStorage.isEncryptionAvailable()) {
        if (!stored) saveToken(file, safeStorage, local);
        await runGit(['config', '--local', '--unset-all', 'github.token'], repoPath);
        return stored || local;
    }
    // A global setting belongs to the user: use it, but leave it where it is.
    return stored || local || (repoPath ? await read([]) : '');
}

// ---- GitHub API

function parseGitHubRemote(url) {
    const match = String(url || '').trim()
        .match(/^(?:(?:https?|ssh):\/\/(?:[^@/]+@)?|[^@/]+@)?github\.com(?::\d+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
    return match ? { owner: match[1], repo: match[2] } : null;
}

async function githubGet(remote, resource, token, fetchImpl = fetch) {
    const headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchImpl(`https://api.github.com/repos/${remote.owner}/${remote.repo}/${resource}`, { headers });
    if (!response.ok) throw new Error(`GitHub request failed (${response.status})`);
    return response.json();
}

async function listPullRequests(remote, token, fetchImpl) {
    const pulls = await githubGet(remote, 'pulls', token, fetchImpl);
    return Promise.all(pulls.map(async pr => {
        const status = await githubGet(remote, `commits/${pr.head.sha}/status`, token, fetchImpl).catch(() => null);
        return status ? { ...pr, status: status.state } : pr;
    }));
}

async function listIssues(remote, token, fetchImpl) {
    const issues = await githubGet(remote, 'issues?state=open&sort=updated', token, fetchImpl);
    // The issues endpoint returns pull requests too.
    return issues.filter(issue => !issue.pull_request);
}

module.exports = {
    milestoneStoreDir, createMilestone, listMilestones,
    saveToken, readToken, resolveToken,
    parseGitHubRemote, listPullRequests, listIssues,
};

// src/lib/electron.ts
// This file is a bridge to Electron's ipcRenderer for main process communications.

import type {
    BlameEntry, BranchInfo, Commit, DailyCommit, DiffResult, ElectronWindow, HistoryIndex,
    IpcBridge, LineRange, LogCommit, Milestone, SearchResult, Snapshot,
} from './types';

/**
 * Robustly get the ipcRenderer from the window object.
 * We use dynamic require to avoid issues with bundlers and SSR.
 */
const getIpc = (): IpcBridge | null => {
    if (typeof window !== 'undefined') {
        const host = window as unknown as ElectronWindow;
        // 1. Try window.electron (Preload pattern - most reliable)
        if (host.electron?.ipcRenderer) {
            return host.electron.ipcRenderer;
        }
        // 2. Try window.require (Standard nodeIntegration: true)
        if (host.require) {
            try {
                return host.require('electron').ipcRenderer ?? null;
            } catch {}
        }
    }
    return null;
};

// Helper for invoking IPC with error handling
async function safeInvoke<T = void>(channel: string, ...args: unknown[]): Promise<T> {
    const ipc = getIpc();
    if (!ipc) {
        console.warn(`ipcRenderer not available for channel: ${channel}`);
        // Return a default value or throw depending on the use case
        if (channel.startsWith('dialog:')) return { canceled: true, filePaths: [] } as T;
        if (channel === 'fs:readChronosHistoryIndex') return { snapshots: [] } as T;
        return null as T;
    }
    try {
        return await ipc.invoke(channel, ...args) as T;
    } catch (e) {
        console.error(`Error invoking IPC channel ${channel}:`, e);
        throw e;
    }
}

// AI settings saved by the Settings dialog. Callers keep passing what they know;
// these fill in the provider and endpoint and replace their built-in defaults.
const LEGACY_MODEL = 'gemini-1.5-flash';
const DEFAULT_MODELS: Record<string, string> = { gemini: 'gemini-3-flash-preview', openai: 'gpt-4o-mini' };

function aiSettings(model?: string, language?: string, endpoint?: string) {
    const stored = (key: string) => (typeof localStorage !== 'undefined' && localStorage.getItem(key)) || '';
    const provider = stored('ai_provider') || 'gemini';
    let chosen = (model && model !== LEGACY_MODEL ? model : stored('ai_model')) || DEFAULT_MODELS[provider] || DEFAULT_MODELS.gemini;
    if (provider === 'openai' && chosen.startsWith('gemini')) chosen = DEFAULT_MODELS.openai;
    return {
        provider,
        endpoint: endpoint || stored('ai_endpoint'),
        model: chosen,
        language: language && language !== 'English' ? language : stored('ai_language') || 'English',
    };
}

// Fields of a `git log` header, separated by the unit separator (`|` is valid in messages).
const COMMIT_MARK = 'COMMIT\x1f';

function parseLogWithPatches(output: string): LogCommit[] {
    const commits: LogCommit[] = [];
    let currentCommit: LogCommit | null = null;
    let captureDiff = false;

    for (const line of output.split('\n')) {
        if (line.startsWith(COMMIT_MARK)) {
            if (currentCommit) commits.push(currentCommit);
            const [, id, author, date, ...message] = line.split('\x1f');
            currentCommit = { id, author, date, message: message.join('\x1f'), timestamp: new Date(date).getTime(), diff: '', oldPath: '', newPath: '' };
            captureDiff = false;
        } else if (currentCommit) {
            if (line.startsWith('diff --git')) {
                captureDiff = true;
                currentCommit.diff += line + '\n';
                // Parse: diff --git a/old_path b/new_path
                const match = line.match(/diff --git a\/(.*) b\/(.*)/);
                if (match) {
                    currentCommit.oldPath = match[1];
                    currentCommit.newPath = match[2];
                }
            } else if (captureDiff) {
                currentCommit.diff += line + '\n';
            }
        }
    }
    if (currentCommit) commits.push(currentCommit);
    return commits;
}

// File System IPC handlers
export async function readAllFiles(directoryPath: string) {
    return safeInvoke<{ name: string, path: string, isDirectory: boolean, isFile: boolean }[]>('fs:readAllFiles', directoryPath);
}

export async function readChronosHistoryIndex(repoPath: string): Promise<HistoryIndex> {
    return safeInvoke<HistoryIndex>('fs:readChronosHistoryIndex', repoPath);
}

export async function readChronosSnapshotContent(repoPath: string, storagePath: string): Promise<string> {
    const result = await safeInvoke<string>('fs:readChronosSnapshotContent', { repoPath, storagePath });
    return result || '';
}

export async function writeFile(filePath: string, content: string): Promise<void> {
    return safeInvoke('fs:writeFile', { path: filePath, content });
}

export async function saveFile(defaultPath: string, filters: { name: string, extensions: string[] }[]) {
    return safeInvoke<{ canceled: boolean, filePath?: string }>('dialog:saveFile', { defaultPath, filters });
}

// Git-related IPC handlers
export async function showBinary(repoPath: string, ref: string, filePath: string): Promise<string | null> {
    return safeInvoke<string | null>('git:showBinary', { repoPath, ref, filePath });
}

export async function getDiffDetails(repoPath: string, filePath: string, staged: boolean) {
    const result = await safeInvoke<DiffResult>('git:diffDetails', { repoPath, filePath, staged });
    return result || { patch: '', original: '', modified: '' };
}

export async function getConflictVersions(repoPath: string, filePath: string): Promise<{ base: string, ours: string, theirs: string }> {
    const result = await safeInvoke<{ base: string, ours: string, theirs: string }>('git:getConflictVersions', { repoPath, filePath });
    return result || { base: '', ours: '', theirs: '' };
}

export async function compareFiles(repoPath: string, pathA: string, refA: string | null, pathB: string, refB: string | null) {
    const result = await safeInvoke<DiffResult>('git:compareFiles', { repoPath, pathA, refA, pathB, refB });
    return result || { patch: '', original: '', modified: '' };
}

export async function cloneRepo(url: string, destination: string): Promise<void> {
    return safeInvoke('git:clone', { url, destination });
}

export async function getGitBlame(repoPath: string, filePath: string): Promise<BlameEntry[]> {
    const output = await safeInvoke<string>('git:blame', { repoPath, filePath });
    if (!output) return [];
    return parseBlamePorcelain(output);
}

function parseBlamePorcelain(output: string): BlameEntry[] {
    const lines = output.split('\n');
    const result: BlameEntry[] = [];
    const commits: Record<string, Record<string, string>> = {};
    
    let i = 0;
    while (i < lines.length) {
        const header = lines[i];
        if (!header || header.startsWith('\t')) { 
            i++; 
            continue; 
        }
        
        const parts = header.split(' ');
        if (parts.length < 4) { 
            i++; 
            continue; 
        }
        
        const hash = parts[0];
        const finalLine = parseInt(parts[2]);

        i++;
        // If it's a new commit, read the details
        if (!commits[hash]) {
            commits[hash] = { hash };
            while (i < lines.length && !lines[i].startsWith('\t')) {
                const infoLine = lines[i];
                const spaceIndex = infoLine.indexOf(' ');
                if (spaceIndex !== -1) {
                    const key = infoLine.substring(0, spaceIndex);
                    const value = infoLine.substring(spaceIndex + 1);
                    commits[hash][key] = value;
                }
                i++;
            }
        } else {
            // Already seen, skip to the code line
            while (i < lines.length && !lines[i].startsWith('\t')) {
                i++;
            }
        }

        if (i < lines.length && lines[i].startsWith('\t')) {
            const content = lines[i].substring(1);
            result.push({
                line: finalLine,
                hash,
                author: commits[hash].author || 'Unknown',
                authorTime: parseInt(commits[hash]['author-time'] || '0'),
                summary: commits[hash].summary || '',
                content
            });
            i++;
        }
    }
    return result.sort((a, b) => a.line - b.line);
}

export async function getFileHistory(repoPath: string, filePath: string): Promise<LogCommit[]> {
    const output = await safeInvoke<string>('git:fileHistory', { repoPath, filePath });
    return output ? parseLogWithPatches(output) : [];
}

export async function getLog(repoPath: string, count = 50, filePath?: string): Promise<LogCommit[]> {
    const output = await safeInvoke<string>('git:log', { repoPath, count, filePath });
    return output ? parseLogWithPatches(output) : [];
}

export async function getRepoStatus(repoPath: string): Promise<{ files: { path: string, status: string }[] }> {
    const output = await safeInvoke<string>('git:status', repoPath);
    if (!output) return { files: [] };
    const files = output.split('\n').filter((l: string) => l).map((line: string) => {
        const status = line.substring(0, 2);
        const path = line.substring(3);
        let readableStatus = status; // Pass through raw status for conflict detection
        if (status === 'M ') readableStatus = 'Staged';
        if (status === ' M') readableStatus = 'Unstaged';
        if (status === 'A ') readableStatus = 'Added';
        if (status === '??') readableStatus = 'Untracked';
        return { path, status: readableStatus };
    });
    return { files };
}

export async function getBranches(repoPath: string, filePath?: string): Promise<BranchInfo[]> {
    const output = await safeInvoke<string>('git:branches', { repoPath, filePath });
    if (!output) return [];
    return output.split('\n').filter((l: string) => l).map((line: string) => {
        const [commitId, refName, head] = line.split('|');
        const name = refName.replace('refs/heads/', '').replace('refs/remotes/', '');
        return { 
            name, 
            commitId, 
            isCurrentRepositoryHead: head === '*',
            isRemote: refName.startsWith('refs/remotes/')
        };
    });
}

export async function gitShow(repoPath: string, ref: string, filePath: string): Promise<string> {
    return safeInvoke<string>('git:show', { repoPath, ref, filePath });
}

export async function getConfig(repoPath: string): Promise<string> {
    return safeInvoke<string>('git:config', repoPath);
}

export async function setConfig(repoPath: string, key: string, value: string): Promise<void> {
    return safeInvoke('git:setConfig', { repoPath, key, value });
}

export async function lsFiles(repoPath: string): Promise<string> {
    return safeInvoke<string>('git:lsFiles', repoPath);
}

export async function getCommitsForDate(repoPath: string, since: string, until: string): Promise<DailyCommit[]> {
    return safeInvoke<DailyCommit[]>('git:commitsForDate', { repoPath, since, until });
}

export async function generateDailyBrief(commits: DailyCommit[], apiKey: string, endpoint: string, model: string, language: string): Promise<string> {
    return safeInvoke<string>('git:dailyBrief', { commits, apiKey, ...aiSettings(model, language, endpoint) });
}

export async function createMilestone(repoPath: string, name: string, description: string, files: string[]): Promise<Milestone> {
    return safeInvoke<Milestone>('chronos:createMilestone', { repoPath, name, description, files });
}

export async function getMilestones(repoPath: string): Promise<Milestone[]> {
    return (await safeInvoke<Milestone[]>('chronos:getMilestones', repoPath)) || [];
}

export async function getExcludes(): Promise<string[]> {
    return (await safeInvoke<string[]>('chronos:getExcludes')) || [];
}

export async function setExcludes(list: string[]): Promise<void> {
    return safeInvoke('chronos:setExcludes', list);
}

/** `data:` URL of an image, from the working file (`ref` null) or a Git revision. */
export async function getFileDataUrl(repoPath: string, filePath: string, ref: string | null): Promise<string | null> {
    return (await safeInvoke<string>('git:fileDataUrl', { repoPath, filePath, ref })) || null;
}

export async function semanticSearch(query: string, history: { id: string, author: string, date: string, message: string }[], apiKey: string, model: string, context?: string, language?: string): Promise<string[]> {
    return safeInvoke<string[]>('ai:semanticSearch', { query, history, apiKey, context, ...aiSettings(model, language) });
}

export async function resolveConflict(base: string, ours: string, theirs: string, apiKey: string, model: string, language: string): Promise<string> {
    return safeInvoke<string>('ai:resolveConflict', { base, ours, theirs, apiKey, ...aiSettings(model, language) });
}

export async function summarizeDiff(original: string, modified: string, apiKey: string, model: string, context?: string, language?: string): Promise<string> {
    return safeInvoke<string>('ai:summarizeDiff', { original, modified, apiKey, context, ...aiSettings(model, language) });
}

/** Commits that changed `block`, a place in `filePath` (from the repository root) at `ref`. */
export async function getSelectionCommits(repoPath: string, ref: string, filePath: string, block: LineRange): Promise<Commit[]> {
    return (await safeInvoke<Commit[]>('git:selectionHistory', { repoPath, ref, filePath, startLine: block.start + 1, endLine: block.end })) || [];
}

export async function getSearchHistory(repoPath: string, filePath: string, searchText: string): Promise<Commit[]> {
    const output = await safeInvoke<string>('git:searchHistory', { repoPath, filePath, searchText });
    return (output || '').split('\n').filter(line => line.includes('|')).map(line => {
        const [id, author, date, message] = line.split('|');
        return { id, author, date, message };
    });
}

export async function grepHistory(repoPath: string, pattern: string, user?: string, since?: string, until?: string): Promise<SearchResult[]> {
    return safeInvoke<SearchResult[]>('git:grepHistory', { repoPath, pattern, user, since, until });
}

export async function getSearchSnippet(repoPath: string, commitId: string, pattern: string, filePath: string): Promise<string | null> {
    return safeInvoke<string | null>('git:getSearchSnippet', { repoPath, commitId, pattern, filePath });
}

export async function rebuildIndex(repoPath: string): Promise<{ fileCount: number, termCount: number }> {
    return safeInvoke<{ fileCount: number, termCount: number }>('search:rebuildIndex', repoPath);
}

export async function indexedSearch(query: string, user?: string, since?: string, until?: string): Promise<{ files: { path: string }[], snapshots: SearchResult[] }> {
    return safeInvoke<{ files: { path: string }[], snapshots: SearchResult[] }>('search:indexedSearch', { query, user, since, until });
}

// Dialog for opening a directory
export async function getLocalBlame(
    repoPath: string, 
    filePath: string, 
    currentContent: string,
    snapshots: Snapshot[]
): Promise<(Partial<BlameEntry> | null)[]> {
    const lines = currentContent.split('\n');
    const result: (Partial<BlameEntry> | null)[] = new Array(lines.length).fill(null);
    
    // Sort snapshots newest to oldest
    const sortedSnapshots = [...snapshots].sort((a, b) => b.timestamp - a.timestamp);
    const limit = Math.min(sortedSnapshots.length, 20); // Check last 20 snapshots
    
    // Load snapshot contents
    const snapshotContents: string[][] = [];
    for (let i = 0; i < limit; i++) {
        const content = await readChronosSnapshotContent(repoPath, sortedSnapshots[i].storagePath || '');
        snapshotContents.push(content.split('\n'));
    }

    for (let l = 0; l < lines.length; l++) {
        const currentLine = lines[l];
        for (let s = 0; s < limit; s++) {
            const sLines = snapshotContents[s];
            if (l < sLines.length && sLines[l] === currentLine) {
                // This line matches the snapshot. 
                // We keep looking for the oldest consecutive snapshot that matches.
                result[l] = {
                    snapshotId: sortedSnapshots[s].id,
                    snapshotTimestamp: sortedSnapshots[s].timestamp,
                    snapshotLabel: sortedSnapshots[s].label
                };
            } else {
                // Doesn't match anymore, the previous match was the "origin" in our window
                break;
            }
        }
    }
    return result;
}

export async function externalDiff(original: string, modified: string, tool: string): Promise<void> {
    return safeInvoke('git:externalDiff', { original, modified, tool });
}

export async function addToRecentFile(filePath: string, repoPath: string): Promise<void> {
    return safeInvoke('app:addToRecentFile', { filePath, repoPath });
}

export async function openDirectoryDialog(): Promise<{ canceled: boolean; filePaths: string[] }> {
    return safeInvoke<{ canceled: boolean; filePaths: string[] }>('dialog:openDirectory');
}

// Event Listeners
function subscribe(channel: string, handler: (...args: unknown[]) => void): () => void {
    const ipc = getIpc();
    if (!ipc) return () => {};
    const unsubscribe = ipc.on(channel, handler);
    // The preload returns an unsubscribe function; a raw ipcRenderer does not.
    return typeof unsubscribe === 'function' ? unsubscribe : () => ipc.removeListener(channel, handler);
}

export function onMenuOpenFolder(callback: (path: string) => void) {
    return subscribe('menu:open-folder', (_, path) => callback(path as string));
}

export function onMenuOpenFile(callback: (data: { filePath: string, repoPath: string }) => void) {
    return subscribe('menu:open-file', (_, data) => callback(data as { filePath: string, repoPath: string }));
}

/**
 * @deprecated Use the returned cleanup function from onMenuOpenFolder instead
 */
export function removeMenuOpenFolderListener() {
    const ipc = getIpc();
    if (ipc) {
        ipc.removeAllListeners?.('menu:open-folder');
    }
}

export async function checkoutPullRequest(repoPath: string, number: number): Promise<string> {
    return safeInvoke<string>('git:checkoutPullRequest', { repoPath, number });
}

export async function getGitHubRemote(repoPath: string): Promise<{ owner: string; repo: string } | null> {
    return safeInvoke<{ owner: string; repo: string } | null>('github:remote', repoPath);
}

export async function getPullRequests<T>(repoPath: string): Promise<T[]> {
    return (await safeInvoke<T[]>('github:pulls', repoPath)) || [];
}

export async function getIssues<T>(repoPath: string): Promise<T[]> {
    return (await safeInvoke<T[]>('github:issues', repoPath)) || [];
}

export async function hasGitHubToken(repoPath: string): Promise<boolean> {
    return !!(await safeInvoke<boolean>('github:hasToken', repoPath));
}

/** An empty token removes the stored one. */
export async function setGitHubToken(token: string): Promise<void> {
    return safeInvoke<void>('github:setToken', token);
}

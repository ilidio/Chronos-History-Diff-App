/** Shapes that cross the IPC boundary, shared by the renderer. */

/** Lines of a file: 0-based, `end` excluded. */
export interface LineRange {
    start: number;
    end: number;
}

export interface Snapshot {
    id: string;
    timestamp: number;
    filePath: string;
    eventType: 'save' | 'rename' | 'delete' | 'label' | 'manual' | 'selection';
    storagePath?: string;
    label?: string;
    description?: string;
    /** Place of the selected lines in this version, in a selection history. */
    block?: LineRange;
    linesAdded?: number;
    linesDeleted?: number;
    pinned?: boolean;
}

export interface HistoryIndex {
    snapshots: Snapshot[];
}

export interface Commit {
    id: string;
    author: string;
    date: string;
    message: string;
    oldPath?: string;
    newPath?: string;
    /** Place of the selected lines in this commit and before it, in a selection history. */
    block?: LineRange;
    parentBlock?: LineRange;
}

/** A commit parsed from `git log -p`. */
export interface LogCommit extends Commit {
    timestamp: number;
    diff: string;
}

export interface DailyCommit {
    hash: string;
    author: string;
    date: string;
    message: string;
    files: string[];
}

export interface BranchInfo {
    name: string;
    commitId: string;
    isCurrentRepositoryHead: boolean;
    isRemote: boolean;
}

export interface BlameEntry {
    line: number;
    hash?: string;
    author?: string;
    authorTime?: number;
    summary?: string;
    content?: string;
    snapshotId?: string;
    snapshotTimestamp?: number;
    snapshotLabel?: string;
}

/** One row of the history search: a commit, a snapshot or a working file. */
export interface SearchResult {
    id: string;
    type?: 'git' | 'snapshot' | 'file';
    path?: string;
    filePath?: string;
    files?: string[];
    snippet?: string;
    message?: string;
    author?: string;
    date?: string;
    timestamp?: number;
    label?: string;
    storagePath?: string;
}

export interface DiffResult {
    patch: string;
    original: string;
    modified: string;
    isImage?: boolean;
}

export interface Milestone {
    id: string;
    name: string;
    description?: string;
    timestamp: number;
    files: { originalPath: string; milestonePath: string; storedPath: string }[];
}

export interface IpcBridge {
    invoke(channel: string, ...args: unknown[]): Promise<unknown>;
    /** The preload returns an unsubscribe function; a raw ipcRenderer does not. */
    on(channel: string, handler: (...args: unknown[]) => void): (() => void) | void;
    removeListener(channel: string, handler: (...args: unknown[]) => void): void;
    removeAllListeners?(channel: string): void;
}

/** What the preload script (or a test) puts on `window`. */
export interface ElectronWindow {
    electron?: { ipcRenderer?: IpcBridge };
    require?: (module: string) => { ipcRenderer?: IpcBridge };
}

export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

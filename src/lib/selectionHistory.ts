import { getFileHistory, getSearchHistory, getSelectionCommits, gitShow, readChronosSnapshotContent } from './electron';
import { computeDiff } from './simpleDiff';
import type { Commit, LineRange, Snapshot } from './types';

/** A version shown on one side of the diff, and where its history starts. */
export interface DiffSide {
    /** Git revision, or null for the working file and for local snapshots. */
    ref: string | null;
    /** Path of the file in that revision, from the repository root. */
    path: string;
    /** Only versions up to this time can come before it; Infinity for the working file. */
    until: number;
}

const splitLines = (content: string) => content.split(/\r?\n/);
const isEmpty = (range: LineRange) => range.end <= range.start;

/** Lines without the empty one that follows a final line break: Git does not count it. */
function lineCount(content: string) {
    const lines = splitLines(content);
    return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

export const linesOf = (content: string, range: LineRange) => splitLines(content).slice(range.start, range.end).join('\n');

/**
 * Finds in `to` the block that `range` covers in `from`.
 * Unchanged lines keep their match and a block that touches a changed region takes all of it.
 * The result is empty when the block does not exist in `to`.
 */
export function mapRange(from: string, to: string, range: LineRange): LineRange {
    // Spaces are ignored so that a block can still be followed after it is indented again.
    const compact = (content: string) => splitLines(content).map(line => line.replace(/\s+/g, '')).join('\n');
    const matches: LineRange[] = []; // For each line of `from`, the lines it stands for in `to`
    let position = 0;
    let region: { lines: number, start: number } | null = null;
    const closeRegion = () => {
        for (let i = 0; region && i < region.lines; i++) matches.push({ start: region.start, end: position });
        region = null;
    };

    for (const change of computeDiff(compact(from), compact(to))) {
        if (change.type === 'keep') {
            closeRegion();
            matches.push({ start: position, end: ++position });
            continue;
        }
        region ??= { lines: 0, start: position };
        if (change.type === 'delete') region.lines++;
        else position++;
    }
    closeRegion();

    const first = matches[range.start];
    const last = matches[Math.min(range.end, matches.length) - 1];
    return first && last && !isEmpty(range) ? { start: first.start, end: last.end } : { start: 0, end: 0 };
}

const upTo = (snapshots: Snapshot[], until: number) =>
    snapshots.filter(s => s.timestamp <= until).sort((a, b) => b.timestamp - a.timestamp);

async function readSnapshot(repoPath: string, snapshot: Snapshot): Promise<string | null> {
    try {
        return await readChronosSnapshotContent(repoPath, snapshot.storagePath || snapshot.id);
    } catch {
        return null; // Its file is gone: the other versions are still useful
    }
}

/** Snapshots where the block changed, newest first, each with the place of the block in it. */
async function snapshotsOfBlock(repoPath: string, text: string, range: LineRange, snapshots: Snapshot[]): Promise<Snapshot[]> {
    const changed: Snapshot[] = [];
    let newer: { snapshot: Snapshot, block: LineRange, content: string } | null = null;
    let current = { content: text, block: range };

    for (const snapshot of snapshots) {
        const content = await readSnapshot(repoPath, snapshot);
        if (content === null) continue;
        const block = mapRange(current.content, content, current.block);
        if (newer && (isEmpty(block) || linesOf(newer.content, newer.block) !== linesOf(content, block))) {
            changed.push({ ...newer.snapshot, block: newer.block });
        }
        newer = isEmpty(block) ? null : { snapshot, block, content };
        if (!newer) break; // The block did not exist before this point
        current = { content, block };
    }
    if (newer) changed.push({ ...newer.snapshot, block: newer.block });
    return changed;
}

/** Commits where the block changed, newest first, following renames. */
async function commitsOfBlock(repoPath: string, text: string, range: LineRange, side: DiffSide, fileCommits: Commit[]): Promise<Commit[]> {
    let { ref, path } = side;
    let block = range;
    if (!ref) {
        // The text is not in Git: start from the commit it was based on.
        const base = fileCommits.find(c => c.newPath && new Date(c.date).getTime() <= side.until);
        if (!base?.newPath) return [];
        ref = side.until === Infinity ? 'HEAD' : base.id;
        path = base.newPath;
        const committed = await gitShow(repoPath, ref, path).catch(() => null);
        if (committed === null) return []; // The file is not in that commit
        block = mapRange(text, committed, range);
        block.end = Math.min(block.end, lineCount(committed));
    }
    return isEmpty(block) ? [] : getSelectionCommits(repoPath, ref, path, block);
}

export interface SelectionHistory {
    commits: Commit[];
    snapshots: Snapshot[];
    /** Why Git failed; the local history is still complete. */
    gitError?: unknown;
}

interface Request {
    repoPath: string;
    /** Path of the working file, relative to the project. */
    filePath: string;
    snapshots: Snapshot[];
    commits: Commit[];
}

async function collect(snapshots: Promise<Snapshot[]>, commits: Promise<Commit[]>): Promise<SelectionHistory> {
    let gitError: unknown;
    const [local, git] = await Promise.all([snapshots, commits.catch((e): Commit[] => { gitError = e; return []; })]);
    return { snapshots: local, commits: git, gitError };
}

/** The commits may still be loading, and a project without Git has none. */
const fileCommitsOf = async ({ repoPath, filePath, commits }: Request): Promise<Commit[]> =>
    commits.length ? commits : getFileHistory(repoPath, filePath).catch(() => []);

/** History of the lines (1-based, inclusive) selected in the text of one side of the diff. */
export async function loadSelectionHistory(request: Request & { text: string, side: DiffSide, startLine: number, endLine: number }): Promise<SelectionHistory> {
    const { repoPath, text, side } = request;
    const range = { start: request.startLine - 1, end: Math.min(request.endLine, lineCount(text)) };
    if (isEmpty(range)) return { commits: [], snapshots: [] };
    return collect(
        snapshotsOfBlock(repoPath, text, range, upTo(request.snapshots, side.until)),
        fileCommitsOf(request).then(commits => commitsOfBlock(repoPath, text, range, side, commits)),
    );
}

function countOccurrences(content: string, text: string) {
    return content.replace(/\r\n/g, '\n').split(text.replace(/\r\n/g, '\n')).length - 1;
}

/** Snapshots where the text was added or removed, the rule `git log -S` applies to commits. */
async function snapshotsWithText(repoPath: string, text: string, snapshots: Snapshot[]): Promise<Snapshot[]> {
    const found: Snapshot[] = [];
    let previous = 0;
    for (const snapshot of upTo(snapshots, Infinity).reverse()) {
        const content = await readSnapshot(repoPath, snapshot);
        if (content === null) continue;
        const count = countOccurrences(content, text);
        if (count !== previous) found.unshift(snapshot);
        previous = count;
    }
    return found;
}

export async function loadTextHistory(request: Request & { text: string }): Promise<SelectionHistory> {
    const { repoPath, filePath, text } = request;
    return collect(
        snapshotsWithText(repoPath, text, request.snapshots),
        fileCommitsOf(request).then(commits => commits.length ? getSearchHistory(repoPath, filePath, text) : []),
    );
}

import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const getLanguageFromPath = (path: string | null) => {
    if (!path) return 'plaintext';
    const ext = path.split('.').pop()?.toLowerCase();
    switch (ext) {
        case 'js':
        case 'jsx': return 'javascript';
        case 'ts':
        case 'tsx': return 'typescript';
        case 'py': return 'python';
        case 'rb': return 'ruby';
        case 'go': return 'go';
        case 'rs': return 'rust';
        case 'java': return 'java';
        case 'cpp':
        case 'cc':
        case 'c': return 'cpp';
        case 'cs': return 'csharp';
        case 'html': return 'html';
        case 'css': return 'css';
        case 'json': return 'json';
        case 'md': return 'markdown';
        case 'yml':
        case 'yaml': return 'yaml';
        case 'sh':
        case 'bash': return 'shell';
        default: return 'plaintext';
    }
};

/**
 * Line indexes (0-based, end exclusive) covered by a 1-based selection plus context.
 */
export function sliceBounds(content: string, startLine: number, endLine: number, context = 10) {
    const total = content.split('\n').length;
    const start = Math.min(total, Math.max(0, startLine - 1 - context));
    return { start, end: Math.max(start, Math.min(total, endLine + context)) };
}

const eolOf = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

/**
 * Slices a string by line numbers (1-based)
 * Includes optional context lines.
 */
export function sliceLines(content: string, startLine: number, endLine: number, context = 10): string {
    if (!content) return '';
    const { start, end } = sliceBounds(content, startLine, endLine, context);
    return content.split(/\r?\n/).slice(start, end).join(eolOf(content));
}

/** Puts an edited slice back into the full content it was taken from. */
export function spliceLines(content: string, start: number, end: number, replacement: string): string {
    const lines = content.split(/\r?\n/);
    lines.splice(start, end - start, ...replacement.split(/\r?\n/));
    return lines.join(eolOf(content));
}

/** Absolute path of a file that may be given relative to the project. */
export function resolveInRepo(repoPath: string, filePath: string): string {
    const isAbsolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(filePath);
    return isAbsolute ? filePath : `${repoPath.replace(/[\\/]$/, '')}/${filePath}`;
}

export function formatRelativeTime(date: Date | number): string {
    const now = new Date().getTime();
    const then = typeof date === 'number' ? date : date.getTime();
    const diff = Math.floor((now - then) / 1000);

    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 2592000) return `${Math.floor(diff / 86400)}d ago`;
    return new Date(then).toLocaleDateString();
}

export const DEFAULT_AI_MODEL = 'gemini-3-flash-preview';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Splits `text` around the matches of a search pattern, for highlighting.
 * A pattern that is not a valid JavaScript regex (git accepts `foo(`) is taken literally.
 */
export function splitMatches(text: string, query: string): { text: string, match: boolean }[] {
    let regex: RegExp;
    try {
        regex = new RegExp(query, 'gi');
    } catch {
        regex = new RegExp(escapeRegExp(query), 'gi');
    }
    const parts: { text: string, match: boolean }[] = [];
    let last = 0;
    for (const found of text.matchAll(regex)) {
        if (!found[0]) continue;
        if (found.index > last) parts.push({ text: text.slice(last, found.index), match: false });
        parts.push({ text: found[0], match: true });
        last = found.index + found[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last), match: false });
    return parts;
}

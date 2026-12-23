import { describe, it, expect } from 'vitest';
import { computeDiff } from '@/lib/simpleDiff';
import { buildDiffReport, highlightLines } from '@/lib/diffReport';
import { splitMatches } from '@/lib/utils';

const side = (changes: ReturnType<typeof computeDiff>, drop: 'insert' | 'delete') =>
    changes.filter(c => c.type !== drop).map(c => c.content).join('\n');

describe('computeDiff', () => {
    it('rebuilds both sides and keeps the longest common subsequence', () => {
        const before = 'a\nb\nc\nd\ne';
        const after = 'x\nb\nd\ny\ne';
        const changes = computeDiff(before, after);
        expect(side(changes, 'insert')).toBe(before);
        expect(side(changes, 'delete')).toBe(after);
        expect(changes.filter(c => c.type === 'keep').map(c => c.content)).toEqual(['b', 'd', 'e']);
        expect(changes.slice(0, 2).map(c => c.type)).toEqual(['delete', 'insert']);
    });

    it('handles large files', () => {
        const before = Array.from({ length: 20000 }, (_, i) => `line ${i}`);
        const after = before.map((line, i) => i === 5 || i === 19990 ? 'changed' : line);
        const changes = computeDiff(before.join('\n'), after.join('\n'));
        expect(changes.filter(c => c.type === 'insert')).toHaveLength(2);
    });
});

describe('diff report', () => {
    it('escapes the file path, the content and the summary', () => {
        const html = buildDiffReport({ original: '', modified: '<img src=x>', filePath: '<b>.ts', language: 'typescript', summary: '<script>bad()</script>' });
        expect(html).not.toContain('<img');
        expect(html).not.toContain('<b>.ts');
        expect(html).not.toContain('<script>bad');
        expect(html).not.toContain('cdnjs');
    });

    it('highlights tokens that span several lines', () => {
        const lines = highlightLines('/* a\nb */\nconst x = 1;', 'typescript');
        expect(lines).toHaveLength(3);
        expect(lines[1]).toBe('<span class="token comment">b */</span>');
        expect(lines[2]).toContain('token keyword');
    });
});

describe('splitMatches', () => {
    it('accepts patterns that are not valid regular expressions', () => {
        expect(splitMatches('call foo(1)', 'foo(')).toEqual([
            { text: 'call ', match: false }, { text: 'foo(', match: true }, { text: '1)', match: false },
        ]);
        expect(splitMatches('abc', 'x*')).toEqual([{ text: 'abc', match: false }]);
    });
});

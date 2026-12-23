import { describe, it, expect } from 'vitest';
import { getLanguageFromPath, sliceBounds, sliceLines, spliceLines, resolveInRepo } from '@/lib/utils';

describe('getLanguageFromPath', () => {
  it('identifies common programming languages', () => {
    expect(getLanguageFromPath('test.ts')).toBe('typescript');
    expect(getLanguageFromPath('test.tsx')).toBe('typescript');
    expect(getLanguageFromPath('test.js')).toBe('javascript');
    expect(getLanguageFromPath('test.py')).toBe('python');
    expect(getLanguageFromPath('test.cpp')).toBe('cpp');
    expect(getLanguageFromPath('test.cs')).toBe('csharp');
  });

  it('identifies markup and config languages', () => {
    expect(getLanguageFromPath('test.html')).toBe('html');
    expect(getLanguageFromPath('test.css')).toBe('css');
    expect(getLanguageFromPath('test.json')).toBe('json');
    expect(getLanguageFromPath('test.md')).toBe('markdown');
    expect(getLanguageFromPath('test.yml')).toBe('yaml');
  });

  it('returns plaintext for unknown extensions', () => {
    expect(getLanguageFromPath('test.unknown')).toBe('plaintext');
    expect(getLanguageFromPath('test')).toBe('plaintext');
    expect(getLanguageFromPath(null)).toBe('plaintext');
  });
});

describe('editing a selection', () => {
    const full = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\r\n');

    it('saving an untouched slice leaves the file unchanged', () => {
        const { start, end } = sliceBounds(full, 20, 21);
        expect(spliceLines(full, start, end, sliceLines(full, 20, 21))).toBe(full);
    });

    it('replaces only the edited slice', () => {
        expect(spliceLines('a\nb\nc', 1, 2, 'B1\nB2')).toBe('a\nB1\nB2\nc');
    });

    it('resolves project relative paths', () => {
        expect(resolveInRepo('/repo/', 'src/a.ts')).toBe('/repo/src/a.ts');
        expect(resolveInRepo('/repo', '/other/a.ts')).toBe('/other/a.ts');
        expect(resolveInRepo('C:\\repo', 'C:\\x\\a.ts')).toBe('C:\\x\\a.ts');
    });
});

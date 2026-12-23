import { describe, it, expect } from 'vitest';
import { repoNameFromUrl } from '../CloneDialog';
import { isImagePath } from '../ImageDiff';

describe('repoNameFromUrl', () => {
  it('takes the folder name from https, ssh and local URLs', () => {
    expect(repoNameFromUrl('https://github.com/a/repo.git')).toBe('repo');
    expect(repoNameFromUrl('git@github.com:a/repo.git')).toBe('repo');
    expect(repoNameFromUrl('/tmp/repo/')).toBe('repo');
  });
});

describe('isImagePath', () => {
  it('treats raster images as images and SVG as text', () => {
    expect(isImagePath('a/b.PNG')).toBe(true);
    expect(isImagePath('a/b.svg')).toBe(false);
  });
});

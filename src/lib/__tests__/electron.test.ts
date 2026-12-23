import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as electron from '../electron';

describe('electron lib wrappers', () => {
  const ipcRenderer = (window as unknown as { require(module: string): { ipcRenderer: Record<'invoke', ReturnType<typeof vi.fn>> } }).require('electron').ipcRenderer;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('getLog invokes git:log and parses output', async () => {
    // getLog expects each commit header line to start with the COMMIT marker
    // (so it can be interleaved with `-p` patch output).
    ipcRenderer.invoke.mockResolvedValue('COMMIT\x1fSHA1\x1fAuthor1\x1f2023-01-01\x1fMsg1 | with pipe\nCOMMIT\x1fSHA2\x1fAuthor2\x1f2023-01-02\x1fMsg2');

    const log = await electron.getLog('/path', 10, 'file.txt');

    expect(ipcRenderer.invoke).toHaveBeenCalledWith('git:log', { repoPath: '/path', count: 10, filePath: 'file.txt' });
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({
      id: 'SHA1',
      author: 'Author1',
      date: '2023-01-01',
      message: 'Msg1 | with pipe'
    });
    expect(log[1]).toMatchObject({ id: 'SHA2', message: 'Msg2' });
  });

  it('getRepoStatus invokes git:status and parses porcelain output', async () => {
    ipcRenderer.invoke.mockResolvedValue('M  staged.txt\n M unstaged.txt\n?? untracked.txt');
    
    const status = await electron.getRepoStatus('/path');
    
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('git:status', '/path');
    expect(status.files).toHaveLength(3);
    expect(status.files[0]).toMatchObject({ path: 'staged.txt', status: 'Staged' });
    expect(status.files[1]).toMatchObject({ path: 'unstaged.txt', status: 'Unstaged' });
    expect(status.files[2]).toMatchObject({ path: 'untracked.txt', status: 'Untracked' });
  });

  it('getBranches invokes git:branches and parses output', async () => {
    ipcRenderer.invoke.mockResolvedValue('SHA1|refs/heads/master|*\nSHA2|refs/remotes/origin/main| ');
    
    const branches = await electron.getBranches('/path', 'file.txt');
    
    expect(ipcRenderer.invoke).toHaveBeenCalledWith('git:branches', { repoPath: '/path', filePath: 'file.txt' });
    expect(branches).toHaveLength(2);
    expect(branches[0]).toEqual({ name: 'master', commitId: 'SHA1', isCurrentRepositoryHead: true, isRemote: false });
    expect(branches[1]).toEqual({ name: 'origin/main', commitId: 'SHA2', isCurrentRepositoryHead: false, isRemote: true });
  });

  it('AI wrappers add the saved settings and replace built-in defaults', async () => {
    ipcRenderer.invoke.mockResolvedValue('ok');
    localStorage.clear();
    await electron.summarizeDiff('a', 'b', 'key', 'gemini-1.5-flash', '', 'English');
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai:summarizeDiff',
      expect.objectContaining({ provider: 'gemini', model: 'gemini-3-flash-preview', language: 'English', endpoint: '' }));

    localStorage.setItem('ai_provider', 'openai');
    localStorage.setItem('ai_language', 'Portuguese');
    localStorage.setItem('ai_endpoint', 'https://ai.example/v1');
    await electron.resolveConflict('b', 'o', 't', 'key', 'gemini-3-flash-preview', 'English');
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('ai:resolveConflict',
      expect.objectContaining({ provider: 'openai', model: 'gpt-4o-mini', language: 'Portuguese', endpoint: 'https://ai.example/v1' }));
    localStorage.clear();
  });
});

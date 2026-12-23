import '@testing-library/jest-dom';
import { vi } from 'vitest';

// DiffView loads Monaco in the background; the real package can finish loading after a test
// environment is torn down, which fails the run.
vi.mock('monaco-editor', () => ({ default: {}, editor: {}, languages: {} }));

const mockIpcRenderer = {
  on: vi.fn(),
  send: vi.fn(),
  invoke: vi.fn(),
  removeAllListeners: vi.fn(),
};

// Mock document.queryCommandSupported for Monaco Editor
if (typeof document !== 'undefined' && !document.queryCommandSupported) {
  document.queryCommandSupported = vi.fn().mockReturnValue(true);
}

// Mock Electron IPC
if (typeof window !== 'undefined') {
  (window as unknown as { require: (module: string) => unknown }).require = (module: string) => {
    if (module === 'electron') {
      return {
        ipcRenderer: mockIpcRenderer,
      };
    }
    return {};
  };
}
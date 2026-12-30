'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Moon, Sun, FolderOpen, FileText, Search, RefreshCw, GitBranch, X, ExternalLink, Save, Settings as SettingsIcon, Pin, PinOff, ArrowRightLeft, Sparkles } from 'lucide-react';
import { 
  openDirectoryDialog, 
  readAllFiles, 
  onMenuOpenFolder, 
  onMenuOpenFile,
  readChronosHistoryIndex,
  compareFiles,
  writeFile,
  getFileHistory,
  getConflictVersions,
  getRepoStatus,
  addToRecentFile,
  checkoutPullRequest,
  getFileDataUrl,
} from '@/lib/electron';
import { getLanguageFromPath, resolveInRepo } from '@/lib/utils';
import { linesOf, loadSelectionHistory, loadTextHistory, mapRange, type DiffSide } from '@/lib/selectionHistory';
import { errorMessage, type Commit, type ElectronWindow, type LineRange, type SearchResult, type Snapshot } from '@/lib/types';
import ExplorerTree, { FileEntry } from '@/components/ExplorerTree';
import ChronosHistoryList from '@/components/ChronosHistoryList';
import InteractiveHistoryGraph from '@/components/InteractiveHistoryGraph';
import DiffView, { type DiffSelection } from '@/components/DiffView';
import SettingsDialog from '@/components/SettingsDialog';
import CompareFilesDialog from '@/components/CompareFilesDialog';
import DailyBriefDialog from '@/components/DailyBriefDialog';
import HelpDialog from '@/components/HelpDialog';
import GrepSearchDialog from '@/components/GrepSearchDialog';
import ChronosLogo from '@/components/ChronosLogo';
import AboutDialog from '@/components/AboutDialog';
import MilestoneDialog from '@/components/MilestoneDialog';
import MergeEditor from '@/components/MergeEditor';
import SidebarPRSection from '@/components/SidebarPRSection';
import SidebarIssuesSection from '@/components/SidebarIssuesSection';
import CloneDialog from '@/components/CloneDialog';
import MilestoneListDialog, { Milestone } from '@/components/MilestoneListDialog';
import ImageDiff, { isImagePath } from '@/components/ImageDiff';
import TimeMachineSlider from '@/components/TimeMachineSlider';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Flag, Info, HelpCircle } from 'lucide-react';

const BlackHoleIcon = ({ className }: { className?: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" className={className}>
    <circle cx="8" cy="8" r="3" fill="currentColor"/>
    <path fill="currentColor" d="M8 1C4.134 1 1 4.134 1 8c0 1.25.33 2.42.9 3.44l1.35-.78A5.5 5.5 0 0 1 2.5 8c0-3.038 2.462-5.5 5.5-5.5s5.5 2.462 5.5 5.5-2.462 5.5-5.5 5.5a5.48 5.48 0 0 1-2.43-.57l-1.35.78A6.97 6.97 0 0 0 8 15c3.866 0 7-3.134 7-7s-3.134-7-7-7z"/>
    <path fill="currentColor" d="M11.5 8a3.5 3.5 0 0 1-3.5 3.5 3.48 3.48 0 0 1-1.55-.36l-.87.5a4.5 4.5 0 0 0 5.92-5.92l-.87.5c.23.4.37.87.37 1.28z"/>
  </svg>
);

interface DiffData {
  patch: string;
  original: string;
  modified: string;
  isImage?: boolean;
  savePath: string | null; // Working file shown on the right side; null when it is historical
  revision: number;
  sides: { original: DiffSide, modified: DiffSide };
  /** Place of the selected lines on each side, when opened from a selection history. */
  block?: { original: LineRange, modified: LineRange };
}

/** The block is known in one version of the file; it is found by its content in the other. */
function blockInBoth(result: { original: string, modified: string }, known: { original?: LineRange, modified?: LineRange }): DiffData['block'] {
  const { original, modified } = known;
  if (original) return { original, modified: modified ?? mapRange(result.original, result.modified, original) };
  if (modified) return { original: mapRange(result.modified, result.original, modified), modified };
}

const timeOf = (commit: Commit) => new Date(commit.date).getTime();

/** Path relative to the project, with forward slashes. */
function relativeTo(repoPath: string, filePath: string) {
  const path = filePath.replace(/\\/g, '/');
  const root = repoPath.replace(/\\/g, '/');
  return path.toLowerCase().startsWith(root.toLowerCase()) ? path.substring(root.length).replace(/^\//, '') : path;
}

export default function Home() {
  const [repoPath, setRepoPath] = useState('');
  const repoPathRef = useRef(repoPath);
  useEffect(() => { repoPathRef.current = repoPath; }, [repoPath]);

  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  
  // Data
  const [allFiles, setAllFiles] = useState<FileEntry[]>([]);
  const [chronosHistory, setChronosHistory] = useState<Snapshot[]>([]);
  const [gitHistory, setGitHistory] = useState<Commit[]>([]);
  
  // Selection
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<Snapshot | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<Commit | null>(null);
  
  // View State
  const [diffData, setDiffData] = useState<DiffData | null>(null);
  const [modifiedContent, setModifiedContent] = useState<string | null>(null);
  const [fileSearch, setFileSearch] = useState('');
  const [isMaximized, setIsMaximized] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [grepOpen, setGrepOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [milestoneOpen, setMilestoneOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeData, setMergeData] = useState<{ base: string, ours: string, theirs: string, path: string } | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [compareSelectionOpen, setCompareSelectionOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [milestoneListOpen, setMilestoneListOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('N/A');
  const [historyMode, setHistoryMode] = useState<'local' | 'git' | 'graph'>('local');
  const [pinnedVersion, setPinnedVersion] = useState<{ type: 'local' | 'git', id: string, label: string, ref: string, timestamp: number } | null>(null);
  const [selectedRange, setSelectedRange] = useState<DiffSelection | null>(null);
  const [showWholeFile, setShowWholeFile] = useState(false);
  const [isFilteringBySelection, setIsFilteringBySelection] = useState(false);
  const [selectionGitHistory, setSelectionGitHistory] = useState<Commit[]>([]);
  const [selectionLocalHistory, setSelectionLocalHistory] = useState<Snapshot[]>([]);

  // Each new request makes the previous ones stale, so late answers are ignored.
  const diffRequestRef = useRef(0);
  const historyRequestRef = useRef(0);
  const selectionRequestRef = useRef(0);

  const showDiff = (result: Omit<DiffData, 'savePath' | 'revision'>, savePath: string | null) => {
    setDiffData({ ...result, savePath, revision: diffRequestRef.current });
    setModifiedContent(null);
  };

  // Read through a ref: menu listeners keep the handlers of the first render.
  const dirtyRef = useRef(false);
  dirtyRef.current = !!diffData?.savePath && modifiedContent !== null && modifiedContent !== diffData.modified;

  const confirmDiscard = () => {
    if (!dirtyRef.current) return true;
    if (!window.confirm('You have unsaved changes. Discard them?')) return false;
    dirtyRef.current = false;
    setModifiedContent(null);
    return true;
  };

  // Images are compared as pictures, everything else as text.
  const loadDiff = async (repo: string, targetFile: string, pathA: string, refA: string | null, pathB: string, refB: string | null) => {
    if (!isImagePath(targetFile)) return compareFiles(repo, pathA, refA, pathB, refB);
    const [original, modified] = await Promise.all([
      getFileDataUrl(repo, pathA, refA),
      getFileDataUrl(repo, pathB, refB),
    ]);
    return { patch: '', original: original || '', modified: modified || '', isImage: true };
  };

  // Initial Load & Listeners
  useEffect(() => {
    const cleanupFolder = onMenuOpenFolder((path: string) => {
      console.log("Menu open folder event received:", path);
      handleOpenFolder(path);
    });

    const cleanupFile = onMenuOpenFile(({ filePath, repoPath: newRepoPath }: { filePath: string, repoPath: string }) => {
      console.log("Menu open file event received:", filePath, "Project:", newRepoPath);
      
      if (newRepoPath && newRepoPath !== repoPathRef.current) {
          // Open the project folder first, then select the file
          handleOpenFolder(newRepoPath).then((opened) => {
              if (opened) onFileClick(filePath, newRepoPath);
          });
      } else {
          onFileClick(filePath);
      }
    });

    const ipc = (window as unknown as ElectronWindow).electron?.ipcRenderer;
    const menuCleanups: (() => void)[] = [];
    if (ipc) {
      const listen = (channel: string, handler: () => void) => {
        const off = ipc.on(channel, handler);
        menuCleanups.push(typeof off === 'function' ? off : () => ipc.removeAllListeners?.(channel));
      };
      listen('menu:open-settings', () => setSettingsOpen(true));
      listen('menu:open-help', () => setHelpOpen(true));
      listen('menu:open-about', () => setAboutOpen(true));

      // Fetch app version
      ipc.invoke('app:getVersion').then((version) => {
        setAppVersion(version as string);
      }).catch(console.error);
    }

    const handleKeyDown = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            setGrepOpen(true);
        }
    };
    window.addEventListener('keydown', handleKeyDown);
    
    // Load theme preference
    const savedTheme = localStorage.getItem('theme') as 'light' | 'dark';
    if (savedTheme) setTheme(savedTheme);

    return () => {
      cleanupFolder();
      cleanupFile();
      menuCleanups.forEach(off => off());
      window.removeEventListener('keydown', handleKeyDown);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- listeners are set up once; the handlers read current values through refs
  }, []);

  useEffect(() => {
    localStorage.setItem('theme', theme);
    document.body.className = theme;
  }, [theme]);

  // Load Folder Logic
  const handleOpenFolder = async (path: string) => {
    if (!confirmDiscard()) return false;
    console.log("Opening folder:", path);
    diffRequestRef.current++;
    historyRequestRef.current++;
    selectionRequestRef.current++;
    setLoading(true);
    setRepoPath(path);
    repoPathRef.current = path; // Update ref immediately
    setError('');
    setAllFiles([]);
    setChronosHistory([]);
    setSelectedFile(null);
    setSelectedSnapshot(null);
    setDiffData(null);
    setModifiedContent(null);

    try {
      // Parallel fetch
      const [files, historyIndex, repoStatus] = await Promise.all([
        readAllFiles(path),
        readChronosHistoryIndex(path).catch((e) => {
            console.warn("History index not found or error:", e);
            return { snapshots: [] };
        }),
        getRepoStatus(path).catch(() => ({ files: [] }))
      ]);

      // Map git status (conflicts) and snapshot counts to files
      const statusMap = new Map();
      if (repoStatus && repoStatus.files) {
          repoStatus.files.forEach((f) => {
              statusMap.set(f.path.replace(/\\/g, '/'), f.status);
          });
      }

      // Count snapshots for heat indicator
      const snapshotCounts = new Map<string, number>();
      historyIndex.snapshots.forEach((s: Snapshot) => {
          const sPath = s.filePath.replace(/\\/g, '/').toLowerCase();
          snapshotCounts.set(sPath, (snapshotCounts.get(sPath) || 0) + 1);
      });

      const filesWithMetadata = files.map((f: FileEntry) => {
          const normFile = f.path.replace(/\\/g, '/').toLowerCase();
          
          const relPath = f.path.replace(/\\/g, '/').substring(path.replace(/\\/g, '/').length).replace(/^\//, '');
          const status = statusMap.get(relPath);
          
          // Try to match snapshots by relative path or full path
          const countByRel = snapshotCounts.get(relPath.toLowerCase()) || 0;
          const countByAbs = snapshotCounts.get(normFile) || 0;

          return {
              ...f,
              status: (status === 'UU' || status === 'AA' || status === 'DD' || status === 'AU' || status === 'UA') ? 'Conflict' : status,
              snapshotCount: Math.max(countByRel, countByAbs)
          };
      });

      // Add to recent paths via IPC
      const ipc = (window as unknown as ElectronWindow).electron?.ipcRenderer;
      if (ipc) {
        ipc.invoke('app:addToRecent', path);
      }

      console.log(`Found ${files.length} files and ${historyIndex.snapshots.length} history snapshots`);
      setAllFiles(filesWithMetadata.sort((a: FileEntry, b: FileEntry) => a.path.localeCompare(b.path)));
      setChronosHistory(historyIndex.snapshots.sort((a: Snapshot, b: Snapshot) => b.timestamp - a.timestamp));
      
    } catch (err) {
      console.error("Error in handleOpenFolder:", err);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
    return true;
  };

  const handleBrowse = async () => {
    console.log("Browsing for folder...");
    const ipc = (window as unknown as ElectronWindow).electron?.ipcRenderer || (window as unknown as ElectronWindow).require?.('electron')?.ipcRenderer;
    if (!ipc) {
        alert("IPC not found. Please ensure you are running the application via Electron, not a standard browser.");
        return;
    }
    setLoading(true);
    try {
      const result = await openDirectoryDialog();
      console.log("Browse result:", result);
      if (!result.canceled && result.filePaths.length > 0) {
        await handleOpenFolder(result.filePaths[0]);
      }
    } catch (err) {
      console.error("Error in handleBrowse:", err);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Filtered Files for Search
  const filteredFiles = useMemo(() => {
    if (!fileSearch) return allFiles;
    return allFiles.filter(f => f.path.toLowerCase().includes(fileSearch.toLowerCase()));
  }, [allFiles, fileSearch]);

  // Filtered History for Selected File
  const fileHistory = useMemo(() => {
    if (!selectedFile || !repoPath) return [];
    
    // Calculate relative path for matching
    let relativePath = selectedFile;
    if (selectedFile.startsWith(repoPath)) {
        relativePath = selectedFile.substring(repoPath.length);
        if (relativePath.startsWith('/') || relativePath.startsWith('\\')) {
            relativePath = relativePath.substring(1);
        }
    }
    // Normalize slashes and case
    const normalizedSelected = selectedFile.replace(/\\/g, '/').toLowerCase();
    relativePath = relativePath.replace(/\\/g, '/').toLowerCase();

    return chronosHistory.filter(s => {
        const sPath = s.filePath.replace(/\\/g, '/').toLowerCase();
        // Match if it's the exact relative path OR the exact absolute path
        return sPath === relativePath || sPath === normalizedSelected;
    });
  }, [chronosHistory, selectedFile, repoPath]);

  // Combined history for the Time Machine Slider
  const combinedHistory = useMemo(() => {
    const git = isFilteringBySelection ? selectionGitHistory : gitHistory;
    const local = isFilteringBySelection ? selectionLocalHistory : fileHistory;
    
    const combined = [
        ...git.map(c => ({ type: 'git' as const, id: c.id, timestamp: new Date(c.date).getTime(), label: c.id.substring(0, 7), data: c })),
        ...local.map(s => ({ type: 'local' as const, id: s.id, timestamp: s.timestamp, label: s.label || 'Snapshot', data: s }))
    ];
    
    // Sort chronological (oldest to newest) for the slider
    return combined.sort((a, b) => a.timestamp - b.timestamp);
  }, [gitHistory, fileHistory, isFilteringBySelection, selectionGitHistory, selectionLocalHistory]);

  // Handle File Click
  const onFileClick = async (path: string, repoPathOverride?: string) => {
    if (!confirmDiscard()) return false;
    diffRequestRef.current++;
    const request = ++historyRequestRef.current;
    selectionRequestRef.current++;
    setLoading(false);
    setSelectedFile(path);
    setSelectedSnapshot(null);
    setSelectedCommit(null);
    setDiffData(null);
    setModifiedContent(null);
    setGitHistory([]);
    setSelectionGitHistory([]);
    setSelectionLocalHistory([]);
    setIsFilteringBySelection(false);
    setSelectedRange(null);
    setIsMaximized(true); // Auto-focus on selection

    const activeRepoPath = repoPathOverride || repoPathRef.current;

    // Track as recent file
    if (activeRepoPath) {
        addToRecentFile(path, activeRepoPath);
    }

    if (activeRepoPath) {
        try {
            // Resolve relative path for git with robust normalization
            const normSelected = path.replace(/\\/g, '/').toLowerCase();
            const normRepo = activeRepoPath.replace(/\\/g, '/').toLowerCase();
            
            let relativePath = path.replace(/\\/g, '/');
            if (normSelected.startsWith(normRepo)) {
                relativePath = relativePath.substring(normRepo.length);
                if (relativePath.startsWith('/')) {
                    relativePath = relativePath.substring(1);
                }
            }
            console.log(`[onFileClick] Loading history for: ${relativePath} in repo: ${activeRepoPath}`);
            const commits = await getFileHistory(activeRepoPath, relativePath);
            if (request === historyRequestRef.current) setGitHistory(commits);
        } catch (e) {
            console.error("Failed to load git history:", e);
        }
    }
    return true;
  };

  const workingSide = (path: string): DiffSide => ({ ref: null, path, until: Infinity });
  const pinnedSide = (path: string): DiffSide => ({
    ref: pinnedVersion?.type === 'git' ? pinnedVersion.ref : null,
    path,
    until: pinnedVersion?.timestamp ?? Infinity,
  });

  const onSnapshotClick = async (snapshot: Snapshot, filePathOverride?: string) => {
    if (!confirmDiscard()) return;
    const request = ++diffRequestRef.current;
    setSelectedSnapshot(snapshot);
    setSelectedCommit(null);
    
    const targetFile = filePathOverride || snapshot.filePath || selectedFile;
    
    // Ensure we switch to the file if it's different
    if (targetFile && targetFile !== selectedFile) {
        setSelectedFile(targetFile);
        setIsMaximized(true);
    }
    
    if (!repoPath || !targetFile) return;

    setLoading(true);
    try {
       const normSelected = targetFile.replace(/\\/g, '/').toLowerCase();
       const normRepo = repoPath.replace(/\\/g, '/').toLowerCase();
       
       let relativePath = targetFile.replace(/\\/g, '/');
       if (normSelected.startsWith(normRepo)) {
           relativePath = relativePath.substring(normRepo.length);
           if (relativePath.startsWith('/')) {
               relativePath = relativePath.substring(1);
           }
       }

       const storageRef = snapshot.storagePath || snapshot.id;
       let snapshotRef = storageRef;
       const isAbsolute = storageRef.startsWith('/') || storageRef.includes(':');
       if (!isAbsolute) {
           snapshotRef = `.history/${storageRef}`;
       }
       
       const snapshotSide: DiffSide = { ref: null, path: relativePath, until: snapshot.timestamp };

       if (pinnedVersion) {
           console.log(`Comparing Pin: ${pinnedVersion.ref} VS Snapshot: ${snapshotRef}`);
           const result = await loadDiff(
               repoPath, targetFile,
               pinnedVersion.type === 'git' ? relativePath : pinnedVersion.ref, 
               pinnedVersion.type === 'git' ? pinnedVersion.ref : null,
               snapshotRef, null
           );
           if (request === diffRequestRef.current) showDiff({
               ...result,
               sides: { original: pinnedSide(relativePath), modified: snapshotSide },
               block: blockInBoth(result, { modified: snapshot.block }),
           }, null);
       } else {
           console.log(`Comparing Snapshot: ${snapshotRef} VS Working: ${relativePath}`);
           const result = await loadDiff(
               repoPath, targetFile,
               snapshotRef, null,
               relativePath, null
           );
           if (request === diffRequestRef.current) showDiff({
               ...result,
               sides: { original: snapshotSide, modified: workingSide(relativePath) },
               block: blockInBoth(result, { original: snapshot.block }),
           }, resolveInRepo(repoPath, targetFile));
       }
    } catch (e) {
        console.error("Diff Error:", e);
        if (request === diffRequestRef.current) setError("Failed to load diff: " + errorMessage(e));
    } finally {
        if (request === diffRequestRef.current) setLoading(false);
    }
  };

  const onCommitClick = async (commit: Commit, filePathOverride?: string) => {
    if (!confirmDiscard()) return;
    const request = ++diffRequestRef.current;
    setSelectedCommit(commit);
    setSelectedSnapshot(null);
    
    const targetFile = filePathOverride || selectedFile;
    if (targetFile && targetFile !== selectedFile) {
        setSelectedFile(targetFile);
        setIsMaximized(true);
    }

    if (!repoPath || !targetFile) return;

    setLoading(true);
    try {
       // Normalize paths for reliable stripping on Windows (handling casing and slashes)
       const normSelected = targetFile.replace(/\\/g, '/').toLowerCase();
       const normRepo = repoPath.replace(/\\/g, '/').toLowerCase();
       
       let relativePath = targetFile.replace(/\\/g, '/');
       if (normSelected.startsWith(normRepo)) {
           relativePath = relativePath.substring(normRepo.length);
           if (relativePath.startsWith('/')) {
               relativePath = relativePath.substring(1);
           }
       }

       const useOldPath = commit.oldPath || relativePath;
       const useNewPath = commit.newPath || relativePath;
       const commitSide: DiffSide = { ref: commit.id, path: useNewPath, until: timeOf(commit) };

       if (pinnedVersion) {
           console.log(`Comparing Pin: ${pinnedVersion.ref} VS Git Commit: ${commit.id} at path ${useNewPath}`);
           const result = await loadDiff(
               repoPath, targetFile,
               pinnedVersion.type === 'git' ? relativePath : pinnedVersion.ref, 
               pinnedVersion.type === 'git' ? pinnedVersion.ref : null,
               useNewPath, commit.id
           );
           if (request === diffRequestRef.current) showDiff({
               ...result,
               sides: { original: pinnedSide(relativePath), modified: commitSide },
               block: blockInBoth(result, { modified: commit.block }),
           }, null);
       } else {
           // Default: Compare commit with its parent (Commit N vs Commit N-1)
           console.log(`Comparing Git Commit: ${commit.id} (at ${useNewPath}) VS its Parent (at ${useOldPath})`);
           const result = await loadDiff(
               repoPath, targetFile,
               useOldPath, `${commit.id}~1`,
               useNewPath, commit.id
           );
           if (request === diffRequestRef.current) showDiff({
               ...result,
               sides: { original: { ref: `${commit.id}~1`, path: useOldPath, until: timeOf(commit) - 1 }, modified: commitSide },
               block: blockInBoth(result, { original: commit.parentBlock, modified: commit.block }),
           }, null);
       }
    } catch (e) {
        console.error("Git Diff Error:", e);
        if (request === diffRequestRef.current) setError("Failed to load git diff: " + errorMessage(e));
    } finally {
        if (request === diffRequestRef.current) setLoading(false);
    }
  };

  const onCompareWithWorking = async (commit: Commit) => {
    if (!selectedFile || !repoPath || !confirmDiscard()) return;
    const request = ++diffRequestRef.current;
    setSelectedCommit(commit);
    setSelectedSnapshot(null);
    setLoading(true);
    try {
        const normSelected = selectedFile.replace(/\\/g, '/').toLowerCase();
        const normRepo = repoPath.replace(/\\/g, '/').toLowerCase();
        let relativePath = selectedFile.replace(/\\/g, '/');
        if (normSelected.startsWith(normRepo)) {
            relativePath = relativePath.substring(normRepo.length).replace(/^\//, '');
        }
        const commitPath = commit.newPath || relativePath;
        const result = await loadDiff(repoPath, selectedFile, commitPath, commit.id, relativePath, null);
        if (request === diffRequestRef.current) showDiff({
            ...result,
            sides: { original: { ref: commit.id, path: commitPath, until: timeOf(commit) }, modified: workingSide(relativePath) },
            block: blockInBoth(result, { original: commit.block }),
        }, resolveInRepo(repoPath, selectedFile));
    } catch (e) {
        if (request === diffRequestRef.current) setError(errorMessage(e));
    } finally {
        if (request === diffRequestRef.current) setLoading(false);
    }
  };

  const handleSave = async () => {
    const target = diffData?.savePath;
    if (!target || modifiedContent === null) return;

    setIsSaving(true);
    try {
        await writeFile(target, modifiedContent);
        setDiffData(current => current?.savePath === target ? {
            ...current,
            modified: modifiedContent,
            block: current.block && { ...current.block, modified: mapRange(current.modified, modifiedContent, current.block.modified) },
        } : current);
    } catch (e) {
        console.error("Save Error:", e);
        setError("Failed to save file: " + errorMessage(e));
    } finally {
        setIsSaving(false);
    }
  };

  const handlePinSnapshot = (snapshot: Snapshot) => {
    if (pinnedVersion?.id === snapshot.id) {
        setPinnedVersion(null);
    } else {
        let storageRef = snapshot.storagePath || snapshot.id;
        if (!storageRef.startsWith('/') && !storageRef.includes(':')) {
            storageRef = `.history/${storageRef}`;
        }
        setPinnedVersion({
            type: 'local',
            id: snapshot.id,
            label: snapshot.label || 'Snapshot',
            ref: storageRef,
            timestamp: snapshot.timestamp
        });
    }
  };

  const handlePinCommit = (commit: Commit) => {
    if (pinnedVersion?.id === commit.id) {
        setPinnedVersion(null);
    } else {
        setPinnedVersion({
            type: 'git',
            id: commit.id,
            label: commit.id.substring(0, 7),
            ref: commit.id,
            timestamp: timeOf(commit)
        });
    }
  };

  const handleResolveConflict = async (filePath: string) => {
      setLoading(true);
      try {
          const versions = await getConflictVersions(repoPath, filePath);
          setMergeData({ ...versions, path: filePath });
          setMergeOpen(true);
      } catch (e) {
          // The error banner lives in the history overlay, which may be closed here.
          alert("Failed to load conflict versions: " + errorMessage(e));
      } finally {
          setLoading(false);
      }
  };

  const onSaveResolution = async (content: string) => {
      if (!mergeData) return;
      setLoading(true);
      try {
          await writeFile(mergeData.path, content);
          setMergeOpen(false);
          setMergeData(null);
          // Refresh file list and status
          handleOpenFolder(repoPath);
      } catch (e) {
          setError("Failed to save resolution: " + errorMessage(e));
      } finally {
          setLoading(false);
      }
  };

  const handleSelectionHistory = async (selection: DiffSelection | null = selectedRange) => {
    if (!selection || !selectedFile || !repoPath || !diffData) return;

    const request = ++selectionRequestRef.current;
    const isCurrent = () => request === selectionRequestRef.current;
    const { side, startLine, endLine, searchText } = selection;
    const source = {
        repoPath,
        filePath: relativeTo(repoPath, selectedFile),
        snapshots: fileHistory,
        commits: gitHistory,
    };
    // The text on screen, with any unsaved edits: the line numbers belong to it.
    const text = side === 'modified' ? modifiedContent ?? diffData.modified : diffData.original;

    setLoading(true);
    try {
        const { commits, snapshots, gitError } = searchText
            ? await loadTextHistory({ ...source, text: searchText })
            : await loadSelectionHistory({ ...source, text, side: diffData.sides[side], startLine, endLine });
        if (!isCurrent()) return;
        setSelectionGitHistory(commits);
        setSelectionLocalHistory(snapshots);
        setIsFilteringBySelection(true);
        setShowWholeFile(false);
        if (gitError) setError("Failed to load the Git history of the selection: " + errorMessage(gitError));
    } catch (e) {
        console.error("Selection History Error:", e);
        if (isCurrent()) setError("Failed to load history for selection: " + errorMessage(e));
    } finally {
        if (isCurrent()) setLoading(false);
    }
  };

  const onMilestoneFileOpen = async (milestone: Milestone, file: Milestone['files'][number]) => {
    const absolute = resolveInRepo(repoPath, file.originalPath);
    if (!(await onFileClick(absolute))) return;
    const request = ++diffRequestRef.current;
    setLoading(true);
    try {
        const result = await loadDiff(repoPath, absolute, file.storedPath, null, file.originalPath, null);
        if (request === diffRequestRef.current) showDiff({
            ...result,
            sides: { original: { ref: null, path: file.originalPath, until: milestone.timestamp }, modified: workingSide(file.originalPath) },
        }, result.isImage ? null : absolute);
    } catch (e) {
        if (request === diffRequestRef.current) setError("Failed to open milestone file: " + errorMessage(e));
    } finally {
        if (request === diffRequestRef.current) setLoading(false);
    }
  };

  const clearSelectionFilter = () => {
    selectionRequestRef.current++;
    setIsFilteringBySelection(false);
    setSelectionGitHistory([]);
    setSelectionLocalHistory([]);
    setDiffData(current => current && { ...current, block: undefined });
  };

  // Only the selected lines are shown, read-only, until the whole file is asked for.
  const block = showWholeFile || diffData?.isImage ? undefined : diffData?.block;
  const toggleWholeFile = () => {
    if (confirmDiscard()) setShowWholeFile(!showWholeFile);
  };

  const currentVersionId = selectedSnapshot?.id || selectedCommit?.id;
  const currentVersion = combinedHistory.find(h => h.id === currentVersionId);
  const sliderProps = {
      currentIndex: combinedHistory.findIndex(h => h.id === currentVersionId),
      max: combinedHistory.length - 1,
      onChange: (index: number) => {
          const version = combinedHistory[index];
          if (version.type === 'git') onCommitClick(version.data);
          else onSnapshotClick(version.data as Snapshot);
      },
      label: currentVersion?.label,
      timestamp: currentVersion?.timestamp
  };

  return (
    <main className={`flex h-screen overflow-hidden bg-background ${theme === 'dark' ? 'dark text-foreground' : ''}`}>
      
      {/* Sidebar: File Explorer */}
      <div className="w-72 border-r flex flex-col h-full bg-muted/5 flex-shrink-0">
        <div className="h-14 border-b flex items-center justify-between px-4 flex-shrink-0">
            <div className="flex items-center gap-2">
                <div className="p-1 bg-primary/10 rounded text-primary">
                    <ChronosLogo width={20} height={20} className="h-5 w-5" />
                </div>
            </div>
            <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-primary" onClick={() => setGrepOpen(true)} title="Deep History Search (Grep)">
                    <BlackHoleIcon className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-primary" onClick={() => setBriefOpen(true)} title="Daily Progress Briefing">
                    <Sparkles className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setCompareOpen(true)} title="Compare Files">
                    <ArrowRightLeft className="h-4 w-4" />
                </Button>
                <Button 
                    variant="ghost" 
                    size="icon" 
                    className={`h-8 w-8 ${selectedPaths.length > 0 ? 'text-primary animate-pulse' : 'text-muted-foreground'}`} 
                    onClick={() => {
                        if (selectedPaths.length === 0) alert("Select files in the tree first using the checkboxes (Hover to see them).");
                        else setMilestoneOpen(true);
                    }} 
                    title={`Create Milestone (${selectedPaths.length} selected)`}
                >
                    <Flag className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
                    {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
                </Button>

                <Popover>
                    <PopoverTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground">
                            <SettingsIcon className="h-4 w-4" />
                        </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-48 p-1" align="end">
                        <div className="flex flex-col gap-1">
                            <Button variant="ghost" className="justify-start h-9 px-3 text-sm font-normal" onClick={() => setSettingsOpen(true)}>
                                <SettingsIcon className="h-4 w-4 mr-2" /> Settings
                            </Button>
                            <Button variant="ghost" className="justify-start h-9 px-3 text-sm font-normal" disabled={!repoPath} onClick={() => setMilestoneListOpen(true)}>
                                <Flag className="h-4 w-4 mr-2" /> Milestones
                            </Button>
                            <Button variant="ghost" className="justify-start h-9 px-3 text-sm font-normal" onClick={() => setCloneOpen(true)}>
                                <GitBranch className="h-4 w-4 mr-2" /> Clone Repository
                            </Button>
                            <Button variant="ghost" className="justify-start h-9 px-3 text-sm font-normal" onClick={() => setHelpOpen(true)}>
                                <HelpCircle className="h-4 w-4 mr-2" /> Help
                            </Button>
                            <Button variant="ghost" className="justify-start h-9 px-3 text-sm font-normal" onClick={() => setAboutOpen(true)}>
                                <Info className="h-4 w-4 mr-2" /> About
                            </Button>
                        </div>
                    </PopoverContent>
                </Popover>
            </div>
        </div>

        <div className="p-3 border-b space-y-2">
            {!repoPath ? (
                <div className="space-y-2">
                    <Button className="w-full" onClick={handleBrowse}>
                        <FolderOpen className="h-4 w-4 mr-2" /> Open Project
                    </Button>
                    <Button variant="outline" className="w-full" onClick={() => setCloneOpen(true)}>
                        <GitBranch className="h-4 w-4 mr-2" /> Clone Repository
                    </Button>
                </div>
            ) : (
                <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" className="flex-1 justify-start truncate" onClick={handleBrowse} title={repoPath}>
                        <FolderOpen className="h-3 w-3 mr-2" />
                        <span className="truncate">{repoPath.split('/').pop()}</span>
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleOpenFolder(repoPath)} title="Refresh">
                        <RefreshCw className="h-4 w-4" />
                    </Button>
                </div>
            )}
        </div>

        <div className="p-2 border-b bg-muted/10">
            <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input 
                    placeholder="Search files..." 
                    className="pl-8 h-9 text-xs"
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                />
            </div>
        </div>

        <ScrollArea className="flex-1 h-full min-h-0 overflow-hidden">
            <div className="p-2 relative group/tree">
                {selectedPaths.length > 0 && (
                    <div className="absolute top-0 right-2 z-10 animate-in fade-in zoom-in duration-300">
                        <Button 
                            variant="secondary" 
                            size="sm" 
                            className="h-6 text-[8px] uppercase font-bold px-2 rounded-full shadow-lg"
                            onClick={() => setSelectedPaths([])}
                        >
                            Clear {selectedPaths.length}
                        </Button>
                    </div>
                )}
                <ExplorerTree
                    files={filteredFiles}
                    selectedFile={selectedFile}
                    onFileClick={onFileClick}
                    onResolve={handleResolveConflict}
                    rootPath={repoPath}
                    showCheckboxes={true}
                    selectedPaths={selectedPaths}
                    onTogglePath={(path) => {
                        setSelectedPaths(prev => 
                            prev.includes(path) ? prev.filter(p => p !== path) : [...prev, path]
                        );
                    }}
                />
                {repoPath && (
                    <div className="mt-4">
                        <SidebarPRSection
                            key={`pr-${repoPath}`}
                            repoPath={repoPath}
                            onCheckout={async (number) => {
                                if (!window.confirm(`Check out pull request #${number} into branch pr-${number}?`)) return;
                                try {
                                    await checkoutPullRequest(repoPath, number);
                                    await handleOpenFolder(repoPath);
                                } catch (e) {
                                    alert('Checkout failed: ' + errorMessage(e));
                                }
                            }}
                        />
                        <SidebarIssuesSection key={`issues-${repoPath}`} repoPath={repoPath} />
                    </div>
                )}
            </div>
        </ScrollArea>
      </div>

      {/* Main Empty State */}
      <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground bg-muted/5">
          {!repoPath ? (
              <div className="flex flex-col items-center gap-4 text-center animate-in fade-in slide-in-from-bottom-4 duration-500">
                  <div className="w-20 h-20 bg-primary/10 rounded-3xl flex items-center justify-center mb-2 shadow-xl shadow-primary/5">
                      <FolderOpen className="h-10 w-10 text-primary" />
                  </div>
                  <h2 className="text-2xl font-bold text-foreground">Ready to explore?</h2>
                  <p className="max-w-xs text-sm opacity-70">
                      Open a project folder to start tracking and comparing local history snapshots.
                  </p>
                  <Button size="lg" className="mt-2 rounded-full px-8 shadow-lg shadow-primary/20" onClick={handleBrowse}>
                      Select Folder
                  </Button>
              </div>
          ) : !selectedFile ? (
              <div className="flex flex-col items-center gap-4 text-center">
                  <div className="w-16 h-16 bg-primary/5 rounded-full flex items-center justify-center mb-2">
                      <FileText className="h-8 w-8 text-primary opacity-40" />
                  </div>
                  <h2 className="text-xl font-semibold text-foreground/80">Select a file</h2>
                  <p className="max-w-xs text-xs opacity-60">
                      Choose any file from the explorer to see its local history timeline.
                  </p>
              </div>
          ) : (
              <div className="flex flex-col items-center gap-6 text-center animate-in fade-in zoom-in-95 duration-300">
                  <div className="relative">
                      <div className="absolute -inset-4 bg-primary/10 rounded-full blur-xl animate-pulse"></div>
                      <div className="relative w-24 h-24 bg-background border-2 border-primary/20 rounded-3xl flex items-center justify-center shadow-2xl">
                          <ChronosLogo width={48} height={48} className="h-12 w-12 text-primary" />
                      </div>
                  </div>
                  <div className="space-y-2">
                      <h2 className="text-2xl font-bold tracking-tight">{selectedFile.split('/').pop()}</h2>
                      <div className="flex flex-col gap-1 items-center">
                          <p className="text-muted-foreground text-xs opacity-80">
                              <strong>{fileHistory.length}</strong> Chronos Snapshots available.
                          </p>
                          <p className="text-muted-foreground text-xs opacity-80">
                              <strong>{gitHistory.length}</strong> Git Commits found.
                          </p>
                      </div>
                  </div>
                  <Button size="lg" className="rounded-full px-10 gap-2 shadow-xl shadow-primary/20" onClick={() => setIsMaximized(true)}>
                      <ExternalLink className="h-4 w-4" /> Open History Browser
                  </Button>
              </div>
          )}
      </div>

      {/* Full-Screen History Overlay (The "VS Code" experience) */}
      {selectedFile && (
          <div className={`fixed inset-0 z-40 flex flex-col bg-background animate-in fade-in zoom-in-95 duration-200 ${isMaximized ? '' : 'hidden'}`}>
              {/* Overlay Header */}
              <div className="h-14 border-b flex items-center px-4 justify-between bg-muted/20 backdrop-blur-md">
                  <div className="flex items-center gap-4 min-w-0">
                      <div className="flex items-center gap-2 text-primary font-bold">
                          <ChronosLogo width={20} height={20} className="h-5 w-5" />
                          <span className="hidden sm:inline">File History</span>
                      </div>
                      <div className="h-4 w-px bg-border hidden sm:block"></div>
                      <div className="flex items-center gap-2 min-w-0">
                          <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                          <h1 className="text-sm font-medium truncate">{selectedFile}</h1>
                      </div>
                  </div>
                  
                  <div className="flex items-center gap-2">
                      {selectedSnapshot && (
                          <div className="mr-2 px-3 py-1 bg-primary/10 text-primary text-[10px] font-bold uppercase rounded-full border border-primary/20 animate-in slide-in-from-right-2">
                              Viewing: {selectedSnapshot.label || "Snapshot"}
                          </div>
                      )}

                      {selectedCommit && (
                          <div className="mr-2 px-3 py-1 bg-primary/10 text-primary text-[10px] font-bold uppercase rounded-full border border-primary/20 animate-in slide-in-from-right-2">
                              Viewing: {selectedCommit.id.substring(0, 7)}
                          </div>
                      )}
                      
                      {diffData?.block && !diffData.isImage && (
                          <Button variant="outline" size="sm" className="h-8" onClick={toggleWholeFile}>
                              {block ? 'Show Whole File' : 'Show Selection Only'}
                          </Button>
                      )}

                      {diffData?.savePath && modifiedContent !== null && modifiedContent !== diffData.modified && (
                          <Button 
                            variant="default" 
                            size="sm" 
                            className="h-8 gap-2 bg-green-600 hover:bg-green-700 text-white"
                            onClick={handleSave}
                            disabled={isSaving}
                          >
                            <Save className={`h-4 w-4 ${isSaving ? 'animate-pulse' : ''}`} />
                            {isSaving ? 'Saving...' : 'Save Changes'}
                          </Button>
                      )}

                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setIsMaximized(false)}>
                          <X className="h-5 w-5" />
                      </Button>
                  </div>
              </div>

              {/* Overlay Body (Side by Side) */}
              <div className="flex-1 flex overflow-hidden">
                  {/* Left: History Timeline */}
                  <div className="w-80 border-r flex flex-col bg-muted/5 flex-shrink-0 h-full min-h-0">
                      <div className="p-3 border-b bg-background/50 flex flex-col gap-3 flex-shrink-0">
                          <div className="flex flex-col gap-2">
                              <div className="flex items-center justify-between">
                                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                                      {isFilteringBySelection ? 'Filtered Results' : (historyMode === 'local' ? 'Chronos Snapshots' : 'Git Commits')}
                                  </span>
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded-md font-mono ${isFilteringBySelection ? 'bg-primary/20 text-primary' : 'bg-muted'}`}>
                                      {historyMode === 'local' 
                                        ? (isFilteringBySelection ? selectionLocalHistory.length : fileHistory.length) 
                                        : (isFilteringBySelection ? selectionGitHistory.length : gitHistory.length)}
                                  </span>
                              </div>
                              <Button 
                                variant="outline" 
                                size="sm" 
                                className="w-full h-8 text-[10px] font-bold uppercase border-primary/20 text-primary hover:bg-primary/5 gap-2"
                                onClick={() => setCompareOpen(true)}
                              >
                                <ArrowRightLeft className="h-3 w-3" />
                                Multi-Source Comparison
                              </Button>
                          </div>
                          
                          <div className="flex bg-muted/50 p-1 rounded-lg">
                              <Button 
                                variant={historyMode === 'local' ? 'secondary' : 'ghost'} 
                                size="sm" 
                                className="flex-1 h-7 text-[10px] uppercase font-bold"
                                onClick={() => setHistoryMode('local')}
                              >
                                Local
                              </Button>
                              <Button 
                                variant={historyMode === 'git' ? 'secondary' : 'ghost'} 
                                size="sm" 
                                className="flex-1 h-7 text-[10px] uppercase font-bold"
                                onClick={() => setHistoryMode('git')}
                              >
                                Git
                              </Button>
                              <Button 
                                variant={historyMode === 'graph' ? 'secondary' : 'ghost'} 
                                size="sm" 
                                className="flex-1 h-7 text-[10px] uppercase font-bold"
                                onClick={() => setHistoryMode('graph')}
                              >
                                Graph
                              </Button>
                          </div>

                          {(selectedRange || isFilteringBySelection) && (
                              <div className="flex flex-col gap-2 pt-1 animate-in fade-in slide-in-from-top-2">
                                  {!isFilteringBySelection ? (
                                      <Button 
                                        variant="outline" 
                                        size="sm" 
                                        className="h-8 text-[10px] uppercase font-bold border-primary/30 text-primary hover:bg-primary/5 px-2"
                                        onClick={() => handleSelectionHistory()}
                                      >
                                          <Sparkles className="h-3 w-3 mr-2" />
                                          {selectedRange?.searchText 
                                            ? `Search "${selectedRange.searchText.substring(0, 15)}${selectedRange.searchText.length > 15 ? '...' : ''}"`
                                            : `History for lines ${selectedRange?.startLine}-${selectedRange?.endLine}`
                                          }
                                      </Button>
                                  ) : (
                                      <Button 
                                        variant="secondary" 
                                        size="sm" 
                                        className="h-8 text-[10px] uppercase font-bold"
                                        onClick={clearSelectionFilter}
                                      >
                                          <X className="h-3 w-3 mr-2" />
                                          Clear Selection Filter
                                      </Button>
                                  )}
                              </div>
                          )}
                      </div>
                      
                      <ScrollArea className="flex-1 h-full min-h-0">
                          {historyMode === 'local' ? (
                              <ChronosHistoryList 
                                  snapshots={isFilteringBySelection ? selectionLocalHistory : fileHistory}
                                  emptyMessage={isFilteringBySelection ? 'No snapshots contain the selection.' : undefined}
                                  selectedSnapshotId={selectedSnapshot?.id || null}
                                  pinnedId={pinnedVersion?.id || null}
                                  onSnapshotClick={onSnapshotClick}
                                  onPinClick={handlePinSnapshot}
                              />
                          ) : historyMode === 'git' ? (
                              <div className="space-y-1 p-2">
                                  {(isFilteringBySelection ? selectionGitHistory : gitHistory).map((commit, idx) => (
                                          <div
                                              key={`${commit.id}-${idx}`}
                                              className={`flex flex-col p-2 rounded cursor-pointer text-sm border transition-colors group relative ${
                                                  selectedCommit?.id === commit.id 
                                                      ? 'bg-primary/10 border-primary/20' 
                                                      : pinnedVersion?.id === commit.id
                                                      ? 'bg-orange-500/10 border-orange-500/20'
                                                      : 'hover:bg-muted border-transparent hover:border-border'
                                              }`}
                                              onClick={() => onCommitClick(commit)}
                                          >
                                              <div className="flex items-center justify-between mb-1">
                                                  <div className="flex items-center gap-2 font-medium truncate pr-6">
                                                      <span className={`p-1 rounded-full ${pinnedVersion?.id === commit.id ? 'bg-orange-500/20 text-orange-500' : 'bg-muted/50 text-muted-foreground'}`}>
                                                          <GitBranch className="h-3 w-3" />
                                                      </span>
                                                      <span className="truncate font-mono text-[11px]" title={commit.id}>
                                                          {commit.id.substring(0, 7)}
                                                      </span>
                                                  </div>
                                                  <span className="text-[10px] text-muted-foreground flex-shrink-0 whitespace-nowrap ml-2 group-hover:hidden">
                                                      {new Date(commit.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                                  </span>
                                                  
                                                  <button 
                                                      className={`absolute right-2 top-2 p-1 rounded hover:bg-muted opacity-0 group-hover:opacity-100 transition-opacity ${pinnedVersion?.id === commit.id ? 'text-orange-500 opacity-100' : 'text-muted-foreground'}`}
                                                      onClick={(e) => {
                                                          e.stopPropagation();
                                                          handlePinCommit(commit);
                                                      }}
                                                      title={pinnedVersion?.id === commit.id ? "Unpin Base Version" : "Pin as Base Version for Comparison"}
                                                  >
                                                      {pinnedVersion?.id === commit.id ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
                                                  </button>

                                                  <button 
                                                      className="absolute right-8 top-2 p-1 rounded hover:bg-primary/20 text-muted-foreground hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                                                      onClick={(e) => {
                                                          e.stopPropagation();
                                                          onCompareWithWorking(commit);
                                                      }}
                                                      title="Compare this version with Working Copy"
                                                  >
                                                      <ArrowRightLeft className="h-3 w-3" />
                                                  </button>
                                              </div>
                                              <div className="text-xs text-foreground/80 line-clamp-2 pl-7" title={commit.message}>
                                                  {commit.message}
                                              </div>
                                              <div className="text-[10px] text-muted-foreground pl-7 mt-1 italic">
                                                  by {commit.author}
                                              </div>
                                          </div>
                                      ))}
                                      {(isFilteringBySelection ? selectionGitHistory : gitHistory).length === 0 && (
                                          <div className="p-8 text-center text-muted-foreground text-xs italic">
                                              {isFilteringBySelection ? 'No commits changed the selection.' : 'No git history found for this file.'}
                                          </div>
                                      )}
                                  </div>
                              ) : (
                                  <InteractiveHistoryGraph 
                                      key={`graph-${(isFilteringBySelection ? selectionGitHistory : gitHistory).length}-${(isFilteringBySelection ? selectionLocalHistory : fileHistory).length}-${selectedFile}`}
                                      gitHistory={isFilteringBySelection ? selectionGitHistory : gitHistory}
                                      localHistory={isFilteringBySelection ? selectionLocalHistory : fileHistory}
                                      onCommitClick={onCommitClick}
                                      onSnapshotClick={onSnapshotClick}
                                      selectedId={selectedSnapshot?.id || selectedCommit?.id || null}
                                      theme={theme}
                                  />
                              )}
                      </ScrollArea>
                  </div>

                  {/* Right: The Diff View */}
                  <div className="flex-1 min-w-0 bg-muted/10 relative flex flex-col">
                      {pinnedVersion && (
                          <div className="bg-orange-500/10 border-b border-orange-500/20 px-4 py-2 flex items-center justify-between animate-in slide-in-from-top duration-300">
                              <div className="flex items-center gap-2 text-xs font-medium text-orange-600 dark:text-orange-400">
                                  <Pin className="h-3 w-3 animate-pulse" />
                                  <span>Comparing against base: <strong>{pinnedVersion.label}</strong> ({pinnedVersion.type === 'local' ? 'Local' : 'Git'})</span>
                              </div>
                              <Button 
                                variant="ghost" 
                                size="sm" 
                                className="h-6 text-[10px] uppercase font-bold hover:bg-orange-500/20 text-orange-600 dark:text-orange-400"
                                onClick={() => setPinnedVersion(null)}
                              >
                                  <PinOff className="h-3 w-3 mr-1" /> Stop Comparing
                              </Button>
                          </div>
                      )}

                      {error && (
                          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-10 w-[90%] max-w-lg">
                              <div className="bg-destructive text-destructive-foreground p-3 rounded-lg shadow-2xl flex justify-between items-center text-sm">
                                                                                                                            <div className="flex items-center gap-2">
                                                                                                                                <ChronosLogo width={16} height={16} className="h-4 w-4" />
                                                                                                                                <span>{error}</span>
                                                                                                                            </div>                                  <Button variant="ghost" size="sm" className="h-6 text-white hover:bg-white/20" onClick={() => setError('')}>Dismiss</Button>
                              </div>
                          </div>
                      )}

                      {!diffData ? (
                          <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground">
                              {loading ? (
                                  <div className="flex flex-col items-center gap-4">
                                      <RefreshCw className="h-10 w-10 animate-spin text-primary opacity-40" />
                                      <p className="text-sm font-medium animate-pulse">Building diff view...</p>
                                  </div>
                              ) : (
                                                                                                                <div className="flex flex-col items-center gap-4 opacity-30">
                                                                                                                    <ChronosLogo width={80} height={80} className="h-20 w-20" />
                                                                                                                    <p className="text-lg font-medium">Select a version to compare</p>
                                                                                                                </div>                              )}
                          </div>
                      ) : (
                          <div className="h-full p-4 flex flex-col">
                              {diffData.isImage ? (
                                  <>
                                      <ImageDiff original={diffData.original} modified={diffData.modified} />
                                      <TimeMachineSlider {...sliderProps} />
                                  </>
                              ) : (
                                  <DiffView 
                                      id={selectedSnapshot?.id || selectedCommit?.id}
                                      original={block ? linesOf(diffData.original, block.original) : diffData.original}
                                      modified={block ? linesOf(diffData.modified, block.modified) : diffData.modified}
                                      readOnly={!!block || !diffData.savePath}
                                      lineOffsets={block && { original: block.original.start, modified: block.modified.start }}
                                      revision={diffData.revision}
                                      repoPath={repoPath}
                                      filePath={selectedFile}
                                      snapshots={fileHistory}
                                      language={getLanguageFromPath(selectedFile)}
                                      theme={theme === 'dark' ? 'vs-dark' : 'vs-light'}
                                      onChange={(val) => { if (!block) setModifiedContent(val || ''); }}
                                      onSelectionChange={(range) => {
                                          setSelectedRange(range);
                                          if (range?.triggerSearch) {
                                              handleSelectionHistory(range);
                                          }
                                          if (range?.triggerCompare) {
                                              setCompareSelectionOpen(true);
                                          }
                                      }}
                                      sliderProps={sliderProps}
                                  />
                              )}
                          </div>
                      )}
                  </div>
              </div>
          </div>
      )}

      <SettingsDialog 
        open={settingsOpen} 
        onOpenChange={setSettingsOpen} 
        repoPath={repoPath} 
      />

      <CompareFilesDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        repoPath={repoPath}
        initialFileA={selectedFile || undefined}
      />

      <CompareFilesDialog
        open={compareSelectionOpen}
        onOpenChange={setCompareSelectionOpen}
        repoPath={repoPath}
        initialFileA={selectedFile || undefined}
        initialRange={selectedRange}
      />

      <DailyBriefDialog
        open={briefOpen}
        onOpenChange={setBriefOpen}
        repoPath={repoPath}
      />

      <HelpDialog
        open={helpOpen}
        onOpenChange={setHelpOpen}
      />

      <GrepSearchDialog
        open={grepOpen}
        onOpenChange={setGrepOpen}
        repoPath={repoPath}
        onCommitSelect={async (result: SearchResult) => {
          // Snapshot and commit results carry the fields of their history entry.
          const item = result as SearchResult & Snapshot & Commit;
          let targetFile = selectedFile || '';
          if (item.type === 'snapshot' && item.filePath) {
              targetFile = item.filePath;
          } else if (item.type === 'git' && item.files?.[0]) {
              targetFile = item.files[0];
          }

          if (targetFile && targetFile !== selectedFile) {
              if (!(await onFileClick(targetFile))) return;
          }

          if (item.type === 'snapshot') {
            setHistoryMode('local');
            onSnapshotClick(item, targetFile);
          } else {
            setHistoryMode('git');
            onCommitClick(item, targetFile);
          }
        }}
        onFileSelect={(filePath) => {
          onFileClick(filePath);
        }}
      />
      <AboutDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        appVersion={appVersion}
      />

      <CloneDialog
        open={cloneOpen}
        onOpenChange={setCloneOpen}
        onCloned={handleOpenFolder}
      />

      <MilestoneListDialog
        open={milestoneListOpen}
        onOpenChange={setMilestoneListOpen}
        repoPath={repoPath}
        onOpenFile={onMilestoneFileOpen}
      />

      <MilestoneDialog 
        open={milestoneOpen}
        onOpenChange={setMilestoneOpen}
        repoPath={repoPath}
        selectedFiles={selectedPaths}
        onSuccess={() => setSelectedPaths([])}
      />

      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent className="max-w-[95vw] w-[95vw] h-[90vh] p-0 overflow-hidden">
            {mergeData && (
                <MergeEditor 
                    base={mergeData.base}
                    ours={mergeData.ours}
                    theirs={mergeData.theirs}
                    language={getLanguageFromPath(mergeData.path)}
                    theme={theme === 'dark' ? 'vs-dark' : 'vs-light'}
                    onSave={onSaveResolution}
                    onCancel={() => setMergeOpen(false)}
                />
            )}
        </DialogContent>
      </Dialog>

    </main>
  );
}

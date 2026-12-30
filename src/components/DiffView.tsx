'use client';

import { DiffEditor, loader, type DiffOnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { errorMessage, type BlameEntry } from '@/lib/types';
import { useEffect, useState, useRef } from 'react';
import TimeMachineSlider from './TimeMachineSlider';
import { summarizeDiff, getGitBlame, getLocalBlame, saveFile, writeFile, externalDiff, getConfig } from '@/lib/electron';
import { Sparkles, Loader2, X, MessageSquareText, UserCheck, Download, ExternalLink } from 'lucide-react';
import { Button } from './ui/button';
import { ScrollArea } from './ui/scroll-area';
import BlameSidebar from './BlameSidebar';
import { buildDiffReport } from '@/lib/diffReport';
import { DEFAULT_AI_MODEL } from '@/lib/utils';

// Initialize Monaco once
if (typeof window !== 'undefined') {
  import('monaco-editor').then((monaco) => {
    loader.config({ monaco });
  });
}

interface Snapshot {
    id: string;
    timestamp: number;
    filePath: string;
    eventType: 'save' | 'rename' | 'delete' | 'label' | 'manual' | 'selection';
    storagePath?: string;
    label?: string;
}

/** Lines selected in one side of the diff (1-based, inclusive), numbered as in the whole file. */
export interface DiffSelection {
    side: 'original' | 'modified';
    startLine: number;
    endLine: number;
    searchText?: string;
    triggerSearch?: boolean;
    triggerCompare?: boolean;
}

interface DiffViewProps {
  original: string;
  modified: string;
  repoPath?: string;
  filePath?: string;
  snapshots?: Snapshot[];
  language?: string;
  originalLanguage?: string;
  modifiedLanguage?: string;
  theme?: 'vs-light' | 'vs-dark';
  renderSideBySide?: boolean;
  id?: string; // Unique ID for model paths
  revision?: number; // Changes on every load, to discard unsaved edits of the previous one
  onChange?: (value: string | undefined) => void;
  onSelectionChange?: (range: DiffSelection | null) => void;
  readOnly?: boolean;
  /** Lines hidden above each side, when only a part of the file is shown. */
  lineOffsets?: { original: number, modified: number };
  
  // Time Machine Slider Props
  sliderProps?: {
      currentIndex: number;
      max: number;
      onChange: (index: number) => void;
      label?: string;
      timestamp?: number;
  };
}

export default function DiffView({ 
    original, 
    modified, 
    repoPath,
    filePath,
    snapshots = [],
    language = 'plaintext',
    originalLanguage,
    modifiedLanguage,
    theme = 'vs-light',
    renderSideBySide = true,
    id = 'default',
    revision,
    onChange,
    onSelectionChange,
    readOnly = false,
    lineOffsets,
    sliderProps
}: DiffViewProps) {
  const [mounted, setMounted] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [showBlame, setShowBlame] = useState(false);
  const [blameData, setBlameData] = useState<BlameEntry[]>([]);
  const [blameRows, setBlameRows] = useState<{ tops: number[], height: number }>({ tops: [], height: 20 });
  const [blameLoading, setBlameLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const editorRef = useRef<MonacoEditor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<{ original: MonacoEditor.ITextModel, modified: MonacoEditor.ITextModel } | null>(null);
  const shouldScrollRef = useRef<boolean>(false);
  // Monaco keeps the first `onMount` callback, so it must read current values through a ref.
  const latestRef = useRef({ original, modified, readOnly, onChange, onSelectionChange, lineOffsets });
  latestRef.current = { original, modified, readOnly, onChange, onSelectionChange, lineOffsets };

  const handleSummarize = async () => {
    if (!original && !modified) return;
    setAiLoading(true);
    setShowAiPanel(true);
    try {
        const apiKey = localStorage.getItem('ai_api_key') || '';
        const model = localStorage.getItem('ai_model') || DEFAULT_AI_MODEL;
        const context = localStorage.getItem('ai_context') || '';
        const lang = 'English'; // Could be dynamic
        
        const result = await summarizeDiff(original, modified, apiKey, model, context, lang);
        setSummary(result);
    } catch (e) {
        setSummary(`Error: ${errorMessage(e)}`);
    } finally {
        setAiLoading(false);
    }
  };

  const handleToggleBlame = async () => {
      if (showBlame) {
          setShowBlame(false);
          return;
      }

      if (!repoPath || !filePath) return;

      setBlameLoading(true);
      setShowBlame(true);
      try {
          const [gitBlame, localBlame] = await Promise.all([
              getGitBlame(repoPath, filePath).catch(() => []),
              getLocalBlame(repoPath, filePath, modified, snapshots).catch(() => [])
          ]);

          // Merge blame data
          const lines = modified.split('\n');
          const merged: BlameEntry[] = lines.map((_, i) => {
              const lineNum = i + 1;
              const git = gitBlame.find((b) => b.line === lineNum);
              const local = localBlame[i];
              return {
                  line: lineNum,
                  ...git,
                  ...local
              };
          });
          setBlameData(merged);
      } catch (e) {
          console.error("Failed to load blame data:", e);
      } finally {
          setBlameLoading(false);
      }
  };

  const handleExportReport = async () => {
      setExporting(true);
      try {
          const { canceled, filePath: savePath } = await saveFile('diff-report.html', [{ name: 'HTML Report', extensions: ['html'] }]);
          if (canceled || !savePath) return;

          const fullHtml = buildDiffReport({ original, modified, filePath, language, summary });

          await writeFile(savePath, fullHtml);
          alert(`Report saved to: ${savePath}`);
      } catch (e) {
          console.error("Failed to export report:", e);
          alert(`Export failed: ${errorMessage(e)}`);
      } finally {
          setExporting(false);
      }
  };

  const handleExternalDiff = async () => {
      if (!repoPath) return;
      try {
          const config = await getConfig(repoPath);
          const toolLine = config.split('\n').find((l: string) => l.startsWith('diff.tool='));
          const tool = toolLine ? toolLine.split('=')[1] : '';
          await externalDiff(original, modified, tool);
      } catch (e) {
          alert(`Failed to open external diff: ${errorMessage(e)}`);
      }
  };

  // Clear summary when models change
  useEffect(() => {
    setSummary(null);
    setShowAiPanel(false);
    setShowBlame(false);
  }, [id, original, modified]);

  // Load Preferences from localStorage
  const preferences = useRef({
      fontSize: 13,
      tabSize: 4,
      ignoreWhitespace: true
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
        preferences.current = {
            fontSize: parseInt(localStorage.getItem('editor_font_size') || '13'),
            tabSize: parseInt(localStorage.getItem('editor_tab_size') || '4'),
            ignoreWhitespace: localStorage.getItem('diff_ignore_whitespace') !== 'false'
        };
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;
    loader.init().then(() => {
      if (!isCancelled) {
        setMounted(true);
      }
    });
    return () => {
      isCancelled = true;
      // Cleanup models on unmount
      if (modelsRef.current) {
        const { original: o, modified: m } = modelsRef.current;
        // IMPORTANT: Reset editor model before disposing the models
        if (editorRef.current) {
          try {
            // Standard Monaco way to detach models from a diff editor
            editorRef.current.setModel(null);
          } catch {
            // Editor might already be disposed
          }
        }
        
        o?.dispose();
        m?.dispose();
        modelsRef.current = null;
      }
    };
  }, []);

  const handleEditorDidMount: DiffOnMount = (editor, monaco) => {
    editorRef.current = editor;
    
    // Apply tab size to the model creation if possible, or via options
    monaco.editor.getModels().forEach((model: MonacoEditor.ITextModel) => {
        model.updateOptions({ tabSize: preferences.current.tabSize });
    });

    // Create manual models
    const originalModel = monaco.editor.createModel(latestRef.current.original || '', originalLanguage || language);
    const modifiedModel = monaco.editor.createModel(latestRef.current.modified || '', modifiedLanguage || language);
    
    originalModel.updateOptions({ tabSize: preferences.current.tabSize });
    modifiedModel.updateOptions({ tabSize: preferences.current.tabSize });

    editor.setModel({
      original: originalModel,
      modified: modifiedModel
    });

    modelsRef.current = {
      original: originalModel,
      modified: modifiedModel
    };

    // Listen for changes in the modified editor
    const modifiedEditor = editor.getModifiedEditor();
    modifiedEditor.onDidChangeModelContent(() => {
        latestRef.current.onChange?.(modifiedEditor.getValue());
    });

    // Listen for selection changes in both editors
    const selectionOf = (ed: MonacoEditor.ICodeEditor, side: DiffSelection['side']): DiffSelection | null => {
        const selection = ed.getSelection();
        if (!selection || selection.isEmpty()) return null;
        const { startLineNumber, endLineNumber, endColumn } = selection;
        const offset = latestRef.current.lineOffsets?.[side] ?? 0;
        // A selection that ends before the first character of a line does not include that line.
        const lastLine = endColumn === 1 && endLineNumber > startLineNumber ? endLineNumber - 1 : endLineNumber;
        return { side, startLine: startLineNumber + offset, endLine: lastLine + offset };
    };
    const handleSelection = (ed: MonacoEditor.ICodeEditor, side: DiffSelection['side']) => {
        if (!editorRef.current) return;
        
        // Safety check to ensure models are still attached
        const models = editorRef.current.getModel();
        if (!models || !models.original || !models.modified) return;

        latestRef.current.onSelectionChange?.(selectionOf(ed, side));
    };

    for (const [ed, side] of [[editor.getModifiedEditor(), 'modified'], [editor.getOriginalEditor(), 'original']] as const) {
        ed.onDidChangeCursorSelection(() => handleSelection(ed, side));
    }

    // Auto-scroll to first change when diff is updated
    editor.onDidUpdateDiff(() => {
        if (shouldScrollRef.current && editorRef.current) {
            const changes = editorRef.current.getLineChanges();
            if (changes && changes.length > 0) {
                const firstChange = changes[0];
                
                // Use modifiedStartLineNumber as primary target
                const modifiedLine = firstChange.modifiedStartLineNumber || 1;
                const originalLine = firstChange.originalStartLineNumber || 1;
                
                editorRef.current.getModifiedEditor().revealLineInCenter(modifiedLine);
                editorRef.current.getOriginalEditor().revealLineInCenter(originalLine);
            }
            shouldScrollRef.current = false;
        }
    });

    // Add Context Menu Actions
    const addActions = (ed: MonacoEditor.IStandaloneCodeEditor, isOriginal = false) => {
        const side = isOriginal ? 'original' : 'modified';
        if (isOriginal) {
            ed.addAction({
                id: 'chronos-restore-line',
                label: 'Restore this line/selection to Working Copy',
                contextMenuGroupId: 'modification',
                contextMenuOrder: 1,
                run: () => {
                    if (latestRef.current.readOnly) return;
                    const originalModel = ed.getModel()!;
                    const selection = ed.getSelection()!;
                    const text = originalModel.getValueInRange(selection);
                    
                    const modifiedEditor = editor.getModifiedEditor();
                    const modifiedModel = modifiedEditor.getModel()!;
                    const modifiedSelection = modifiedEditor.getSelection()!;
                    
                    // Apply change to modified model at the same position or current modified selection
                    modifiedEditor.executeEdits('chronos-restore', [{
                        range: modifiedSelection,
                        text: text,
                        forceMoveMarkers: true
                    }]);
                    
                    latestRef.current.onChange?.(modifiedModel.getValue());
                }
            });
        }

        ed.addAction({
            id: 'chronos-selection-history',
            label: 'Show History for Selection',
            contextMenuGroupId: 'navigation',
            contextMenuOrder: 1,
            run: () => {
                const selection = selectionOf(ed, side);
                // Signal to page.tsx to auto-trigger
                if (selection) latestRef.current.onSelectionChange?.({ ...selection, triggerSearch: true });
            }
        });

        ed.addAction({
            id: 'chronos-search-text',
            label: 'Search this text in History',
            contextMenuGroupId: 'navigation',
            contextMenuOrder: 2,
            run: () => {
                const selection = selectionOf(ed, side);
                if (!selection) return;
                const searchText = ed.getModel()!.getValueInRange(ed.getSelection()!);
                latestRef.current.onSelectionChange?.({ ...selection, searchText, triggerSearch: true });
            }
        });

        ed.addAction({
            id: 'chronos-compare-selection',
            label: 'Compare Selection with...',
            contextMenuGroupId: 'navigation',
            contextMenuOrder: 3,
            run: () => {
                const selection = selectionOf(ed, side);
                if (selection) latestRef.current.onSelectionChange?.({ ...selection, triggerCompare: true });
            }
        });
    };

    addActions(editor.getModifiedEditor() as MonacoEditor.IStandaloneCodeEditor, false);
    addActions(editor.getOriginalEditor() as MonacoEditor.IStandaloneCodeEditor, true);
    applyLineNumbers();
  };

  // Set on each editor, not in the shared options: the two sides can start at different lines.
  const applyLineNumbers = () => {
    const editor = editorRef.current;
    if (!editor?.getOriginalEditor) return;
    const numbersFrom = (offset = 0) => ({ lineNumbers: (line: number) => String(line + offset) });
    editor.getOriginalEditor().updateOptions(numbersFrom(lineOffsets?.original));
    editor.getModifiedEditor().updateOptions(numbersFrom(lineOffsets?.modified));
  };
  useEffect(applyLineNumbers, [lineOffsets?.original, lineOffsets?.modified]);

  // Keep the blame rows next to their lines while the editor scrolls or realigns.
  useEffect(() => {
    const editor = editorRef.current;
    if (!showBlame || !editor?.getModifiedEditor) return;
    const modifiedEditor = editor.getModifiedEditor();
    if (!modifiedEditor.getTopForLineNumber) return;

    const sync = () => {
        const scrollTop = modifiedEditor.getScrollTop();
        const tops = blameData.map((_, i) => modifiedEditor.getTopForLineNumber(i + 1) - scrollTop);
        const height = tops.length > 1 ? Math.min(...tops.slice(1).map((top, i) => top - tops[i])) : 20;
        setBlameRows({ tops, height: height > 0 ? height : 20 });
    };
    sync();
    const listeners = [modifiedEditor.onDidScrollChange(sync), editor.onDidUpdateDiff(sync)];
    return () => listeners.forEach((listener) => listener?.dispose());
  }, [showBlame, blameData]);

  // Update model content when props change
  useEffect(() => {
    if (modelsRef.current && editorRef.current) {
      const { original: originalModel, modified: modifiedModel } = modelsRef.current;
      
      // Typing feeds the same text back through `modified`: leave the editor and cursor alone.
      if (originalModel.getValue() === (original || '') && modifiedModel.getValue() === (modified || '')) return;

      try {
          // Detach models temporarily to prevent the editor from trying to render
          // invalid line numbers while we are updating the model content
          editorRef.current.setModel(null);

          if (originalModel.getValue() !== original) {
            originalModel.setValue(original || '');
            shouldScrollRef.current = true;
          }
          if (modifiedModel.getValue() !== modified) {
            modifiedModel.setValue(modified || '');
            shouldScrollRef.current = true;
          }
          
          // Re-attach the updated models
          editorRef.current.setModel({
            original: originalModel,
            modified: modifiedModel
          });

          // Reset scroll and position to a safe place (top)
          const originalEditor = editorRef.current.getOriginalEditor();
          const modifiedEditor = editorRef.current.getModifiedEditor();
          
          originalEditor.setPosition({ lineNumber: 1, column: 1 });
          originalEditor.setScrollTop(0);
          
          modifiedEditor.setPosition({ lineNumber: 1, column: 1 });
          modifiedEditor.setScrollTop(0);
      } catch (e) {
          console.error("Error updating editor models:", e);
      }
    }
  }, [original, modified, revision]);

  if (!mounted) return (
      <div className="h-full flex items-center justify-center bg-muted/10 border rounded-md text-xs text-muted-foreground min-h-[300px]">
          Initializing editor...
      </div>
  );

  const hasConflicts = modified.includes('<<<<<<<') && modified.includes('=======') && modified.includes('>>>>>>>');

  return (
    <div className="h-full border rounded-md overflow-hidden bg-background flex flex-col">
      {hasConflicts && (
          <div className="bg-destructive text-destructive-foreground px-4 py-1 text-[10px] font-bold uppercase tracking-wider text-center">
              Merge Conflicts Detected
          </div>
      )}
      <div className="flex-1 relative h-full w-full min-h-[300px] min-w-0">
        {/* Floating AI & Blame Triggers */}
        <div className="absolute top-4 left-2 right-10 z-10 flex flex-col items-end gap-2 pointer-events-none [&>*]:pointer-events-auto">
            <div className="flex flex-wrap justify-end gap-2 max-w-full">
                {/* Blame works on the lines of the whole file */}
                {!lineOffsets && (
                    <Button
                        size="sm"
                        variant="outline"
                        className={`h-9 px-3 gap-2 shadow-lg rounded-full border bg-background/90 hover:bg-background ${showBlame ? 'border-primary text-primary' : ''}`}
                        onClick={handleToggleBlame}
                    >
                        {blameLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserCheck className="h-4 w-4" />}
                        Blame
                    </Button>
                )}
                <Button 
                    size="sm" 
                    variant="outline"
                    className="h-9 px-3 gap-2 shadow-lg rounded-full border bg-background/90 hover:bg-background"
                    onClick={handleExternalDiff}
                >
                    <ExternalLink className="h-4 w-4" />
                    External
                </Button>
                <Button 
                    size="sm" 
                    variant="outline"
                    className="h-9 px-3 gap-2 shadow-lg rounded-full border bg-background/90 hover:bg-background"
                    onClick={handleExportReport}
                    disabled={exporting}
                >
                    {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    Export
                </Button>
                {!showAiPanel && (
                    <Button 
                        size="sm" 
                        className="h-9 px-3 gap-2 shadow-lg animate-in fade-in zoom-in slide-in-from-right-2 duration-300 rounded-full border border-primary/20 bg-primary/90 hover:bg-primary"
                        onClick={handleSummarize}
                    >
                        <Sparkles className="h-4 w-4" />
                        What Changed?
                    </Button>
                )}
            </div>

            {showAiPanel && (
                <div className="w-80 bg-background/95 backdrop-blur border border-primary/20 shadow-2xl rounded-xl flex flex-col overflow-hidden animate-in fade-in zoom-in slide-in-from-right-4 duration-300">
                    <div className="p-3 border-b bg-primary/5 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-primary">
                            <Sparkles className="h-3 w-3" />
                            AI Summary
                        </div>
                        <Button variant="ghost" size="icon" className="h-6 w-6 rounded-full" onClick={() => setShowAiPanel(false)}>
                            <X className="h-3 w-3" />
                        </Button>
                    </div>
                    
                    <ScrollArea className="max-h-[300px] overflow-y-auto">
                        <div className="p-4 text-xs leading-relaxed text-muted-foreground">
                            {aiLoading ? (
                                <div className="flex flex-col items-center justify-center py-10 gap-3">
                                    <Loader2 className="h-6 w-6 animate-spin text-primary" />
                                    <span className="font-medium animate-pulse">Analyzing differences...</span>
                                </div>
                            ) : summary ? (
                                <div className="whitespace-pre-wrap prose prose-invert prose-sm">
                                    {summary}
                                </div>
                            ) : (
                                <div className="flex items-center gap-2 italic">
                                    <MessageSquareText className="h-3 w-3" />
                                    No summary available.
                                </div>
                            )}
                        </div>
                    </ScrollArea>
                </div>
            )}
        </div>

        <div className="flex-1 flex overflow-hidden h-full">
            <div className="flex-1 relative">
                <DiffEditor
                    height="100%"
                    width="100%"
                    theme={theme}
                    onMount={handleEditorDidMount}
                    options={{
                        readOnly: readOnly,
                        fontSize: preferences.current.fontSize,
                        ignoreTrimWhitespace: preferences.current.ignoreWhitespace,
                        minimap: { enabled: false },
                        renderSideBySide: renderSideBySide,
                        automaticLayout: true,
                        scrollBeyondLastLine: false,
                        originalEditable: false,
                        diffCodeLens: false,
                        renderIndicators: true,
                        scrollbar: {
                            vertical: 'visible',
                            horizontal: 'visible',
                            useShadows: false,
                            verticalHasArrows: false,
                            horizontalHasArrows: false,
                            verticalScrollbarSize: 10,
                            horizontalScrollbarSize: 10
                        },
                        fixedOverflowWidgets: true,
                        renderOverviewRuler: false,
                        folding: true,
                        glyphMargin: true,
                        useInlineViewWhenSpaceIsLimited: false
                    }}
                />
            </div>
            
            <BlameSidebar 
                isVisible={showBlame} 
                rows={blameRows}
                blameData={blameData} 
                onClose={() => setShowBlame(false)} 
            />
        </div>
      </div>
      {sliderProps && (
          <TimeMachineSlider 
            currentIndex={sliderProps.currentIndex}
            max={sliderProps.max}
            onChange={sliderProps.onChange}
            label={sliderProps.label}
            timestamp={sliderProps.timestamp}
          />
      )}
    </div>
  );
}

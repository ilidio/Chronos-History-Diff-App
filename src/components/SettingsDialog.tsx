import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getConfig, setConfig, getExcludes, setExcludes, hasGitHubToken, setGitHubToken } from '@/lib/electron';
import { Save, Loader2, User, Wrench, Sparkles, Monitor, History } from 'lucide-react';

interface SettingsDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    repoPath: string;
}

export default function SettingsDialog({ open, onOpenChange, repoPath }: SettingsDialogProps) {
    const [userName, setUserName] = useState('');
    const [userEmail, setUserEmail] = useState('');
    const [loading, setLoading] = useState(false);
    
    // Tools
    const [diffTool, setDiffTool] = useState('');

    // AI
    const [aiProvider, setAiProvider] = useState('gemini');
    const [aiApiKey, setAiApiKey] = useState('');
    const [aiModel, setAiModel] = useState('gemini-3-flash-preview');
    const [aiContext, setAiContext] = useState('');
    const [aiEndpoint, setAiEndpoint] = useState('');
    const [aiLanguage, setAiLanguage] = useState('English');

    const [githubToken, setGithubToken] = useState('');
    const [tokenStored, setTokenStored] = useState(false);
    const [excludesText, setExcludesText] = useState('');
    const [excludesLoaded, setExcludesLoaded] = useState(false);

    // Display / Editor
    const [fontSize, setFontSize] = useState(13);
    const [tabSize, setTabSize] = useState(4);
    const [ignoreWhitespace, setIgnoreWhitespace] = useState(true);

    const loadSettings = async () => {
        if (!open) return;
        setLoading(true);
        setExcludesLoaded(false);

        // App wide settings must load even when no project is open
        setAiProvider(localStorage.getItem('ai_provider') || 'gemini');
        setAiApiKey(localStorage.getItem('ai_api_key') || '');
        setAiModel(localStorage.getItem('ai_model') || 'gemini-3-flash-preview');
        setAiContext(localStorage.getItem('ai_context') || '');
        setAiEndpoint(localStorage.getItem('ai_endpoint') || '');
        setAiLanguage(localStorage.getItem('ai_language') || 'English');
        setFontSize(parseInt(localStorage.getItem('editor_font_size') || '13'));
        setTabSize(parseInt(localStorage.getItem('editor_tab_size') || '4'));
        setIgnoreWhitespace(localStorage.getItem('diff_ignore_whitespace') !== 'false');

        try {
            const excludes = await getExcludes();
            setExcludesText((excludes || []).join('\n'));
            setExcludesLoaded(true);
        } catch (e) {
            console.error(e);
        }

        try {
            const config = repoPath ? await getConfig(repoPath) : '';
            const lines = config.split('\n');
            let name = '';
            let email = '';
            let tool = '';

            for (const line of lines) {
                if (line.startsWith('user.name=')) name = line.substring(10);
                if (line.startsWith('user.email=')) email = line.substring(11);
                if (line.startsWith('diff.tool=')) tool = line.substring(10);
            }
            setUserName(name);
            setUserEmail(email);
            setDiffTool(tool);

            setGithubToken('');
            setTokenStored(await hasGitHubToken(repoPath));
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when the dialog opens or the project changes
    }, [open, repoPath]);

    const handleSaveUser = async () => {
        try {
            await setConfig(repoPath, 'user.name', userName);
            await setConfig(repoPath, 'user.email', userEmail);
            alert('User identity saved to Git config!');
        } catch {
            alert('Failed to save identity');
        }
    };

    const handleSaveAI = () => {
        localStorage.setItem('ai_provider', aiProvider);
        localStorage.setItem('ai_api_key', aiApiKey);
        localStorage.setItem('ai_model', aiModel);
        localStorage.setItem('ai_context', aiContext);
        localStorage.setItem('ai_endpoint', aiEndpoint.trim());
        localStorage.setItem('ai_language', aiLanguage);
        alert('AI settings saved!');
    };

    const handleSaveToken = async (token: string) => {
        try {
            await setGitHubToken(token);
            setGithubToken('');
            setTokenStored(!!token);
            alert(token ? 'GitHub token saved.' : 'GitHub token removed.');
        } catch (e) {
            alert('Failed to save token: ' + (e instanceof Error ? e.message : String(e)));
        }
    };

    const handleSaveExcludes = async () => {
        try {
            await setExcludes(excludesText.split('\n').map(l => l.trim()).filter(Boolean));
            alert('History excludes saved!');
        } catch {
            alert('Failed to save excludes');
        }
    };

    const handleSaveDisplay = () => {
        localStorage.setItem('editor_font_size', fontSize.toString());
        localStorage.setItem('editor_tab_size', tabSize.toString());
        localStorage.setItem('diff_ignore_whitespace', ignoreWhitespace.toString());
        alert('Display preferences saved!');
        window.location.reload(); // Refresh to apply Monaco changes
    };

    const handleSaveTool = async (tool: string) => {
        setDiffTool(tool);
        try {
            await setConfig(repoPath, 'diff.tool', tool);
            alert(`External diff tool set to ${tool}`);
        } catch {
            alert('Failed to save tool config');
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl min-h-[500px] flex flex-col">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Wrench className="w-5 h-5" />
                        Application Settings
                    </DialogTitle>
                    <DialogDescription>Configure your workspace, AI assistant, and editor preferences.</DialogDescription>
                </DialogHeader>
                
                {loading ? (
                    <div className="flex-1 flex items-center justify-center py-20"><Loader2 className="animate-spin h-8 w-8 text-primary" /></div>
                ) : (
                    <Tabs defaultValue="ai" className="w-full flex-1 flex flex-col">
                        <TabsList className="grid w-full grid-cols-5 mb-6">
                            <TabsTrigger value="ai"><Sparkles className="w-4 h-4 mr-2" /> AI Assistant</TabsTrigger>
                            <TabsTrigger value="user"><User className="w-4 h-4 mr-2" /> Identity</TabsTrigger>
                            <TabsTrigger value="display"><Monitor className="w-4 h-4 mr-2" /> Display</TabsTrigger>
                            <TabsTrigger value="tools"><Wrench className="w-4 h-4 mr-2" /> Diff Tools</TabsTrigger>
                            <TabsTrigger value="history"><History className="w-4 h-4 mr-2" /> History</TabsTrigger>
                        </TabsList>

                        <div className="flex-1">
                            <TabsContent value="ai" className="space-y-4 animate-in fade-in duration-300">
                                <div className="flex justify-between items-center bg-muted/30 p-3 rounded-lg border">
                                    <div>
                                        <h3 className="font-bold text-sm">AI Configuration</h3>
                                        <p className="text-[10px] text-muted-foreground">Powers code reviews and daily work briefings.</p>
                                    </div>
                                    {process.env.NEXT_PUBLIC_GEMINI_API_KEY && (
                                        <span className="text-[10px] bg-green-500/10 text-green-500 px-2 py-1 rounded-full border border-green-500/20 flex items-center gap-1 font-bold">
                                            <Sparkles className="w-3 h-3" /> System Config Active
                                        </span>
                                    )}
                                </div>
                                
                                <div className="space-y-3 px-1">
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Provider</Label>
                                        <select 
                                            className="col-span-3 flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring dark:text-foreground"
                                            value={aiProvider}
                                            onChange={(e) => setAiProvider(e.target.value)}
                                        >
                                            <option value="gemini" className="bg-background text-foreground">Google Gemini (Recommended)</option>
                                            <option value="openai" className="bg-background text-foreground">OpenAI (GPT)</option>
                                        </select>
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">API Key</Label>
                                        <Input 
                                            type="password"
                                            value={aiApiKey} 
                                            onChange={e => setAiApiKey(e.target.value)} 
                                            className="col-span-3 h-10" 
                                            placeholder="Enter your key..." 
                                        />
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Model</Label>
                                        <Input 
                                            value={aiModel} 
                                            onChange={e => setAiModel(e.target.value)} 
                                            className="col-span-3 h-10 font-mono text-xs" 
                                            placeholder="gemini-3-flash-preview" 
                                        />
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label htmlFor="ai-endpoint" className="text-sm font-medium">Custom Endpoint</Label>
                                        <Input
                                            id="ai-endpoint"
                                            value={aiEndpoint}
                                            onChange={e => setAiEndpoint(e.target.value)}
                                            className="col-span-3 h-10 font-mono text-xs"
                                            placeholder="Leave empty for the provider's default"
                                        />
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label htmlFor="ai-language" className="text-sm font-medium">Language</Label>
                                        <select
                                            id="ai-language"
                                            className="col-span-3 flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring dark:text-foreground"
                                            value={aiLanguage}
                                            onChange={e => setAiLanguage(e.target.value)}
                                        >
                                            {['English', 'Portuguese (Portugal)', 'Portuguese (Brazil)', 'Spanish', 'French', 'German', 'Italian'].map(l => (
                                                <option key={l} value={l} className="bg-background text-foreground">{l}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="grid grid-cols-4 gap-4">
                                        <Label className="text-sm font-medium pt-2">Custom Context</Label>
                                        <Textarea 
                                            value={aiContext} 
                                            onChange={e => setAiContext(e.target.value)} 
                                            className="col-span-3 h-24 text-xs" 
                                            placeholder="E.g., 'Be concise. Focus on security and performance.'" 
                                        />
                                    </div>
                                </div>
                                <div className="flex justify-end pt-4 border-t">
                                    <Button onClick={handleSaveAI} className="gap-2"><Save className="w-4 h-4" /> Save AI Assistant</Button>
                                </div>
                            </TabsContent>

                            <TabsContent value="user" className="space-y-4 animate-in fade-in duration-300">
                                <div className="bg-muted/30 p-3 rounded-lg border">
                                    <h3 className="font-bold text-sm">Git Identity</h3>
                                    <p className="text-[10px] text-muted-foreground">Used to highlight your contributions in the history logs.</p>
                                </div>
                                <div className="space-y-4 px-1">
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Name</Label>
                                        <Input value={userName} onChange={e => setUserName(e.target.value)} className="col-span-3 h-10" />
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Email</Label>
                                        <Input value={userEmail} onChange={e => setUserEmail(e.target.value)} className="col-span-3 h-10" />
                                    </div>
                                </div>
                                <div className="flex justify-end pt-4 border-t">
                                    <Button onClick={handleSaveUser} className="gap-2"><Save className="w-4 h-4" /> Save Identity</Button>
                                </div>
                                <div className="space-y-2 px-1 pt-2">
                                    <Label htmlFor="github-token" className="text-sm font-medium">GitHub Token</Label>
                                    <div className="flex gap-2">
                                        <Input id="github-token" type="password" value={githubToken} onChange={e => setGithubToken(e.target.value)} placeholder={tokenStored ? 'A token is saved' : ''} />
                                        <Button variant="outline" onClick={() => handleSaveToken(githubToken.trim())} disabled={!githubToken.trim()}>Save Token</Button>
                                        {tokenStored && <Button variant="ghost" onClick={() => handleSaveToken('')}>Remove</Button>}
                                    </div>
                                    <p className="text-[10px] text-muted-foreground">Used by the Pull Requests and Issues sidebars. Stored encrypted by your operating system.</p>
                                </div>
                            </TabsContent>

                            <TabsContent value="display" className="space-y-4 animate-in fade-in duration-300">
                                <div className="bg-muted/30 p-3 rounded-lg border">
                                    <h3 className="font-bold text-sm">Editor & Diff View</h3>
                                    <p className="text-[10px] text-muted-foreground">Adjust how code and differences are rendered.</p>
                                </div>
                                <div className="space-y-4 px-1">
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Font Size</Label>
                                        <div className="col-span-3 flex items-center gap-4">
                                            <input 
                                                type="range" min="10" max="24" 
                                                value={fontSize} 
                                                onChange={(e) => setFontSize(parseInt(e.target.value))}
                                                className="flex-1"
                                            />
                                            <span className="w-8 text-center font-mono font-bold text-sm">{fontSize}px</span>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Tab Size</Label>
                                        <select 
                                            className="col-span-3 flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring dark:text-foreground"
                                            value={tabSize}
                                            onChange={(e) => setTabSize(parseInt(e.target.value))}
                                        >
                                            <option value={2} className="bg-background text-foreground">2 Spaces</option>
                                            <option value={4} className="bg-background text-foreground">4 Spaces</option>
                                            <option value={8} className="bg-background text-foreground">8 Spaces</option>
                                        </select>
                                    </div>
                                    <div className="grid grid-cols-4 items-center gap-4">
                                        <Label className="text-sm font-medium">Whitespace</Label>
                                        <div className="col-span-3 flex items-center gap-2">
                                            <input 
                                                type="checkbox" 
                                                checked={ignoreWhitespace} 
                                                onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                                                className="h-4 w-4 rounded border-primary"
                                            />
                                            <span className="text-sm">Ignore leading/trailing whitespace in diffs</span>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex justify-end pt-4 border-t">
                                    <Button onClick={handleSaveDisplay} className="gap-2"><Save className="w-4 h-4" /> Save Preferences</Button>
                                </div>
                            </TabsContent>

                            <TabsContent value="tools" className="space-y-4 animate-in fade-in duration-300">
                                <div className="bg-muted/30 p-3 rounded-lg border">
                                    <h3 className="font-bold text-sm">External Comparison Tools</h3>
                                    <p className="text-[10px] text-muted-foreground">Specify which application to use for complex diffs.</p>
                                </div>
                                <div className="grid grid-cols-4 items-center gap-4 px-1">
                                    <Label className="text-sm font-medium">Diff Tool</Label>
                                    <select 
                                        className="col-span-3 flex h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring dark:text-foreground"
                                        value={diffTool}
                                        onChange={(e) => handleSaveTool(e.target.value)}
                                    >
                                        <option value="" className="bg-background text-foreground">System Default</option>
                                        <option value="vscode" className="bg-background text-foreground">VS Code (code --diff)</option>
                                        <option value="kdiff3" className="bg-background text-foreground">KDiff3</option>
                                        <option value="meld" className="bg-background text-foreground">Meld</option>
                                        <option value="bc3" className="bg-background text-foreground">Beyond Compare 3</option>
                                    </select>
                                </div>
                            </TabsContent>

                            <TabsContent value="history" className="space-y-4 animate-in fade-in duration-300">
                                <div className="bg-muted/30 p-3 rounded-lg border">
                                    <h3 className="font-bold text-sm">History Excludes</h3>
                                    <p className="text-[10px] text-muted-foreground">One glob pattern per line, e.g. **/node_modules/** or *.log</p>
                                </div>
                                <Textarea aria-label="Exclude patterns" value={excludesText} onChange={e => setExcludesText(e.target.value)} className="h-40 font-mono text-xs" />
                                <div className="flex justify-end pt-4 border-t">
                                    <Button onClick={handleSaveExcludes} disabled={!excludesLoaded} className="gap-2"><Save className="w-4 h-4" /> Save Excludes</Button>
                                </div>
                            </TabsContent>
                        </div>
                    </Tabs>
                )}
            </DialogContent>
        </Dialog>
    );
}

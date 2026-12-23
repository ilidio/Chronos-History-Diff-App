'use client';

import { useState, useEffect } from 'react';
import { AlertCircle, ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getGitHubRemote, getIssues } from '@/lib/electron';
import SidebarSection from '@/components/SidebarSection';

interface Issue {
    id: number;
    title: string;
    user: { login: string };
    html_url: string;
    number: number;
    state: string;
}

interface SidebarIssuesSectionProps {
    repoPath: string;
}

export default function SidebarIssuesSection({ repoPath }: SidebarIssuesSectionProps) {
    const [issues, setIssues] = useState<Issue[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [loaded, setLoaded] = useState(false);
    const [isGitHub, setIsGitHub] = useState(false);

    useEffect(() => {
        if (repoPath) {
            loadConfig();
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads the remote only when the project changes
    }, [repoPath]);

    const loadConfig = async () => {
        try {
            setIsGitHub(!!(await getGitHubRemote(repoPath)));
        } catch (e) {
            console.error(e);
        }
    };

    const fetchIssues = async () => {
        if (!isGitHub) return;
        setLoading(true);
        setError('');
        try {
            setIssues(await getIssues<Issue>(repoPath));
            setLoaded(true);
        } catch (e) {
            console.error(e);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    };

    if (!isGitHub) return null;

    return (
        <SidebarSection 
            title="Issues" 
            defaultOpen={false}
            action={
                <Button variant="ghost" size="icon" className="h-4 w-4" onClick={(e) => { e.stopPropagation(); fetchIssues(); }} disabled={loading} title="Refresh Issues">
                    <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                </Button>
            }
        >
            <div className="max-h-64 overflow-y-auto overflow-x-hidden">
                <div className="space-y-1">
                    {error && <div className="text-xs text-destructive px-2">{error}</div>}
                    {!loaded && !error && !loading && (
                        <button className="text-xs text-primary px-2 hover:underline" onClick={fetchIssues}>Load issues</button>
                    )}
                    {loaded && issues.length === 0 && !loading && (
                        <div className="text-xs text-muted-foreground px-2 italic">No open issues</div>
                    )}
                    {issues.map(issue => (
                        <div key={issue.id} className="group p-2 rounded hover:bg-muted text-xs cursor-default">
                            <div className="flex items-start gap-2">
                                <AlertCircle className="h-3 w-3 text-green-500 mt-0.5 flex-shrink-0" />
                                <div className="flex-1 min-w-0">
                                    <div className="font-medium truncate mb-1" title={issue.title}>#{issue.number} {issue.title}</div>
                                    <div className="flex justify-between items-center text-muted-foreground">
                                        <span>{issue.user.login}</span>
                                        <a 
                                            href={issue.html_url} 
                                            target="_blank" 
                                            rel="noreferrer"
                                            className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center justify-center h-5 w-5 hover:bg-accent rounded"
                                        >
                                            <ExternalLink className="h-3 w-3" />
                                        </a>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </SidebarSection>
    );
}
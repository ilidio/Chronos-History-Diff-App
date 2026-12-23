'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';
import { cloneRepo, openDirectoryDialog } from '@/lib/electron';

interface CloneDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCloned: (path: string) => void;
}

export const repoNameFromUrl = (url: string) =>
    url.trim().replace(/[\\/]+$/, '').replace(/\.git$/, '').split(/[\\/:]/).pop() || '';

export default function CloneDialog({ open, onOpenChange, onCloned }: CloneDialogProps) {
    const [url, setUrl] = useState('');
    const [parent, setParent] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const name = repoNameFromUrl(url);
    // A URL starting with '-' would be read by git as an option.
    const valid = !!name && name !== '.' && name !== '..' && !url.trim().startsWith('-') && !!parent;
    const destination = `${parent.replace(/[\\/]$/, '')}/${name}`;

    const chooseParent = async () => {
        const result = await openDirectoryDialog();
        if (!result.canceled && result.filePaths.length > 0) setParent(result.filePaths[0]);
    };

    const handleClone = async () => {
        setLoading(true);
        setError('');
        try {
            await cloneRepo(url.trim(), destination);
            setUrl('');
            onOpenChange(false);
            onCloned(destination);
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Clone Repository</DialogTitle>
                    <DialogDescription>Clone a remote Git repository and open it.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                    <div className="space-y-2">
                        <Label htmlFor="clone-url">Repository URL</Label>
                        <Input id="clone-url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://github.com/owner/repo.git" />
                    </div>
                    <div className="space-y-2">
                        <Label>Destination folder</Label>
                        <div className="flex gap-2 items-center">
                            <Button variant="outline" size="sm" onClick={chooseParent}>Choose...</Button>
                            <span className="text-xs text-muted-foreground truncate">{parent ? destination : 'No folder chosen'}</span>
                        </div>
                    </div>
                    {error && <p className="text-xs text-destructive break-words">{error}</p>}
                </div>
                <DialogFooter>
                    <Button onClick={handleClone} disabled={!valid || loading} className="gap-2">
                        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                        Clone
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

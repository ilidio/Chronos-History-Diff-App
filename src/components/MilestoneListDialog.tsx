'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { getMilestones } from '@/lib/electron';

import type { Milestone } from '@/lib/types';

export type { Milestone };

interface MilestoneListDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    repoPath: string;
    onOpenFile: (milestone: Milestone, file: Milestone['files'][number]) => void;
}

export default function MilestoneListDialog({ open, onOpenChange, repoPath, onOpenFile }: MilestoneListDialogProps) {
    const [milestones, setMilestones] = useState<Milestone[]>([]);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open || !repoPath) return;
        let current = true;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the previous project before loading
        setMilestones([]);
        setError('');
        getMilestones(repoPath)
            .then(list => { if (current) setMilestones([...(list || [])].sort((a, b) => b.timestamp - a.timestamp)); })
            .catch(e => { if (current) setError(String(e)); });
        return () => { current = false; };
    }, [open, repoPath]);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>Milestones</DialogTitle>
                    <DialogDescription>Pick a file to compare the milestone copy with the working file.</DialogDescription>
                </DialogHeader>
                <div className="max-h-[60vh] overflow-y-auto space-y-4">
                    {error && <p className="text-xs text-destructive">{error}</p>}
                    {!error && milestones.length === 0 && <p className="text-xs italic text-muted-foreground">No milestones yet.</p>}
                    {milestones.map(m => (
                        <div key={m.id} className="border rounded-md p-3">
                            <div className="flex justify-between gap-2 text-sm font-medium">
                                <span>{m.name}</span>
                                <span className="text-xs text-muted-foreground">{new Date(m.timestamp).toLocaleString()}</span>
                            </div>
                            {m.description && <p className="text-xs text-muted-foreground mt-1">{m.description}</p>}
                            <div className="mt-2">
                                {m.files.map(f => (
                                    <button
                                        key={f.milestonePath}
                                        className="block w-full text-left text-xs font-mono truncate rounded px-1 py-0.5 hover:bg-muted"
                                        onClick={() => { onOpenChange(false); onOpenFile(m, f); }}
                                    >
                                        {f.originalPath}
                                    </button>
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </DialogContent>
        </Dialog>
    );
}

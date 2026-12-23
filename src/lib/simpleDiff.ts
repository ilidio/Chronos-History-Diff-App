// Simple implementation of Myers Diff Algorithm for line-by-line comparison

export type DiffChange = {
    type: 'keep' | 'insert' | 'delete';
    content: string;
    originalLine?: number;
    modifiedLine?: number;
};

/** Length of the common subsequence of `a` with every prefix of `b`, keeping a single row. */
function lcsRow(a: string[], b: string[]): Int32Array {
    const row = new Int32Array(b.length + 1);
    for (let i = 0; i < a.length; i++) {
        let diagonal = 0;
        for (let j = 1; j <= b.length; j++) {
            const above = row[j];
            row[j] = a[i] === b[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
            diagonal = above;
        }
    }
    return row;
}

export function computeDiff(original: string, modified: string): DiffChange[] {
    const oldLines = original.split(/\r?\n/);
    const newLines = modified.split(/\r?\n/);
    const changes: DiffChange[] = [];

    const keep = (i: number, j: number) => changes.push({ type: 'keep', content: oldLines[i], originalLine: i + 1, modifiedLine: j + 1 });
    const remove = (i: number) => changes.push({ type: 'delete', content: oldLines[i], originalLine: i + 1 });
    const insert = (j: number) => changes.push({ type: 'insert', content: newLines[j], modifiedLine: j + 1 });

    // Hirschberg's divide and conquer: an LCS diff in linear memory.
    const walk = (oldStart: number, oldEnd: number, newStart: number, newEnd: number) => {
        while (oldStart < oldEnd && newStart < newEnd && oldLines[oldStart] === newLines[newStart]) {
            keep(oldStart++, newStart++);
        }
        let suffix = 0;
        while (oldStart < oldEnd && newStart < newEnd && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
            oldEnd--; newEnd--; suffix++;
        }

        if (oldStart === oldEnd) {
            for (let j = newStart; j < newEnd; j++) insert(j);
        } else if (newStart === newEnd) {
            for (let i = oldStart; i < oldEnd; i++) remove(i);
        } else if (oldEnd - oldStart === 1) {
            const match = newLines.slice(newStart, newEnd).indexOf(oldLines[oldStart]);
            if (match === -1) {
                remove(oldStart);
                for (let j = newStart; j < newEnd; j++) insert(j);
            } else {
                for (let j = newStart; j < newStart + match; j++) insert(j);
                keep(oldStart, newStart + match);
                for (let j = newStart + match + 1; j < newEnd; j++) insert(j);
            }
        } else {
            const oldMiddle = (oldStart + oldEnd) >> 1;
            const slice = newLines.slice(newStart, newEnd);
            const head = lcsRow(oldLines.slice(oldStart, oldMiddle), slice);
            const tail = lcsRow(oldLines.slice(oldMiddle, oldEnd).reverse(), slice.slice().reverse());
            let split = 0;
            for (let j = 1; j <= slice.length; j++) {
                if (head[j] + tail[slice.length - j] > head[split] + tail[slice.length - split]) split = j;
            }
            walk(oldStart, oldMiddle, newStart, newStart + split);
            walk(oldMiddle, oldEnd, newStart + split, newEnd);
        }

        for (let k = 0; k < suffix; k++) keep(oldEnd + k, newEnd + k);
    };

    walk(0, oldLines.length, 0, newLines.length);

    // Within a changed block, list deletions before insertions (alignDiffChanges relies on it).
    const ordered: DiffChange[] = [];
    let inserts: DiffChange[] = [];
    for (const change of changes) {
        if (change.type === 'insert') { inserts.push(change); continue; }
        if (change.type === 'keep') {
            for (const pending of inserts) ordered.push(pending);
            inserts = [];
        }
        ordered.push(change);
    }
    for (const pending of inserts) ordered.push(pending);
    return ordered;
}

export function alignDiffChanges(changes: DiffChange[]) {
    // Group changes for side-by-side rendering
    // We want to align Deletes and Inserts if they are adjacent (Modification)
    const rows = [];
    let i = 0;
    while(i < changes.length) {
        const change = changes[i];
        if (change.type === 'keep') {
            rows.push({ left: change, right: change });
            i++;
        } else if (change.type === 'delete') {
            // Check if followed by insert
            let j = i + 1;
            const deletes = [change];
            while(j < changes.length && changes[j].type === 'delete') {
                deletes.push(changes[j]);
                j++;
            }
            
            const inserts = [];
            while(j < changes.length && changes[j].type === 'insert') {
                inserts.push(changes[j]);
                j++;
            }
            
            // Match up deletes and inserts
            const max = Math.max(deletes.length, inserts.length);
            for(let k=0; k<max; k++) {
                rows.push({
                    left: deletes[k] || null,
                    right: inserts[k] || null
                });
            }
            i = j;
        } else if (change.type === 'insert') {
             // Just inserts (no preceding deletes handled above)
             rows.push({ left: null, right: change });
             i++;
        }
    }
    return rows;
}

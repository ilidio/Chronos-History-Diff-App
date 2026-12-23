// Pure main-process logic, kept apart from Electron so it can be unit tested.
const path = require('path');

/**
 * Reads the base/ours/theirs stages of a conflicted file.
 * A stage can legitimately be missing (add/add, delete/modify), but a failure to
 * read an existing one must surface: an empty result would be saved over the file.
 */
async function getConflictVersions(runGit, repoPath, filePath) {
    const relative = (path.isAbsolute(filePath) ? path.relative(repoPath, filePath) : filePath)
        .replace(/\\/g, '/');

    const unmerged = await runGit(['ls-files', '-u', '--', relative], repoPath);
    const stages = new Set(unmerged.split('\n').filter(Boolean).map(line => line.split(/\s+/)[2]));
    if (stages.size === 0) throw new Error(`${relative} has no merge conflict in the Git index`);

    // `./` makes Git resolve the path from repoPath, even when it is a subfolder of the repository.
    const read = (stage) => stages.has(stage)
        ? runGit(['show', `:${stage}:./${relative}`], repoPath, { trim: false })
        : Promise.resolve('');

    const [base, ours, theirs] = await Promise.all([read('1'), read('2'), read('3')]);
    return { base, ours, theirs };
}

/** Extracts the merged file from a Gemini response, refusing incomplete answers. */
function extractMergeResult(data, ours) {
    const candidate = data?.candidates?.[0];
    const text = candidate?.content?.parts?.map(p => p.text || '').join('');
    if (!text) throw new Error('The AI returned no merged content');
    if (candidate.finishReason && candidate.finishReason !== 'STOP') {
        throw new Error(`The AI answer is incomplete (${candidate.finishReason}). Resolve this file manually.`);
    }

    const fenced = !ours.startsWith('```') && text.trim().match(/^```[^\n]*\n([\s\S]*?)\n```$/);
    let merged = fenced ? fenced[1] : text;
    if (ours.endsWith('\n') && !merged.endsWith('\n')) merged += '\n';
    return merged;
}

/** Only the local Next.js dev server may use a self-signed certificate. */
function isTrustedDevCertificate(url, isPackaged) {
    if (isPackaged) return false;
    try {
        const { hostname, port } = new URL(url);
        return hostname === 'localhost' && port === '3000';
    } catch {
        return false;
    }
}

module.exports = { getConflictVersions, extractMergeResult, isTrustedDevCertificate };

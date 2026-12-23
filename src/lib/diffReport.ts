import Prism from 'prismjs';
// Grammars register themselves on Prism; the order follows their dependencies.
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-ruby';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-markdown';
import { computeDiff } from './simpleDiff';

export const escapeHtml = (text: string) => text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Editor language ids that Prism names differently.
const PRISM_NAMES: Record<string, string> = { html: 'markup', shell: 'bash' };

/** Highlights a whole document and returns one self-contained HTML fragment per line. */
export function highlightLines(code: string, language: string): string[] {
    const text = code.replace(/\r\n/g, '\n');
    const grammar = Prism.languages[PRISM_NAMES[language] || language];
    if (!grammar) return text.split('\n').map(escapeHtml);

    const lines = [''];
    const emit = (token: string | Prism.Token | (string | Prism.Token)[], classes: string[]) => {
        if (Array.isArray(token)) {
            token.forEach(child => emit(child, classes));
        } else if (typeof token === 'string') {
            token.split('\n').forEach((piece, i) => {
                if (i > 0) lines.push('');
                if (!piece) return;
                lines[lines.length - 1] += classes.length
                    ? `<span class="token ${classes.join(' ')}">${escapeHtml(piece)}</span>`
                    : escapeHtml(piece);
            });
        } else {
            emit(token.content as string | Prism.Token | (string | Prism.Token)[], [token.type, ...([] as string[]).concat(token.alias || [])]);
        }
    };
    emit(Prism.tokenize(text, grammar), []);
    return lines;
}

interface ReportOptions {
    original: string;
    modified: string;
    filePath?: string;
    language: string;
    summary?: string | null;
}

const STYLES = `
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.5; color: #333; margin: 0; padding: 20px; background: #f5f5f5; }
.container { max-width: 1200px; margin: 0 auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
.header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; border-bottom: 1px solid #eee; padding-bottom: 20px; }
h1 { margin: 0; font-size: 24px; color: #111; }
.meta, .credit { color: #666; font-size: 14px; }
.search-box { margin-bottom: 20px; position: sticky; top: 10px; z-index: 100; }
#diff-search { box-sizing: border-box; width: 100%; padding: 12px 15px; border: 1px solid #ddd; border-radius: 6px; font-size: 14px; }
.diff-container { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; border: 1px solid #ddd; border-radius: 4px; overflow: auto; }
.line { display: flex; white-space: pre; min-height: 1.5em; border-bottom: 1px solid #f0f0f0; }
.line-num { width: 50px; text-align: right; padding-right: 10px; color: #999; user-select: none; background: #fafafa; border-right: 1px solid #eee; flex-shrink: 0; }
.content { flex: 1; padding-left: 10px; }
.insert .content { background: #ccffd8; }
.delete .content { background: #ffd7d5; }
.sign { width: 20px; display: inline-block; text-align: center; opacity: 0.5; font-weight: bold; }
.summary { padding: 15px; background: #f0f7ff; border-left: 4px solid #0066cc; margin-bottom: 20px; white-space: pre-wrap; }
.hidden { display: none !important; }
.token.comment, .token.prolog, .token.doctype { color: #6e7781; }
.token.keyword, .token.operator, .token.boolean, .token.important { color: #cf222e; }
.token.string, .token.char, .token.attr-value, .token.regex, .token.url { color: #0a3069; }
.token.number, .token.constant, .token.property, .token.attr-name, .token.builtin { color: #0550ae; }
.token.function, .token.class-name { color: #8250df; }
.token.tag, .token.selector { color: #116329; }
`;

const FILTER_SCRIPT = `
const lines = document.querySelectorAll('.line');
document.getElementById('diff-search').addEventListener('input', (e) => {
    const term = e.target.value.toLowerCase();
    lines.forEach(line => {
        line.classList.toggle('hidden', !line.querySelector('.code').textContent.toLowerCase().includes(term));
    });
});
`;

/** A standalone HTML report: no external scripts or styles. */
export function buildDiffReport({ original, modified, filePath, language, summary }: ReportOptions): string {
    const before = highlightLines(original, language);
    const after = highlightLines(modified, language);
    const rows = computeDiff(original, modified).map(change => {
        const sign = change.type === 'insert' ? '+' : change.type === 'delete' ? '-' : '&nbsp;';
        const code = change.modifiedLine ? after[change.modifiedLine - 1] : before[change.originalLine! - 1];
        return `<div class="line ${change.type}"><div class="line-num">${change.originalLine || ''}</div><div class="line-num">${change.modifiedLine || ''}</div><div class="content"><span class="sign">${sign}</span><span class="code">${code ?? ''}</span></div></div>`;
    }).join('\n');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Chronos History Diff Report</title>
<style>${STYLES}</style>
</head>
<body>
<div class="container">
<div class="header">
<div>
<h1>Chronos Diff Report</h1>
<div class="meta">
<p><strong>File:</strong> ${escapeHtml(filePath || 'N/A')}</p>
<p><strong>Generated:</strong> ${escapeHtml(new Date().toLocaleString())}</p>
</div>
</div>
<div class="credit">Generated by <a href="https://github.com/ilidio/Chronos-History-Diff-App">Chronos History Diff</a></div>
</div>
${summary ? `<div class="summary"><strong>AI Analysis</strong>\n${escapeHtml(summary)}</div>` : ''}
<div class="search-box"><input type="text" id="diff-search" placeholder="Filter diff lines by content..." autocomplete="off"></div>
<div class="diff-container">
${rows}
</div>
</div>
<script>${FILTER_SCRIPT}</script>
</body>
</html>
`;
}
